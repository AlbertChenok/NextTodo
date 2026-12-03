// Syncing local mode's data with other devices through a cloud drive (docs/local/drive.md).

import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
import { ApiError, api } from "../api/http";
import type { DriveConfig } from "../api/types/DriveConfig";
import type { DriveConfigView } from "../api/types/DriveConfigView";
import type { DriveSync } from "../api/types/DriveSync";
import { ago } from "../domain/dates";
import * as local from "../local";
import { useSession } from "../session";
import { Password, Seg } from "../ui/controls";
import { Modal, forUser, useFeedback } from "../ui/feedback";
import { Help } from "../ui/help";
import { Icon } from "../ui/icons";

/** How often the settings look at how syncing goes while they show it. */
const LOOK_MS = 5000;

/** How syncing goes, as the app's server says, looked at again every few seconds when `watch`, while the
 * page is in front. */
export function useDriveSync(watch: boolean): [DriveSync | null, () => Promise<void>, () => Promise<void>] {
  const { snack } = useFeedback();
  const [sync, setSync] = useState<DriveSync | null>(null);
  const load = useCallback(() => api<DriveSync>("GET", "/local/sync").then(setSync, (e) => snack(forUser("读取同步的状态", e))), [snack]);
  /** Syncs now, and has how it went then (docs/local/drive.md#立即同步). */
  const now = useCallback(() => api<DriveSync>("POST", "/local/sync/now").then(setSync), []);
  useEffect(() => {
    void load();
    if (!watch) return;
    const look = () => document.visibilityState === "visible" && void load();
    const timer = setInterval(look, LOOK_MS);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [load, watch]);
  return [sync, load, now];
}

/** How syncing through a drive goes, in a few words, kept in view, and syncing now (docs/ui.md#同步状态);
 * null without a drive. `stopped` when syncing stopped by itself: the reason is in the settings. */
export function useSyncNow(): { text: string; warn: boolean; busy: boolean; stopped: boolean; sync(): Promise<void> } | null {
  const { snack } = useFeedback();
  const [state, , now] = useDriveSync(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    // Back online, the drive is looked at at once, not at the next retry (docs/local/drive.md#运行).
    const back = () => void now().catch((e) => snack(forUser("同步", e)));
    addEventListener("online", back);
    return () => removeEventListener("online", back);
  }, [now, snack]);
  if (!state || (!state.status && !state.stopped)) return null;
  const sync = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await now();
    } catch (e) {
      snack(forUser("同步", e));
    } finally {
      setBusy(false);
    }
  };
  if (!state.status) return { text: "同步已停止", warn: true, busy, stopped: true, sync };
  const { enabling, problem, synced_at } = state.status;
  const text = busy
    ? "正在同步…"
    : problem
      ? `同步受阻：${problem}`
      : enabling
        ? "正在开启同步…"
        : synced_at === null
          ? "尚未同步"
          : `${ago(synced_at, new Date())}同步`;
  return { text, warn: !busy && !!problem, busy, stopped: false, sync };
}

/** The phone's line under the date on “接下来” (docs/ui.md#同步状态). */
export function SyncLine() {
  const shown = useSyncNow();
  const [dialog, setDialog] = useState(false);
  if (!shown) return null;
  return (
    <>
      <button
        className={`sync-line${shown.warn ? " warn" : ""}${shown.busy ? " spin" : ""}`}
        onClick={() => (shown.stopped ? setDialog(true) : void shown.sync())}
      >
        <Icon of={RefreshCw} size={14} />
        <span>{shown.text}</span>
      </button>
      {dialog && <DriveSyncDialog onClose={() => setDialog(false)} />}
    </>
  );
}

/** The drive, in a few words: its host or bucket, and the folder. */
const where = (d: DriveConfigView) => `${d.kind === "webdav" ? new URL(d.url).host : d.bucket}/${d.folder}`;

/** How syncing goes, in a line: on the settings' card, and over the dialog's buttons. */
export function syncLine(sync: DriveSync, now: Date): string {
  if (!sync.drive || !sync.status) return sync.stopped ? `同步已停止：${sync.stopped}` : "数据只存在这台设备上，不同步";
  const { enabling, problem, synced_at } = sync.status;
  if (problem) return `同步受阻：${problem}`;
  if (enabling) return `正在把数据传上网盘 ${where(sync.drive)}`;
  return `借网盘同步到 ${where(sync.drive)}，${synced_at === null ? "尚未同步" : `${ago(synced_at, now)}同步`}`;
}

/** Turning syncing on, or how it goes, changing how to reach the drive and stopping it while it is on. */
export function DriveSyncDialog({ onClose }: { onClose(): void }) {
  const [sync, load] = useDriveSync(true);
  const [editing, setEditing] = useState(false);
  if (!sync) return null;
  const back = () => setEditing(false);
  // Each a panel of its own, its buttons in the footer.
  if (!sync.drive) return <DriveForm stopped={sync.stopped} onCancel={onClose} onDone={onClose} />;
  if (editing) return <DriveForm shown={sync.drive} onCancel={back} onDone={() => (back(), void load())} />;
  return <Syncing sync={sync} onEdit={() => setEditing(true)} onStopped={() => void load()} onClose={onClose} />;
}

function Syncing({ sync, onEdit, onStopped, onClose }: { sync: DriveSync; onEdit(): void; onStopped(): void; onClose(): void }) {
  const { confirm, snack } = useFeedback();
  const [busy, setBusy] = useState(false);
  const stop = async () => {
    const body = "这台设备的数据保留，之后的改动不再同步，网盘中的数据不变。再次开启时，将用网盘中的数据替换这台设备的数据。";
    if (!(await confirm({ title: "停止同步？", body, ok: "停止同步", danger: true }))) return;
    const anyway = (body: string) => confirm({ title: "仍然停止同步？", body, ok: "仍然停止", danger: true });
    setBusy(true);
    try {
      if (await local.stopSyncing(anyway)) onStopped();
    } catch (e) {
      snack(forUser("停止同步", e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="借网盘同步"
      onClose={onClose}
      footer={
        <>
          <button className="text-btn danger-text" onClick={stop} disabled={busy}>
            {busy ? "正在停止…" : "停止同步"}
          </button>
          <button className="text-btn" onClick={onEdit} disabled={busy || sync.status?.enabling}>
            修改
          </button>
        </>
      }
    >
      <p className={sync.status?.problem ? "form-error" : "empty"}>{syncLine(sync, new Date())}</p>
    </Modal>
  );
}

type Kind = DriveConfig["kind"];

const JIANGUOYUN = "https://dav.jianguoyun.com/dav/";

/** The drive's settings: to turn syncing on with, or, `shown` those it has, to reach it with from now on,
 * its password or key given again. */
function DriveForm({ shown, stopped = null, onCancel, onDone }: { shown?: DriveConfigView; stopped?: string | null; onCancel(): void; onDone(): void }) {
  const session = useSession();
  const { confirm, snack } = useFeedback();
  const [kind, setKind] = useState<Kind>(shown?.kind ?? "webdav");
  const [dav, setDav] = useState(shown?.kind === "webdav" ? { url: shown.url, user: shown.user, password: "" } : { url: JIANGUOYUN, user: "", password: "" });
  const [s3, setS3] = useState(
    shown?.kind === "s3"
      ? { endpoint: shown.endpoint, region: shown.region, bucket: shown.bucket, access_key: shown.access_key, secret_key: "", path_style: shown.path_style }
      : { endpoint: "", region: "", bucket: "", access_key: "", secret_key: "", path_style: false },
  );
  const [folder, setFolder] = useState(shown?.folder ?? "NextTodo");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; field?: string } | null>(stopped ? { message: `同步已停止：${stopped}` } : null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const config: DriveConfig = kind === "webdav" ? { kind, ...dav, folder } : { kind, ...s3, folder };
    setBusy(true);
    setError(null);
    try {
      if (shown) {
        await local.changeDrive(config);
        snack("已保存，照常同步");
        return onDone();
      }
      const replace = (body: string) => confirm({ title: "用网盘里的数据替换这台设备上的全部数据？", body, ok: "替换", danger: true });
      if (await local.syncThrough(config, replace, session)) {
        snack("已开启借网盘同步");
        onDone();
      }
    } catch (e) {
      if (!(e instanceof ApiError)) return snack(forUser("开启同步", e));
      setError({ message: e.message, field: e.field });
    } finally {
      setBusy(false);
    }
  };
  const field = (name: string, label: string, value: string, set: (v: string) => void, hint?: string, secret = false) => (
    <label className={`field${error?.field === name ? " error" : ""}`}>
      <span>
        {label} {hint && <span className="hint">{hint}</span>}
      </span>
      {secret ? (
        <Password autoComplete="off" value={value} onChange={(e) => (set(e.target.value), setError(null))} aria-invalid={error?.field === name} />
      ) : (
        <input
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          value={value}
          onChange={(e) => (set(e.target.value), setError(null))}
          aria-invalid={error?.field === name}
        />
      )}
    </label>
  );
  const form = useId();
  return (
    <Modal
      title="借网盘同步"
      onClose={onCancel}
      footer={
        <>
          {error && (
            <p className="form-error" role="alert">
              {error.message}
            </p>
          )}
          <button type="button" className="text-btn" onClick={onCancel}>
            取消
          </button>
          <button className="filled-btn" form={form} disabled={busy}>
            {busy ? "正在连接网盘…" : shown ? "保存" : "开启"}
          </button>
        </>
      }
    >
      <form id={form} onSubmit={submit}>
        <p className="empty">
          {shown ? (
            "网盘的密码、密钥或地址换了时在这里改，同步照常进行。密码和 Secret Access Key 要重新填写。"
          ) : (
            <>
              几台设备的本机模式通过网盘同步，无需服务器，改动几十秒内同步到其他设备。先在数据最全的设备上开启，其他设备开启时换成网盘里的数据。
              <Help to="local#drive">如何设置</Help>
            </>
          )}
        </p>
        <div style={{ margin: "0 16px 14px" }}>
          <Seg<Kind>
            label="网盘"
            items={[
              ["webdav", "WebDAV"],
              ["s3", "S3"],
            ]}
            value={kind}
            onChange={setKind}
          />
        </div>
        {kind === "webdav" ? (
          <>
            {field("url", "地址", dav.url, (url) => setDav({ ...dav, url }), "坚果云不用改")}
            {field("user", "用户名", dav.user, (user) => setDav({ ...dav, user }))}
            {field("password", "密码", dav.password, (password) => setDav({ ...dav, password }), "坚果云要用应用密码", true)}
          </>
        ) : (
          <>
            {field("endpoint", "接口地址", s3.endpoint, (endpoint) => setS3({ ...s3, endpoint }), "如 https://s3.example.com")}
            {field("region", "区域", s3.region, (region) => setS3({ ...s3, region }), "不填为 us-east-1")}
            {field("bucket", "存储桶", s3.bucket, (bucket) => setS3({ ...s3, bucket }))}
            {field("access_key", "Access Key ID", s3.access_key, (access_key) => setS3({ ...s3, access_key }))}
            {field("secret_key", "Secret Access Key", s3.secret_key, (secret_key) => setS3({ ...s3, secret_key }), undefined, true)}
            <div className="field">
              <span>
                地址风格 <span className="hint">MinIO 这类自建的选路径</span>
              </span>
              <Seg<"host" | "path">
                label="地址风格"
                items={[
                  ["host", "虚拟主机"],
                  ["path", "路径"],
                ]}
                value={s3.path_style ? "path" : "host"}
                onChange={(style) => setS3({ ...s3, path_style: style === "path" })}
              />
            </div>
          </>
        )}
        {field("folder", "文件夹", folder, setFolder, shown ? undefined : "不存在就新建")}
      </form>
    </Modal>
  );
}

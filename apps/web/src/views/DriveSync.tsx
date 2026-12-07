// Syncing local mode's data with other devices through a cloud drive (docs/local/drive.md).

import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
import { ApiError, api, webLocal } from "../api/http";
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
import { BETWEEN, tr } from "../i18n";

/** How often the settings look at how syncing goes while they show it. */
const LOOK_MS = 5000;

/** How syncing goes, as the app's server says, looked at again every few seconds when `watch`, while the
 * page is in front. */
export function useDriveSync(watch: boolean): [DriveSync | null, () => Promise<void>, () => Promise<void>] {
  const { snack } = useFeedback();
  const [sync, setSync] = useState<DriveSync | null>(null);
  const load = useCallback(() => api<DriveSync>("GET", "/local/sync").then(setSync, (e) => snack(forUser(tr("读取同步的状态"), e))), [snack]);
  /** Syncs now, and has how it went then (docs/local/drive.md#立即同步). */
  const now = useCallback(() => api<DriveSync>("POST", "/local/sync/now").then(setSync), []);
  useEffect(() => {
    // The app page syncs through no drive (docs/local/web.md#不做).
    if (webLocal) return;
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
    const back = () => void now().catch((e) => snack(forUser(tr("同步"), e)));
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
      snack(forUser(tr("同步"), e));
    } finally {
      setBusy(false);
    }
  };
  if (!state.status) return { text: tr("同步已停止"), warn: true, busy, stopped: true, sync };
  const { enabling, problem, synced_at } = state.status;
  const text = busy
    ? tr("正在同步…")
    : problem
      ? tr("同步受阻：{{problem}}", { problem })
      : enabling
        ? tr("正在开启同步…")
        : synced_at === null
          ? tr("尚未同步")
          : tr("{{v1}}同步", { v1: ago(synced_at, new Date()) });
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
  if (!sync.drive || !sync.status) return sync.stopped ? tr("同步已停止：{{stopped}}", { stopped: sync.stopped }) : tr("数据只存在这台设备上，不同步");
  const { enabling, problem, synced_at } = sync.status;
  if (problem) return tr("同步受阻：{{problem}}", { problem });
  if (enabling) return tr("正在把数据传上网盘 {{v1}}", { v1: where(sync.drive) });
  return tr("借网盘同步到 {{v1}}，{{v2}}", { v1: where(sync.drive), v2: synced_at === null ? tr("尚未同步") : tr("{{v1}}同步", { v1: ago(synced_at, now) }) });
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
    const body = tr("这台设备的数据保留，之后的改动不再同步，网盘中的数据不变。再次开启时，将用网盘中的数据替换这台设备的数据。");
    if (!(await confirm({ title: tr("停止同步？"), body, ok: tr("停止同步"), danger: true }))) return;
    const anyway = (body: string) => confirm({ title: tr("仍然停止同步？"), body, ok: tr("仍然停止"), danger: true });
    setBusy(true);
    try {
      if (await local.stopSyncing(anyway)) onStopped();
    } catch (e) {
      snack(forUser(tr("停止同步"), e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={tr("借网盘同步")}
      onClose={onClose}
      footer={
        <>
          <button className="text-btn danger-text" onClick={stop} disabled={busy}>
            {busy ? tr("正在停止…") : tr("停止同步")}
          </button>
          <button className="text-btn" onClick={onEdit} disabled={busy || sync.status?.enabling}>
            {tr("修改")}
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
  const [error, setError] = useState<{ message: string; field?: string } | null>(stopped ? { message: tr("同步已停止：{{stopped}}", { stopped }) } : null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const config: DriveConfig = kind === "webdav" ? { kind, ...dav, folder } : { kind, ...s3, folder };
    setBusy(true);
    setError(null);
    try {
      if (shown) {
        await local.changeDrive(config);
        snack(tr("已保存，照常同步"));
        return onDone();
      }
      const replace = (body: string) => confirm({ title: tr("用网盘里的数据替换这台设备上的全部数据？"), body, ok: tr("替换"), danger: true });
      if (await local.syncThrough(config, replace, session)) {
        snack(tr("已开启借网盘同步"));
        onDone();
      }
    } catch (e) {
      if (!(e instanceof ApiError)) return snack(forUser(tr("开启同步"), e));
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
      title={tr("借网盘同步")}
      onClose={onCancel}
      footer={
        <>
          {error && (
            <p className="form-error" role="alert">
              {error.message}
            </p>
          )}
          <button type="button" className="text-btn" onClick={onCancel}>
            {tr("取消")}
          </button>
          <button className="filled-btn" form={form} disabled={busy}>
            {busy ? tr("正在连接网盘…") : shown ? tr("保存") : tr("开启")}
          </button>
        </>
      }
    >
      <form id={form} onSubmit={submit}>
        <p className="empty">
          {shown ? (
            tr("网盘的密码、密钥或地址换了时在这里改，同步照常进行。密码和 Secret Access Key 要重新填写。要换一个网盘，先停止同步，再在新网盘上开启。")
          ) : (
            <>
              {tr("几台设备的本机模式通过网盘同步，无需服务器，改动几十秒内同步到其他设备。先在数据最全的设备上开启，其他设备开启时换成网盘里的数据。")}
              {BETWEEN}
              <Help to="local#drive">{tr("如何设置")}</Help>
            </>
          )}
        </p>
        {!shown && (
          <div style={{ margin: "0 16px 14px" }}>
            <Seg<Kind>
              label={tr("网盘")}
              items={[
                ["webdav", "WebDAV"],
                ["s3", "S3"],
              ]}
              value={kind}
              onChange={setKind}
            />
          </div>
        )}
        {kind === "webdav" ? (
          <>
            {field("url", tr("地址"), dav.url, (url) => setDav({ ...dav, url }), tr("坚果云不用改"))}
            {field("user", tr("用户名"), dav.user, (user) => setDav({ ...dav, user }))}
            {field("password", tr("密码"), dav.password, (password) => setDav({ ...dav, password }), tr("坚果云要用应用密码"), true)}
          </>
        ) : (
          <>
            {field("endpoint", tr("接口地址"), s3.endpoint, (endpoint) => setS3({ ...s3, endpoint }), tr("如 https://s3.example.com"))}
            {field("region", tr("区域"), s3.region, (region) => setS3({ ...s3, region }), tr("不填为 us-east-1"))}
            {field("bucket", tr("存储桶"), s3.bucket, (bucket) => setS3({ ...s3, bucket }))}
            {field("access_key", "Access Key ID", s3.access_key, (access_key) => setS3({ ...s3, access_key }))}
            {field("secret_key", "Secret Access Key", s3.secret_key, (secret_key) => setS3({ ...s3, secret_key }), undefined, true)}
            <div className="field">
              <span>
                {tr("地址风格")} <span className="hint">{tr("MinIO 这类自建的选路径")}</span>
              </span>
              <Seg<"host" | "path">
                label={tr("地址风格")}
                items={[
                  ["host", tr("虚拟主机")],
                  ["path", tr("路径")],
                ]}
                value={s3.path_style ? "path" : "host"}
                onChange={(style) => setS3({ ...s3, path_style: style === "path" })}
              />
            </div>
          </>
        )}
        {field("folder", tr("文件夹", { context: "single" }), folder, setFolder, shown ? undefined : tr("不存在就新建"))}
      </form>
    </Modal>
  );
}

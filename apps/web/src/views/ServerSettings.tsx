// The server's own settings, its admin's: its version and upgrading it, accounts, invites, and attachments; in
// local mode the attachments alone, the server being the app's (docs/ui/settings.md).

import { Copy, KeyRound, Mail, Trash2 } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { ApiError, api, serverUrl } from "../api/http";
import type { Account } from "../api/types/Account";
import type { Invite } from "../api/types/Invite";
import type { ServerSettings } from "../api/types/ServerSettings";
import type { SetPassword } from "../api/types/SetPassword";
import { fetchServerSettings, keepServerSettings, serverSettings } from "../attach";
import { ago } from "../domain/dates";
import { inLocalMode } from "../local";
import { type ServerVersions, checkServer, followUpgrade, upgrade, useServerVersions, useUpgrading } from "../server-update";
import { useSession } from "../session";
import { copyText, useCopy } from "../ui/clipboard";
import { Switch } from "../ui/controls";
import { Modal, Tip, forUser, useFailure, useFeedback } from "../ui/feedback";
import { Help } from "../ui/help";
import { Icon } from "../ui/icons";
import { MenuButton } from "../ui/menu";
import { newer } from "../updates";
import { Avatar } from "./share";

export function ServerPage() {
  const { user } = useSession();
  const admin = user.is_admin && !inLocalMode();
  const server = useServerVersions();
  // However lately it was asked: an admin come to look may have just heard of a release.
  useEffect(() => {
    if (admin) void checkServer({ now: true, latest: true });
  }, [admin]);
  if (!admin) return <AttachmentSettings />;
  return (
    <>
      {server && (
        <>
          <h2 className="group-title">版本</h2>
          <div className="group">
            <ServerVersion server={server} />
          </div>
        </>
      )}
      <h2 className="group-title">用户</h2>
      <Accounts />
      <h2 className="group-title">邀请注册</h2>
      <Invites />
      <h2 className="group-title">附件</h2>
      <AttachmentSettings />
    </>
  );
}

/** The server's version, and upgrading it from here where it can (docs/design.md#部署). */
function ServerVersion({ server }: { server: ServerVersions }) {
  const { confirm, snack } = useFeedback();
  const upgrading = useUpgrading();
  useEffect(() => {
    followUpgrade().catch((e: unknown) => {
      // Not reached or turned down, it shows no upgrade under way, as before.
      if (!(e instanceof ApiError)) throw e;
      console.warn("查询服务器升级失败", e);
    });
  }, []);
  const latest = server.latest !== null && newer(server.latest, server.server) ? server.latest : null;
  const howTo = <Help to="server#升级">查看升级方法</Help>;
  const start = async (version: string) => {
    const body = "服务器将下载约 45 MB，更新时各设备断开几秒；新版本无法启动时自动回退。";
    if (await confirm({ title: `升级到 ${version}？`, body, ok: "升级" })) await upgrade(version).catch((e) => snack(forUser("升级", e)));
  };
  // Once the server can upgrade itself: those that cannot, and those not asked yet, have the way by hand.
  const button = latest && (upgrading?.state === "idle" || upgrading?.state === "failed") && (
    <button className="text-btn" onClick={() => void start(latest)}>
      {upgrading.state === "failed" && upgrading.version === latest ? "重试" : "升级"}
    </button>
  );
  const text =
    upgrading?.state === "downloading" ? (
      `正在下载 ${upgrading.version}，${upgrading.total ? Math.floor((upgrading.received * 100) / upgrading.total) : 0}%`
    ) : upgrading?.state === "switching" || upgrading?.state === "restarting" ? (
      `正在重启，换上 ${upgrading.version}…`
    ) : upgrading?.state === "upgraded" ? (
      `已升级到 ${upgrading.version}`
    ) : upgrading?.state === "lost" ? (
      "服务器没有重新启动，请在服务器上查看（docker compose ps）"
    ) : upgrading?.state === "failed" ? (
      <>
        {upgrading.message}，{howTo}
      </>
    ) : server.latest === null ? (
      "无法查询最新版本"
    ) : !latest ? (
      `已是最新版本，${ago(server.at, new Date())}检查`
    ) : button ? (
      `可升级到 ${latest}`
    ) : (
      <>
        可升级到 {latest}，{howTo}
      </>
    );
  return (
    <div className="row">
      <div className="row-inner">
        <span className="folder-main">
          <span>服务器版本</span>
          <span className="folder-sub full">{text}</span>
        </span>
        <span className="row-value">{server.server}</span>
        {button}
      </div>
    </div>
  );
}

/** Every account on the server; someone else's password set, or their account deleted
 * (docs/design.md#账号). */
function Accounts() {
  const { user } = useSession();
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [resetting, setResetting] = useState<Account | null>(null);
  const [error, failed] = useFailure();
  const { confirm, snack } = useFeedback();
  useEffect(() => {
    api<Account[]>("GET", "/admin/users").then(setAccounts, failed);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads once when opened
  }, []);
  const remove = async (a: Account) => {
    const body = `${a.display_name} 的事项、文件夹、附件和共享给别人的文件夹都会删除，不能撤销。`;
    if (!(await confirm({ title: `删除“${a.display_name}”的账号？`, body, ok: "删除", danger: true }))) return;
    if (!(await api("DELETE", `/admin/users/${a.id}`).then(() => true, failed))) return;
    setAccounts((list) => list && list.filter((x) => x.id !== a.id));
    snack(`已删除“${a.display_name}”的账号`);
  };
  const now = new Date();
  return (
    <>
      {error && <p className="form-error">{error}</p>}
      <div className="group">
        {accounts?.map((a) => (
          <div key={a.id} className="row">
            <div className="row-inner">
              <Avatar name={a.display_name} size={32} />
              <span className="folder-main">
                <span>
                  {a.display_name}
                  {a.id === user.id && "（我）"}
                </span>
                <span className="folder-sub">
                  {[`用户名 ${a.username}`, a.is_admin && "管理员", a.last_used_at !== null && `${ago(a.last_used_at, now)}用过`].filter(Boolean).join(" · ")}
                </span>
              </span>
              {a.id !== user.id && (
                <MenuButton
                  label="账号操作"
                  items={[
                    { icon: KeyRound, label: "重设密码", onSelect: () => setResetting(a) },
                    { icon: Trash2, label: "删除账号", danger: true, onSelect: () => void remove(a) },
                  ]}
                />
              )}
            </div>
          </div>
        ))}
      </div>
      {resetting && <ResetPassword account={resetting} onClose={() => setResetting(null)} />}
    </>
  );
}

/** A new password for someone who has forgotten theirs. */
function ResetPassword({ account, onClose }: { account: Account; onClose(): void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const { snack } = useFeedback();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) return setError("请填写新密码");
    try {
      await api("POST", `/admin/users/${account.id}/password`, { password } satisfies SetPassword);
      snack(`已重设“${account.display_name}”的密码`);
      onClose();
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      setError(e.message);
    }
  };
  const form = useId();
  return (
    <Modal
      title={`重设“${account.display_name}”的密码`}
      onClose={onClose}
      footer={
        <>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <button type="button" className="text-btn" onClick={onClose}>
            取消
          </button>
          <button className="filled-btn" form={form}>
            重设
          </button>
        </>
      }
    >
      <form id={form} onSubmit={submit}>
        <label className={`field${error ? " error" : ""}`}>
          <span>
            新密码 <span className="hint">至少 8 位</span>
          </span>
          <input
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => (setPassword(e.target.value), setError(""))}
            aria-invalid={!!error}
          />
        </label>
      </form>
      <p className="group-note">{account.display_name} 已登录的设备都要用新密码重新登录。</p>
    </Modal>
  );
}

/** The link that opens registration with an invite code: on the server, which in the app is not
 * where the page comes from. */
const inviteLink = (code: string) => `${serverUrl() || location.origin}/?invite=${code}`;

function Invites() {
  const [invites, setInvites] = useState<Invite[] | null>(null);
  const [error, failed] = useFailure();
  const { snack } = useFeedback();
  useEffect(() => {
    api<Invite[]>("GET", "/invites").then(setInvites, failed);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads once when opened
  }, []);
  const copy = useCopy();
  const invite = async () => {
    const made = await api<Invite>("POST", "/invites").catch(failed);
    if (!made) return;
    setInvites((list) => [made, ...(list ?? [])]);
    // The invite is made whether or not the link reaches the clipboard: a click a while back may no
    // longer allow copying, on a page on plain HTTP.
    await copyText(inviteLink(made.code)).then(
      () => snack("已复制邀请链接"),
      () => snack("邀请码已生成，点它右边的按钮复制链接"),
    );
  };
  const now = new Date();
  return (
    <>
      {error && <p className="form-error">{error}</p>}
      <div className="group">
        {invites?.map((i) => (
          <div key={i.code} className="row">
            <div className="row-inner">
              <span className="token-ic">
                <Icon of={Mail} size={18} />
              </span>
              <span className="folder-main">
                <span className="tabular-nums">{i.code}</span>
                <span className="folder-sub">{i.used_by ? `${i.used_by} 已注册` : `未使用，${ago(i.created_at, now)}生成`}</span>
              </span>
              {!i.used_by && (
                <Tip label="复制邀请链接">
                  <button className="icon-btn sm" onClick={() => copy(inviteLink(i.code), "邀请链接")}>
                    <Icon of={Copy} size={16} />
                  </button>
                </Tip>
              )}
            </div>
          </div>
        ))}
        <button className="row add-row" onClick={invite}>
          <div className="row-inner">
            <Icon of={Mail} />
            生成邀请码
          </div>
        </button>
      </div>
      <p className="group-note">每人一个账号，数据彼此独立。每个邀请码只能注册一个账号。</p>
    </>
  );
}

/** Whether photos are made smaller before they are uploaded (docs/design/attachments.md), for everyone on the
 * server. As last fetched, then as the server has it. */
function AttachmentSettings() {
  const { snack } = useFeedback();
  const [on, setOn] = useState(() => serverSettings().compress_images);
  useEffect(() => {
    void fetchServerSettings().then(() => setOn(serverSettings().compress_images));
  }, []);
  const change = async (to: boolean) => {
    try {
      const s = await api<ServerSettings>("PUT", "/settings", { compress_images: to } satisfies Pick<ServerSettings, "compress_images">);
      keepServerSettings(s);
      setOn(s.compress_images);
    } catch (e) {
      snack(forUser("修改设置", e));
    }
  };
  return (
    <div className="group">
      <Switch label="压缩图片" sub="上传前将 JPEG 照片缩小到长边 2560 像素以内，并去除拍摄地点等信息。对所有用户生效。" on={on} onChange={(to) => void change(to)} />
    </div>
  );
}

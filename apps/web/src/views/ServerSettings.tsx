// The server's own settings, its admin's: its version and upgrading it, accounts, invites, the mailbox email
// reminders come from, its network, and attachments; in local mode the attachments alone, the server being
// the app's (docs/ui/settings.md).

import { Copy, KeyRound, Mail, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { ApiError, api, serverUrl } from "../api/http";
import type { Account } from "../api/types/Account";
import type { Invite } from "../api/types/Invite";
import type { MailboxTested } from "../api/types/MailboxTested";
import type { ServerSettings } from "../api/types/ServerSettings";
import type { SetPassword } from "../api/types/SetPassword";
import type { SetServerSettings } from "../api/types/SetServerSettings";
import type { SmtpSettings } from "../api/types/SmtpSettings";
import { fetchServerSettings, keepServerSettings, serverSettings } from "../attach";
import { ago } from "../domain/dates";
import { inLocalMode } from "../local";
import { type ServerVersions, checkServer, followUpgrade, upgrade, useServerVersions, useUpgrading } from "../server-update";
import { useSession } from "../session";
import { copyText, useCopy } from "../ui/clipboard";
import { Action, Password, Seg, Switch } from "../ui/controls";
import { Modal, Tip, forUser, useFailure, useFeedback } from "../ui/feedback";
import { Help } from "../ui/help";
import { Icon } from "../ui/icons";
import { MenuButton } from "../ui/menu";
import { newer } from "../updates";
import { Avatar } from "./share";
import { tr } from "../i18n";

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
          <h2 className="group-title">{tr("版本")}</h2>
          <div className="group">
            <ServerVersion server={server} />
          </div>
        </>
      )}
      <h2 className="group-title">{tr("用户")}</h2>
      <Accounts />
      <h2 className="group-title">{tr("邀请注册")}</h2>
      <Invites />
      <h2 className="group-title">{tr("邮件和推送")}</h2>
      <MailSettings />
      <h2 className="group-title">{tr("网络")}</h2>
      <div className="group">
        <ServerSwitch
          setting="private_network"
          label={tr("允许连接内网地址")}
          sub={tr("AI 整理可连接服务器所在内网的地址，也可以用 http://。开启后，所有用户都能经由服务器访问该内网。")}
        />
      </div>
      <h2 className="group-title">{tr("附件")}</h2>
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
      console.warn("server upgrade not fetched", e);
    });
  }, []);
  const latest = server.latest !== null && newer(server.latest, server.server) ? server.latest : null;
  const howTo = <Help to="server#升级">{tr("查看升级方法")}</Help>;
  const percent = upgrading?.state === "downloading" ? (upgrading.total ? Math.floor((upgrading.received * 100) / upgrading.total) : 0) : null;
  // A download that trickles never times out: a minute at the same percent says so, and what else to do.
  const at = upgrading?.state === "downloading" ? `${upgrading.version} ${percent}` : null;
  const [stalledAt, setStalledAt] = useState<string | null>(null);
  useEffect(() => {
    if (at === null) return;
    const timer = setTimeout(() => setStalledAt(at), 60_000);
    return () => clearTimeout(timer);
  }, [at]);
  const stalled = at !== null && at === stalledAt;
  const start = async (version: string) => {
    setStalledAt(null);
    const body = tr("服务器将下载约 45 MB，更新时各设备断开几秒；新版本无法启动时自动回退。");
    if (await confirm({ title: tr("升级到 {{version}}？", { version }), body, ok: tr("升级") })) await upgrade(version).catch((e) => snack(forUser(tr("升级"), e)));
  };
  // Once the server can upgrade itself: those that cannot, and those not asked yet, have the way by hand.
  const button = latest && (upgrading?.state === "idle" || upgrading?.state === "failed") && (
    <button className="text-btn" onClick={() => void start(latest)}>
      {upgrading.state === "failed" && upgrading.version === latest ? tr("重试") : tr("升级")}
    </button>
  );
  const text =
    upgrading?.state === "downloading" ? (
      stalled ? (
        <>
          {tr("正在下载 {{version}}，{{v1}}%，进展缓慢，", { version: upgrading.version, v1: percent })}
          {howTo}
        </>
      ) : (
        tr("正在下载 {{version}}，{{v1}}%", { version: upgrading.version, v1: percent })
      )
    ) : upgrading?.state === "switching" || upgrading?.state === "restarting" ? (
      tr("正在重启，换上 {{version}}…", { version: upgrading.version })
    ) : upgrading?.state === "upgraded" ? (
      tr("已升级到 {{version}}", { version: upgrading.version })
    ) : upgrading?.state === "lost" ? (
      tr("服务器没有重新启动，请在服务器上查看（docker compose ps）")
    ) : upgrading?.state === "failed" ? (
      <>
        {tr("{{message}}，", { message: upgrading.message })}{howTo}
      </>
    ) : server.latest === null ? (
      tr("无法查询最新版本")
    ) : !latest ? (
      tr("已是最新版本，{{v1}}检查", { v1: ago(server.at, new Date()) })
    ) : button ? (
      tr("可升级到 {{latest}}", { latest })
    ) : (
      <>
        {tr("可升级到 {{latest}}，", { latest })}{howTo}
      </>
    );
  return (
    <div className="row">
      <div className="row-inner">
        <span className="folder-main">
          <span>{tr("服务器版本")}</span>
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
    const body = tr("{{display_name}} 的事项、文件夹、附件和共享给别人的文件夹都会删除，不能撤销。", { display_name: a.display_name });
    if (!(await confirm({ title: tr("删除“{{display_name}}”的账号？", { display_name: a.display_name }), body, ok: tr("删除"), danger: true }))) return;
    if (!(await api("DELETE", `/admin/users/${a.id}`).then(() => true, failed))) return;
    setAccounts((list) => list && list.filter((x) => x.id !== a.id));
    snack(tr("已删除“{{display_name}}”的账号", { display_name: a.display_name }));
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
                  {a.id === user.id && tr("（我）")}
                </span>
                <span className="folder-sub">
                  {[tr("用户名 {{username}}", { username: a.username }), a.is_admin && tr("管理员"), a.last_used_at !== null && tr("{{v1}}用过", { v1: ago(a.last_used_at, now) })].filter(Boolean).join(" · ")}
                </span>
              </span>
              {a.id !== user.id && (
                <MenuButton
                  label={tr("账号操作")}
                  items={[
                    { icon: KeyRound, label: tr("重设密码"), onSelect: () => setResetting(a) },
                    { icon: Trash2, label: tr("删除账号"), danger: true, onSelect: () => void remove(a) },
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
    if (!password) return setError(tr("请填写新密码"));
    try {
      await api("POST", `/admin/users/${account.id}/password`, { password } satisfies SetPassword);
      snack(tr("已重设“{{display_name}}”的密码", { display_name: account.display_name }));
      onClose();
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      setError(e.message);
    }
  };
  const form = useId();
  return (
    <Modal
      title={tr("重设“{{display_name}}”的密码", { display_name: account.display_name })}
      onClose={onClose}
      footer={
        <>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <button type="button" className="text-btn" onClick={onClose}>
            {tr("取消")}
          </button>
          <button className="filled-btn" form={form}>
            {tr("重设")}
          </button>
        </>
      }
    >
      <form id={form} onSubmit={submit}>
        <label className={`field${error ? " error" : ""}`}>
          {tr("新密码")}
          <Password
            autoComplete="new-password"
            value={password}
            onChange={(e) => (setPassword(e.target.value), setError(""))}
            aria-invalid={!!error}
          />
        </label>
      </form>
      <p className="group-note">{tr("{{display_name}} 已登录的设备都要用新密码重新登录。", { display_name: account.display_name })}</p>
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
      () => snack(tr("已复制邀请链接")),
      () => snack(tr("邀请码已生成，点它右边的按钮复制链接")),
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
                <span className="folder-sub">{i.used_by ? tr("{{used_by}} 已注册", { used_by: i.used_by }) : tr("未使用，{{v1}}生成", { v1: ago(i.created_at, now) })}</span>
              </span>
              {!i.used_by && (
                <Tip label={tr("复制邀请链接")}>
                  <button className="icon-btn sm" onClick={() => copy(inviteLink(i.code), tr("邀请链接"))}>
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
            {tr("生成邀请码")}
          </div>
        </button>
      </div>
      <p className="group-note">{tr("每人一个账号，数据彼此独立。每个邀请码只能注册一个账号。")}</p>
    </>
  );
}

/** Whether photos are made smaller before they are uploaded (docs/design/attachments.md), for everyone on the
 * server. */
function AttachmentSettings() {
  return (
    <div className="group">
      <ServerSwitch setting="compress_images" label={tr("压缩图片")} sub={tr("上传前将 JPEG 照片缩小到长边 2560 像素以内，并去除拍摄地点等信息。对所有用户生效。")} />
    </div>
  );
}

/** One of the server's settings that is on or off: as last fetched, then as the server has it. */
function ServerSwitch({ setting, label, sub }: { setting: keyof SetServerSettings; label: string; sub: string }) {
  const { snack } = useFeedback();
  const [on, setOn] = useState(() => serverSettings()[setting]);
  useEffect(() => {
    void fetchServerSettings().then(() => setOn(serverSettings()[setting]));
  }, [setting]);
  const change = async (to: boolean) => {
    try {
      const s = await api<ServerSettings>("PUT", "/settings", { [setting]: to } satisfies SetServerSettings);
      keepServerSettings(s);
      setOn(s[setting]);
    } catch (e) {
      snack(forUser(tr("修改设置"), e));
    }
  };
  return <Switch label={label} sub={sub} on={on} onChange={(to) => void change(to)} />;
}

/** The mailbox email reminders go out from (docs/design/email.md#发信邮箱): none until it is set. */
function MailSettings() {
  const [kept, setKept] = useState<SmtpSettings | null>();
  const [editing, setEditing] = useState(false);
  const [error, failed] = useFailure();
  useEffect(() => {
    api<SmtpSettings | null>("GET", "/settings/mail").then(setKept, failed);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads once when opened
  }, []);
  const changed = (smtp: SmtpSettings | null) => {
    setKept(smtp);
    keepServerSettings({ ...serverSettings(), mail: smtp !== null });
  };
  return (
    <>
      {error && <p className="form-error">{error}</p>}
      <div className="group">
        <Action label={tr("发信邮箱")} value={kept === undefined ? "" : (kept?.host ?? tr("未配置"))} onClick={() => setEditing(kept !== undefined)} />
      </div>
      <p className="group-note">{tr("配置后，用户可在“提醒”中开启邮件提醒。")}</p>
      {editing && kept !== undefined && <MailboxEditor kept={kept} onSaved={changed} onClose={() => setEditing(false)} />}
    </>
  );
}

type MailBusy = "test" | "save" | "delete";

/** 465 is encrypted as it connects, any other port with STARTTLS: those two, and another one kept. */
const ports = (port: number): [string, string][] => [
  ["465", tr("SSL（465）")],
  ["587", tr("STARTTLS（587）")],
  ...(port === 465 || port === 587 ? [] : [[String(port), tr("STARTTLS（{{port}}）", { port })] as [string, string]]),
];

function MailboxEditor({ kept, onSaved, onClose }: { kept: SmtpSettings | null; onSaved(smtp: SmtpSettings | null): void; onClose(): void }) {
  const [form, setForm] = useState<SmtpSettings>(() => kept ?? { host: "", port: 465, username: "", password: "", name: "NextTodo" });
  const [sent, setSent] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<MailBusy | null>(null);
  const { confirm, snack } = useFeedback();
  /** Counts the edits, so that a test's result is not taken for settings changed since. */
  const edits = useRef(0);
  const set = (change: Partial<SmtpSettings>) => {
    edits.current++;
    setForm({ ...form, ...change });
    setSent("");
    setError("");
  };
  const typed: SmtpSettings = { ...form, host: form.host.trim(), username: form.username.trim(), from: form.from?.trim() || undefined, name: form.name.trim() };
  const run = async (what: MailBusy, f: () => Promise<void>) => {
    setBusy(what);
    try {
      await f();
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };
  // Longer than the server waits for the mail server.
  const test = () =>
    run("test", async () => {
      const at = edits.current;
      const { to } = await api<MailboxTested>("POST", "/settings/mail/test", typed, 60_000);
      if (edits.current === at) setSent(tr("已发送到 {{to}}，请查收", { to }));
    });
  const save = () =>
    run("save", async () => {
      onSaved(await api<SmtpSettings>("PUT", "/settings/mail", typed));
      onClose();
    });
  const remove = () =>
    run("delete", async () => {
      const body = tr("服务器不再发送邮件提醒。用户的邮箱保留，重新配置后照常发送。");
      if (!(await confirm({ title: tr("删除发信邮箱？"), body, ok: tr("删除"), danger: true }))) return;
      await api("DELETE", "/settings/mail");
      onSaved(null);
      onClose();
      snack(tr("已删除发信邮箱"));
    });
  return (
    <Modal
      title={tr("发信邮箱")}
      onClose={onClose}
      footer={
        <>
          {kept && (
            <button type="button" className="text-btn danger-text" onClick={remove} disabled={busy !== null}>
              {tr("删除")}
            </button>
          )}
          <button type="button" className="tonal-btn" onClick={test} disabled={busy !== null}>
            {busy === "test" ? tr("正在发送…") : tr("发送测试邮件")}
          </button>
          <button type="button" className="filled-btn" onClick={save} disabled={busy !== null}>
            {tr("保存")}
          </button>
        </>
      }
    >
      <label className="field">
        {tr("发信服务器")}
        <input value={form.host} placeholder="smtp.qq.com" inputMode="url" autoCapitalize="off" spellCheck={false} onChange={(e) => set({ host: e.target.value })} />
      </label>
      <div className="field">
        {tr("加密方式")}
        <Seg label={tr("加密方式")} items={ports(kept?.port ?? 465)} value={String(form.port)} onChange={(port) => set({ port: Number(port) })} />
      </div>
      <label className="field">
        {tr("账号")}
        <input value={form.username} autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={(e) => set({ username: e.target.value })} />
      </label>
      <label className="field">
        <span>
          {tr("密码")} <span className="hint">{kept?.username && form.username.trim() === kept.username ? tr("已保存，不修改请留空") : tr("QQ、163 等邮箱填开启 SMTP 后获得的授权码")}</span>
        </span>
        <Password autoComplete="off" value={form.password} onChange={(e) => set({ password: e.target.value })} />
      </label>
      <label className="field">
        {tr("发件地址")}
        <input value={form.from ?? ""} placeholder={tr("同账号")} autoCapitalize="off" spellCheck={false} onChange={(e) => set({ from: e.target.value })} />
      </label>
      <label className="field">
        {tr("发件人名称")}
        <input value={form.name} onChange={(e) => set({ name: e.target.value })} />
      </label>
      {sent && <p className="form-ok">{sent}</p>}
      {error && <p className="form-error">{error}</p>}
    </Modal>
  );
}

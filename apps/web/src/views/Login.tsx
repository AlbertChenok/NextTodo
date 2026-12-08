import { ChevronRight, Cloud, MonitorSmartphone, ScanQrCode } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { NextTodo } from "../mobile";
import { ApiError, FOREIGN, api, keepSession, native, phoneApp, serverUrl, setServer, webLocal } from "../api/http";
import { thisDeviceName } from "../devices";
import type { Session as SignedIn } from "../api/types/Session";
import type { SetupNeeded } from "../api/types/SetupNeeded";
import type { User } from "../api/types/User";
import * as local from "../local";
import { MIN_SERVER, heardFrom, tooOld, tooOldText } from "../server-update";
import type { Session } from "../session";
import { Password, Seg } from "../ui/controls";
import { forUser, useFeedback } from "../ui/feedback";
import { Help, QQ_GROUP } from "../ui/help";
import { Icon } from "../ui/icons";
import { UserError, sentences, tr } from "../i18n";

/** `onSignIn` signs in with `request`, which asks the server and says who signed in; `onLocal` hears
 * of the session opened in local mode. */
export function Login({
  onSignIn,
  onLocal,
  notice,
}: {
  onSignIn(request: () => Promise<User>): Promise<void>;
  onLocal(session: Session): void;
  notice?: string;
}) {
  const invite = new URLSearchParams(location.search).get("invite") ?? "";
  const [mode, setMode] = useState<Mode>(invite ? "register" : "login");
  // Served by a desktop that other devices connect to (docs/local/lan.md), where only its code signs in.
  const [paired, setPaired] = useState(false);
  // The app opened for the first time asks how it is to be used; the form is for a server.
  const [choosing, setChoosing] = useState(native && !serverUrl() && !invite && !notice);
  const [form, setForm] = useState<Form>({ server: serverUrl(), invite, code: "", username: "", display_name: "", password: "" });
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const { confirm } = useFeedback();
  // A server with no account yet makes its first administrator (docs/deploy.md#第一个管理员); a desktop
  // that other devices connect to signs them in with a code (docs/local/lan.md#配对). The apps hear of
  // either as they sign in, the server's address typed in.
  useEffect(() => {
    if (!native && !invite)
      void api<SetupNeeded>("GET", "/auth/setup").then((s) => {
        if (s.pairing) {
          setMode("pair");
          setPaired(true);
        } else if (s.needed) setMode("setup");
      });
  }, [invite]);
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm({ ...form, [key]: e.target.value });
    setError(null);
    // Having no account yet was what the server typed in before said.
    if (key === "server" && mode === "setup") setMode("login");
  };

  // The fields shown, each to be filled in, as `field` puts them on the page.
  const asked: [keyof typeof form, string][] = [];
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const empty = asked.find(([key]) => !form[key]);
    if (empty) return setError({ message: tr("请填写{{v1}}", { v1: empty[1] }), field: empty[0] });
    void signIn(mode, form);
  };
  const signIn = async (mode: Mode, form: Form) => {
    setBusy(true);
    try {
      if (native) setServer(form.server);
      // Not into a server too old for this app, whose data it would not read (docs/design/updates.md).
      if (mode !== "pair") {
        await heardFrom();
        const old = tooOld();
        if (old) throw new UserError(tooOldText(old));
      }
      const account = { username: form.username.trim(), password: form.password, device: await thisDeviceName() };
      const named = { ...account, display_name: form.display_name.trim() };
      const body = {
        login: account,
        register: { ...named, invite: form.invite.trim() },
        setup: { ...named, code: form.code.trim() },
        pair: { code: form.code.trim(), device: account.device },
      }[mode];
      await onSignIn(async () => {
        const session = await api<SignedIn>("POST", `/auth/${mode}`, body);
        // First: in the phone apps, leaving local mode takes the session there with it.
        await local.forgetMode();
        if (phoneApp) await NextTodo.signIn({ user: session.user.id });
        await keepSession(session.secret);
        if (invite) history.replaceState(null, "", "/");
        return session.user;
      });
    } catch (e) {
      const code = e instanceof ApiError ? e.code : undefined;
      // The form says why it changed.
      if (code === "setup_needed") setMode("setup");
      else if (code === "pairing_needed") setMode("pair");
      else {
        // Another server's address typed in, or the administrator made on the server meanwhile.
        if (mode === "setup" && code === "conflict") setMode("login");
        // Saving on this device can fail too, say in a private window.
        setError(e instanceof ApiError ? apiError(e) : { message: forUser(ACT[mode], e) });
      }
      setBusy(false);
    }
  };

  // A desktop's QR code (docs/local/lan.md#配对): the first of its addresses that answers as one, the
  // local network's before an overlay network's.
  const scan = async () => {
    const { text } = await NextTodo.scanQr({ prefix: PAIR_LINK });
    if (!text) return;
    const link = new URLSearchParams(text.slice(PAIR_LINK.length));
    const [code, servers] = [link.get("code") ?? "", link.getAll("server")];
    setMode("pair");
    setError(null);
    setBusy(true);
    for (const server of servers) {
      setServer(server);
      try {
        // Another program there may answer with nothing.
        if (!(await api<SetupNeeded | undefined>("GET", "/auth/setup", undefined, REACH_MS))?.pairing) continue;
      } catch (e) {
        if (!(e instanceof ApiError)) throw e;
        continue;
      }
      const scanned = { ...form, server, code };
      setForm(scanned);
      return signIn("pair", scanned);
    }
    setForm({ ...form, server: servers[0] ?? "", code });
    setError({ message: tr("无法连接这台电脑，请确认手机和电脑在同一网络"), field: "server" });
    setBusy(false);
  };

  const enterLocal = async () => {
    setBusy(true);
    setError(null);
    try {
      const session = await local.enter((unsent) =>
        confirm({ title: tr("在本机使用？"), body: tr("这台设备上有 {{count}} 项改动尚未发到服务器，在本机使用后将丢失。", { count: unsent }), ok: tr("仍然使用"), danger: true }),
      );
      if (session) return onLocal(session);
    } catch (e) {
      setError({ message: forUser(tr("进入本机模式"), e) });
    }
    setBusy(false);
  };

  const field = (key: keyof typeof form, label: string, { type, ...props }: React.InputHTMLAttributes<HTMLInputElement>, hint?: ReactNode) => {
    asked.push([key, label]);
    const input = { value: form[key], onChange: set(key), "aria-invalid": error?.field === key, ...props };
    return (
      <label className={`field${error?.field === key ? " error" : ""}`}>
        <span>
          {label} {hint && <span className="hint">{hint}</span>}
        </span>
        {type === "password" ? <Password {...input} /> : <input type={type} {...input} />}
      </label>
    );
  };
  // Keyed apart, the form opens at its top, not where the choice was scrolled to.
  if (choosing)
    return (
      <div key="choosing" className="login" data-tauri-drag-region="deep">
        <div className="login-card">
          <Brand />
          <Way icon={MonitorSmartphone} title={tr("在本机使用")} sub={tr("无须服务器和账号，可借网盘在多台设备间同步")} disabled={busy} onClick={enterLocal} />
          <Way icon={Cloud} title={tr("连接服务器")} sub={tr("连接自行部署的服务端，实时同步，可共享文件夹")} disabled={busy} onClick={() => setChoosing(false)} />
          {error && <p className="form-error">{error.message}</p>}
          <p className="help-line">
            <Help to="#modes">{tr("了解两种用法")}</Help>
          </p>
        </div>
      </div>
    );
  return (
    <div key="form" className="login" data-tauri-drag-region="deep">
      <form className="login-card" onSubmit={submit}>
        <Brand />
        {mode === "setup" ? (
          <p className="login-setup">{tr("服务器还没有账号，先创建管理员。")}</p>
        ) : paired ? (
          <p className="login-setup">{tr("这是一台电脑上的 NextTodo，用它显示的配对码连接。")}</p>
        ) : (
          <Seg
            label={tr("方式")}
            items={native ? [["login", tr("登录")], ["register", tr("邀请码注册")], ["pair", tr("配对码")]] : [["login", tr("登录")], ["register", tr("邀请码注册")]]}
            value={mode}
            onChange={(m) => (setMode(m), setError(null))}
          />
        )}
        {notice && !error && <p className="form-error">{notice}</p>}
        {native &&
          field(
            "server",
            tr("服务器地址"),
            // Not changed while it answers: what it says is of this address.
            { autoComplete: "url", autoCapitalize: "none", inputMode: "url", placeholder: "todo.example.com", readOnly: busy },
            mode === "pair" ? undefined : <Help to="server">{tr("如何部署")}</Help>,
          )}
        {mode === "register" && field("invite", tr("邀请码"), { autoComplete: "off" })}
        {mode === "setup" && field(
            "code",
            tr("设置码"),
            { autoComplete: "off", autoCapitalize: "characters", spellCheck: false },
            <>
              {tr("在服务端的日志里，")}<Help to="server#account">{tr("如何查看")}</Help>
            </>,
          )}
        {mode === "pair" && field("code", tr("配对码"), { autoComplete: "off", autoCapitalize: "characters", spellCheck: false }, tr("在电脑的“设置 → 本机模式 → 添加设备”中"))}
        {mode !== "pair" && field("username", tr("用户名"), { autoComplete: "username", autoCapitalize: "none" }, mode === "login" ? undefined : tr("字母、数字和下划线，3–32 位"))}
        {mode !== "login" && mode !== "pair" && field("display_name", tr("显示名"), { autoComplete: "nickname" }, tr("向他人显示的名称"))}
        {mode !== "pair" && field("password", tr("密码"), { type: "password", autoComplete: mode === "login" ? "current-password" : "new-password" })}
        {error && (
          <p className="form-error" role="alert">
            {error.message}
          </p>
        )}
        <button className="filled-btn" disabled={busy}>
          {mode === "setup" ? tr("创建并登录") : ACT[mode]}
        </button>
        {/* The phones' apps have a QR scanner. */}
        {phoneApp && mode !== "setup" && (
          <button type="button" className="tonal-btn" disabled={busy} onClick={() => void scan()}>
            <Icon of={ScanQrCode} size={20} />
            {tr("扫码连接")}
          </button>
        )}
        {native && (
          <div className="login-local">
            <button type="button" className="text-btn" disabled={busy} onClick={enterLocal}>
              {tr("在本机使用")}
            </button>
            <p>{tr("无须服务器，可借网盘同步")}</p>
          </div>
        )}
      </form>
    </div>
  );
}

type Mode = "login" | "register" | "setup" | "pair";
type Form = { server: string; invite: string; code: string; username: string; display_name: string; password: string };

const ACT = { login: tr("登录"), register: tr("注册"), setup: tr("创建管理员"), pair: tr("连接") };

/** What a desktop's QR code to pair with holds, its code and addresses after (`pairing_code` in
 * apps/desktop/src-tauri/src/lan.rs). */
const PAIR_LINK = "nexttodo://connect?";
/** How long an address in it may take to answer: on another network, it never does. */
const REACH_MS = 4000;

/** What the server said. In the apps, an answer that isn't NextTodo's to a sign-in is often from a
 * drive's WebDAV address meant for 借网盘同步, but may be a proxy's, a redirect's or a website's, so it
 * doesn't say which; a proxy whose NextTodo is down says 502–504. */
function apiError(e: ApiError): { message: string; field?: string } {
  if (native && e.code === FOREIGN && (e.status < 502 || e.status > 504))
    return { message: tr("该地址没有正常回应登录（HTTP {{status}}），请检查服务器地址。借网盘同步无须登录，请选择下方的“在本机使用”", { status: e.status }), field: "server" };
  return { message: e.message, field: e.field };
}

function Way({ icon, title, sub, disabled, onClick }: { icon: typeof Cloud; title: string; sub: string; disabled: boolean; onClick(): void }) {
  return (
    <button type="button" className="way" disabled={disabled} onClick={onClick}>
      <Icon of={icon} size={24} />
      <span className="way-text">
        <b>{title}</b>
        <span>{sub}</span>
      </span>
      <Icon of={ChevronRight} size={18} />
    </button>
  );
}

export function Brand() {
  return (
    <div className="login-brand">
      <img className="brand-mark" src={`${import.meta.env.BASE_URL}icon.svg`} alt="" />
      <h1>NextTodo</h1>
      <p>{tr("理清先后，专注当下")}</p>
    </div>
  );
}

/** Local mode would not open, its server or its data: why, and what can be done. `retry` when trying
 * again may help; `settings` when a setting of the app's in the system's settings keeps it closed;
 * `taking` when the data is in another tab's on the app page, which trying again takes it from. */
export function StartFailedPage({
  message,
  retry,
  settings,
  taking,
  onRetry,
}: {
  message: string;
  retry: boolean;
  settings: boolean;
  taking: boolean;
  onRetry(): Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const { confirm } = useFeedback();
  const act = (what: string, f: () => Promise<void>) => () => {
    setBusy(true);
    setFailed("");
    void f()
      .catch((e) => setFailed(forUser(what, e)))
      .finally(() => setBusy(false));
  };
  const restore = () => local.restore((body) => confirm({ title: tr("用备份替换这台设备上的全部数据？"), body, ok: tr("恢复"), danger: true }));
  const again = (className: string) => (
    <button className={className} disabled={busy} onClick={act(tr("启动本机模式"), onRetry)}>
      {taking ? tr("在这里使用") : tr("重试")}
    </button>
  );
  return (
    <div className="login" data-tauri-drag-region="deep">
      <div className="login-card">
        <Brand />
        <p className="form-error">{message}</p>
        {failed && <p className="form-error">{failed}</p>}
        {settings ? (
          <button className="filled-btn" disabled={busy} onClick={act(tr("打开系统设置"), () => NextTodo.openAppSettings())}>
            {tr("前往设置")}
          </button>
        ) : (
          retry && again("filled-btn")
        )}
        <div className="login-local">
          {settings && retry && again("text-btn")}
          {!taking && (
            <button className="text-btn" disabled={busy} onClick={act(tr("恢复备份"), restore)}>
              {tr("恢复备份")}
            </button>
          )}
          {/* The app page has local mode alone. */}
          {!webLocal && (
            <button className="text-btn" disabled={busy} onClick={act(tr("改用服务器"), () => local.leave())}>
              {tr("改用服务器")}
            </button>
          )}
        </div>
        <p className="help-line">
          <a className="help" href={QQ_GROUP.url} target="_blank" rel="noreferrer">
            {tr("到 QQ 群反馈问题")}
          </a>
        </p>
      </div>
    </div>
  );
}

/** In an app, a server older than it takes, in place of the app (docs/design/updates.md). */
export function OldServerPage({ version, admin, onRetry, onSignOut }: { version: string; admin: boolean; onRetry(): Promise<void>; onSignOut(): Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const run = (f: () => Promise<void>) => () => {
    setBusy(true);
    void f().finally(() => setBusy(false));
  };
  return (
    <div className="login" data-tauri-drag-region="deep">
      <div className="login-card">
        <Brand />
        <p className="form-error">{tr("服务器版本过旧")}</p>
        <p className="login-setup">
          {sentences([tr("服务器是 {{version}}，App 需要 {{min}} 或更新的版本。", { version, min: MIN_SERVER }), admin ? tr("请先升级服务器。") : tr("请联系管理员升级服务器。")])}
        </p>
        <button className="filled-btn" disabled={busy} onClick={run(onRetry)}>
          {tr("重试")}
        </button>
        <div className="login-local">
          <Help to="server#升级">{tr("查看升级方法")}</Help>
          <button className="text-btn" disabled={busy} onClick={run(onSignOut)}>
            {tr("退出登录")}
          </button>
        </div>
      </div>
    </div>
  );
}

// The privacy lock's screen, and its page of the settings (docs/ui/lock.md).

import { ChevronRight, Globe, Monitor, Trash2 } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { ApiError, api, app, phoneApp } from "../api/http";
import type { Device } from "../api/types/Device";
import { UNLOCK_WITHIN_MS, devicesOf, pending, requestOf, shownName, thisDevice } from "../devices";
import type { Checked } from "../domain/text";
import { useCommit, useSession, useView } from "../session";
import {
  IDLE,
  MAX_TRIES,
  type PrivacyLock,
  canLock,
  checkPin,
  isCode,
  isCurrent,
  lockNow,
  lockedBy,
  newCode,
  setCode,
  setIdle,
  setPin,
  setStart,
  tryPin,
  turnOff,
  turnOn,
  unlock,
  usePrivacyLock,
  useWrongTries,
} from "../lock";
import { Copyable, Password, Select, Switch } from "../ui/controls";
import { Modal, forUser, useFeedback } from "../ui/feedback";
import { Icon } from "../ui/icons";
import { MenuButton } from "../ui/menu";
import { tr } from "../i18n";

/** Takes the place of the app, in every window, while it is locked; `password`, whether the user has
 * one to unlock it with. Locked from elsewhere with no PIN set, only that unlocks it. */
export function LockScreen({ lock, password }: { lock: PrivacyLock | null; password: boolean }) {
  const tries = useWrongTries();
  const [step, setStep] = useState<"pin" | "recover" | "new">("pin");
  // Too many wrong PINs, here or in another tab.
  const at = step === "pin" && tries >= MAX_TRIES ? "recover" : step;
  const by = lockedBy();
  return (
    <div className="login" data-tauri-drag-region="deep">
      <div className="login-card">
        <div className="login-brand">
          <img className="brand-mark" src={`${import.meta.env.BASE_URL}icon.svg`} alt="" />
          <h1>{tr("NextTodo 已锁定")}</h1>
          {at === "new" ? <p>{tr("设一个新的 PIN")}</p> : by && <p>{tr("已在 {{device}} 上锁定", { device: by })}</p>}
        </div>
        {!lock && <PasswordUnlock />}
        {lock && at === "pin" && <PinEntry lock={lock} onPin={(pin) => tryPin(lock, pin)} onForgot={() => setStep("recover")} />}
        {lock && at === "recover" && <Recover lock={lock} password={password} action={tr("解锁")} onBack={tries < MAX_TRIES ? () => setStep("pin") : undefined} onRecovered={() => setStep("new")} />}
        {lock && at === "new" && (
          <NewPin onDone={(pin) => setPin(lock, pin).then(unlock)}>
            <button className="filled-btn">{tr("下一步")}</button>
          </NewPin>
        )}
      </div>
    </div>
  );
}

/** The account's password, with no PIN to unlock by; or another device unlocks it. */
function PasswordUnlock() {
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!typed) return setError(tr("请填写{{what}}", { what: tr("账号密码") }));
    setBusy(true);
    try {
      await api("POST", "/auth/verify", { password: typed });
      unlock();
    } catch (e) {
      setError(e instanceof ApiError && e.status === 400 ? tr("密码错误") : forUser(tr("核对密码"), e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit}>
      <label className={`field${error ? " error" : ""}`}>
        {tr("账号密码")}
        <Password autoFocus autoComplete="current-password" value={typed} aria-invalid={!!error} onChange={(e) => (setTyped(e.target.value), setError(""))} />
      </label>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <button className="filled-btn" disabled={busy}>
        {tr("解锁")}
      </button>
      <p className="login-setup below">{tr("也可在其他设备的“设置 → 隐私锁”中解锁。")}</p>
    </form>
  );
}

const digits = (typed: string) => typed.replace(/\D/g, "");

/** `onPin` says whether the PIN was right, and so this gone, with the lock screen or for the next step. */
function PinEntry({ lock, label = "PIN", onPin, onForgot }: { lock: PrivacyLock; label?: string; onPin(pin: string): Promise<boolean>; onForgot(): void }) {
  const tries = useWrongTries();
  const [pin, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState(false);
  const attempt = async (typed: string) => {
    setBusy(true);
    if (await onPin(typed)) return;
    setBusy(false);
    setTyped("");
    setWrong(true);
  };
  return (
    <form onSubmit={(e) => (e.preventDefault(), pin && !busy && void attempt(pin))}>
      <label className={`field${wrong ? " error" : ""}`}>
        {label}
        <input
          autoFocus
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          readOnly={busy}
          value={pin}
          aria-invalid={wrong}
          onChange={(e) => {
            const typed = digits(e.target.value);
            setTyped(typed);
            setWrong(false);
            if (typed.length === lock.length) void attempt(typed);
          }}
        />
      </label>
      {wrong && (
        <p className="form-error" role="alert">
          {tr("PIN 错误，还可尝试 {{count}} 次", { count: MAX_TRIES - tries })}
        </p>
      )}
      <div className="login-local">
        <button type="button" className="text-btn" onClick={onForgot}>
          {tr("忘记 PIN？")}
        </button>
      </div>
    </form>
  );
}

/** Unlocking, or getting on to change the lock, with the recovery code, checked here; or with the
 * account's password, which the server checks, when there is one: not the local user's, here or on a
 * device paired to it. */
function Recover({ lock, password, action, onBack, onRecovered }: { lock: PrivacyLock; password: boolean; action: string; onBack?: () => void; onRecovered(): void }) {
  const [by, setBy] = useState<"code" | "password">("code");
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const what = by === "code" ? tr("恢复码") : tr("账号密码");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!typed) return setError(tr("请填写{{what}}", { what }));
    setBusy(true);
    try {
      if (by === "code") return (await isCode(lock, typed)) ? onRecovered() : setError(tr("恢复码错误"));
      await api("POST", "/auth/verify", { password: typed });
      if (isCurrent(lock)) onRecovered();
    } catch (e) {
      setError(e instanceof ApiError && e.status === 400 ? tr("密码错误") : forUser(tr("核对密码"), e));
    } finally {
      setBusy(false);
    }
  };
  const switchTo = (to: typeof by) => () => {
    setBy(to);
    setTyped("");
    setError("");
  };
  return (
    <form onSubmit={submit}>
      {!onBack && (
        <p className="form-error">
          {password
            ? tr("PIN 已连续错误 {{MAX_TRIES}} 次，请用恢复码或账号密码{{action}}", { MAX_TRIES, action })
            : tr("PIN 已连续错误 {{MAX_TRIES}} 次，请用恢复码{{action}}", { MAX_TRIES, action })}
        </p>
      )}
      <label className={`field${error ? " error" : ""}`}>
        {what}
        {by === "code" ? (
          <input
            key={by}
            autoFocus
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            value={typed}
            aria-invalid={!!error}
            onChange={(e) => (setTyped(e.target.value), setError(""))}
          />
        ) : (
          <Password
            key={by}
            autoFocus
            autoComplete="current-password"
            value={typed}
            aria-invalid={!!error}
            onChange={(e) => (setTyped(e.target.value), setError(""))}
          />
        )}
      </label>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <button className="filled-btn" disabled={busy}>
        {action}
      </button>
      <div className="login-local">
        {password && (
          // Not while one is being checked: its answer is of the other.
          <button type="button" className="text-btn" disabled={busy} onClick={switchTo(by === "code" ? "password" : "code")}>
            {by === "code" ? tr("用账号密码{{action}}", { action }) : tr("用恢复码{{action}}", { action })}
          </button>
        )}
        {onBack && (
          <button type="button" className="text-btn" onClick={onBack}>
            {tr("输入 PIN")}
          </button>
        )}
      </div>
    </form>
  );
}

/** Asks for a new PIN twice; `children` are the buttons, one of them submitting. `onDone` once both
 * are the same. */
function NewPin({ onDone, children }: { onDone(pin: string): Promise<void>; children: ReactNode }) {
  const [first, setFirst] = useState<string | null>(null);
  const [pin, setTyped] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { snack } = useFeedback();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (pin.length < 4) return setError(tr("PIN 是 4 到 6 位数字"));
    setTyped("");
    if (first === null) return setFirst(pin);
    if (pin !== first) {
      setFirst(null);
      return setError(tr("两次输入的不一样，请重新输入"));
    }
    setBusy(true);
    onDone(pin)
      .catch((e: unknown) => snack(forUser(tr("设置 PIN"), e)))
      .finally(() => setBusy(false));
  };
  return (
    <form onSubmit={submit}>
      <label className={`field${error ? " error" : ""}`}>
        {first === null ? tr("输入 4 到 6 位数字") : tr("再输一遍")}
        <input
          // A new field for the second time, which password managers take for a new one.
          key={first === null ? "first" : "again"}
          autoFocus
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          value={pin}
          aria-invalid={!!error}
          onChange={(e) => (setTyped(digits(e.target.value)), setError(""))}
        />
      </label>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {children}
    </form>
  );
}

/** A new recovery code; `onSaved` puts it in place, once the user has kept it. */
function NewCode({ code, onSaved }: { code: string; onSaved(): Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const { snack } = useFeedback();
  const saved = () => {
    setBusy(true);
    onSaved()
      .catch((e: unknown) => snack(forUser(tr("保存恢复码"), e)))
      .finally(() => setBusy(false));
  };
  return (
    <>
      <Copyable label={tr("恢复码")} text={code} />
      <p className="group-note">{tr("忘记 PIN 时用它解锁。仅显示这一次，请存入密码管理器或另行记录")}</p>
      <div className="actions">
        <button className="filled-btn" disabled={busy} onClick={saved}>
          {tr("我已存好")}
        </button>
      </div>
    </>
  );
}

const idleText = (m: number | null) => (m === null ? tr("不自动锁定") : m === 60 ? tr("1 小时") : tr("{{count}} 分钟", { count: m }));

/** The minutes without input before it locks: those offered, one typed in, or never. */
function IdleRow({ lock }: { lock: PrivacyLock }) {
  const { prompt } = useFeedback();
  const minutes = lock.idle === null || IDLE.includes(lock.idle) ? IDLE : [...IDLE, lock.idle].sort((a, b) => a - b);
  const items: [string, string][] = [...minutes.map((m): [string, string] => [String(m), idleText(m)]), ["never", idleText(null)], ["custom", tr("自定义…")]];
  const change = async (v: string) => {
    if (v !== "custom") return setIdle(lock, v === "never" ? null : Number(v));
    const typed = await prompt({ title: tr("闲置多久锁定"), label: tr("分钟"), value: lock.idle === null ? "" : String(lock.idle), ok: tr("保存"), check: checkMinutes });
    if (typed) setIdle(lock, Number(typed));
  };
  return <Select look="row" label={tr("闲置多久锁定")} items={items} value={lock.idle === null ? "never" : String(lock.idle)} onChange={(v) => void change(v)} />;
}

function checkMinutes(s: string): Checked {
  const m = Number(s.trim());
  return Number.isInteger(m) && m >= 1 && m <= 1440 ? { ok: true, value: String(m) } : { ok: false, error: tr("分钟数须在 1–1440 之间") };
}

export function LockPage() {
  const lock = usePrivacyLock();
  const [open, setOpen] = useState<"on" | "off" | "pin" | "code" | null>(null);
  const close = () => setOpen(null);
  // Turned off in another tab, say: what was open for that lock goes, not to come back with another.
  if (!lock && open !== null && open !== "on") setOpen(null);
  // Phones have a lock screen of their own: here they lock and unlock the user's other devices.
  if (phoneApp) {
    return (
      <>
        <p className="group-note">{tr("手机用系统的锁屏。这里可以锁定或解锁其他设备")}</p>
        <OtherDevices />
      </>
    );
  }
  if (!canLock()) return <p className="group-note">{tr("经 HTTP 打开时无法使用隐私锁，请改用 HTTPS")}</p>;
  return (
    <>
      <div className="group">
        <Switch label={tr("隐私锁")} sub={tr("闲置一段时间后锁定 NextTodo，用 PIN 解锁。仅防他人查看，不加密数据")} on={lock !== null} onChange={(on) => setOpen(on ? "on" : "off")} />
      </div>
      {lock && (
        <>
          <div className="group">
            <IdleRow lock={lock} />
            {app === "desktop" && <Switch label={tr("启动时锁定")} sub={tr("每次打开 App 都先锁着，不论闲置了多久")} on={lock.start} onChange={(on) => setStart(lock, on)} />}
            <Entry onClick={() => setOpen("pin")}>{tr("修改 PIN")}</Entry>
            <Entry onClick={() => setOpen("code")}>{tr("换一个恢复码")}</Entry>
          </div>
          {lock.idle === null && (
            <p className="group-note">{app === "desktop" && lock.start ? tr("只在立即锁定、远程锁定和 App 启动时锁定") : tr("只在立即锁定和远程锁定时锁定")}</p>
          )}
          <div className="group">
            <button className="row" onClick={lockNow}>
              <div className="row-inner">{tr("立即锁定")}</div>
            </button>
          </div>
        </>
      )}
      <OtherDevices />
      {open === "on" && <TurnOn onClose={close} />}
      {open === "off" && lock && <TurnOff lock={lock} onClose={close} />}
      {open === "pin" && lock && <ChangePin lock={lock} onClose={close} />}
      {open === "code" && lock && <ChangeCode lock={lock} onClose={close} />}
    </>
  );
}

/** The user's other web and desktop apps, to lock and unlock from here (docs/design.md#远程锁定和解锁). */
function OtherDevices() {
  const session = useSession();
  const { board } = useView();
  const { confirm, snack } = useFeedback();
  const commit = useCommit();
  const me = thisDevice(session.user.id);
  const others = (board.snapshot.devices ?? []).filter((d) => d.id !== me);
  // When the unlocks asked from here were asked, to say so of one not done in time.
  const asked = useRef(new Set<number>());
  // Moved on as an unlock asked runs out, for its row to go back to locked.
  const [now, setNow] = useState(() => Date.now());
  const out = Math.min(...others.flatMap((d) => (d.request && !d.request.lock ? [d.request.at + UNLOCK_WITHIN_MS] : [])).filter((t) => t > now));
  useEffect(() => {
    if (out === Infinity) return;
    const timer = setTimeout(() => {
      const at = Date.now();
      setNow(at);
      for (const d of devicesOf(session.store) ?? []) {
        const r = d.request;
        if (r && !r.lock && at - r.at >= UNLOCK_WITHIN_MS && asked.current.delete(r.at)) snack(tr("没能解锁：那台设备不在线"));
      }
    }, out - Date.now());
    return () => clearTimeout(timer);
  }, [out, session, snack]);
  const ask = async (d: Device) => {
    const op = await requestOf(d, board.snapshot.devices?.find((x) => x.id === me));
    if (commit([op]) && !op.lock) asked.current.add(op.at);
  };
  const remove = async (d: Device) => {
    if (await confirm({ title: tr("移除“{{device}}”？", { device: shownName(d) }), body: tr("它还登录着的话，联网后会重新出现。"), ok: tr("移除"), danger: true })) {
      commit([{ op: "device.remove", id: d.id }]);
    }
  };
  if (!others.length) return null;
  return (
    <>
      <h2 className="group-title">{tr("其他设备")}</h2>
      <div className="group">
        {others.map((d) => {
          const r = pending(d, now);
          return (
            <div key={d.id} className="row prop-split">
              <div className="row-inner">
                <MenuButton className="prop-main" align="start" items={[{ icon: Trash2, label: tr("从列表移除"), danger: true, onSelect: () => void remove(d) }]}>
                  <span className="token-ic">
                    <Icon of={d.desktop ? Monitor : Globe} size={18} />
                  </span>
                  <span className="folder-main">
                    <span className="full">{shownName(d)}</span>
                    <span className="folder-sub">
                      {r ? (r.lock ? tr("正在锁定…") : tr("正在解锁…")) : d.locked ? tr("已锁定") : d.pin === false ? tr("未设隐私锁") : tr("未锁定")}
                    </span>
                  </span>
                </MenuButton>
                <button className="text-btn row-end" disabled={r !== null} onClick={() => void ask(d)}>
                  {d.locked ? tr("解锁") : tr("锁定")}
                </button>
              </div>
            </div>
          );
        })}
      </div>
      {others.some((d) => d.pin === false) && <p className="group-note">{tr("未设隐私锁的设备锁定后，可用账号密码解锁，或在其他设备上远程解锁。")}</p>}
    </>
  );
}

/** A row that opens a dialog. */
function Entry({ onClick, children }: { onClick(): void; children: ReactNode }) {
  return (
    <button className="row" onClick={onClick}>
      <div className="row-inner">
        <span>{children}</span>
        <span className="chev" style={{ marginLeft: "auto" }}>
          <Icon of={ChevronRight} size={18} />
        </span>
      </div>
    </button>
  );
}

function Actions({ onCancel }: { onCancel(): void }) {
  return (
    <div className="actions">
      <button type="button" className="text-btn" onClick={onCancel}>
        {tr("取消")}
      </button>
      <button className="filled-btn">{tr("下一步")}</button>
    </div>
  );
}

function TurnOn({ onClose }: { onClose(): void }) {
  const [pin, setTyped] = useState<string | null>(null);
  const [code] = useState(newCode);
  return (
    <Modal title={tr("设置 PIN")} onClose={onClose}>
      {pin === null ? (
        <NewPin onDone={async (p) => setTyped(p)}>
          <Actions onCancel={onClose} />
        </NewPin>
      ) : (
        <NewCode code={code} onSaved={() => turnOn(pin, code).then(onClose)} />
      )}
    </Modal>
  );
}

/** First the current PIN, as on the lock screen, or the recovery code or the account's password: anyone
 * at the device could change the lock or turn it off while it is open. `onVerified` only while this is
 * shown: an answer that comes after the dialog has closed does nothing. */
function Verify({ lock, action, onVerified }: { lock: PrivacyLock; action: string; onVerified(verified: PrivacyLock): void }) {
  const { user } = useSession();
  const tries = useWrongTries();
  const [forgot, setForgot] = useState(false);
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => void (shown.current = false);
  }, []);
  const verified = (l: PrivacyLock) => {
    if (shown.current) onVerified(l);
  };
  const pin = async (typed: string) => {
    const right = await checkPin(lock, typed);
    if (right) verified(lock);
    return right;
  };
  return forgot || tries >= MAX_TRIES ? (
    <Recover lock={lock} password={!user.local} action={action} onBack={tries < MAX_TRIES ? () => setForgot(false) : undefined} onRecovered={() => verified(lock)} />
  ) : (
    <PinEntry lock={lock} label={tr("当前 PIN")} onPin={pin} onForgot={() => setForgot(true)} />
  );
}

function TurnOff({ lock, onClose }: { lock: PrivacyLock; onClose(): void }) {
  return (
    <Modal title={tr("关闭隐私锁")} onClose={onClose}>
      <Verify lock={lock} action={tr("关闭", { context: "action" })} onVerified={() => (turnOff(), onClose())} />
    </Modal>
  );
}

/** The new PIN for the lock as it was verified, while it still is that: changed in another tab meanwhile,
 * it is verified again. */
function ChangePin({ lock, onClose }: { lock: PrivacyLock; onClose(): void }) {
  const [verified, setVerified] = useState<PrivacyLock | null>(null);
  return (
    <Modal title={tr("修改 PIN")} onClose={onClose}>
      {verified && isCurrent(verified) ? (
        <NewPin onDone={(pin) => setPin(verified, pin).then(onClose)}>
          <Actions onCancel={onClose} />
        </NewPin>
      ) : (
        <Verify lock={lock} action={tr("验证")} onVerified={setVerified} />
      )}
    </Modal>
  );
}

/** As `ChangePin`. */
function ChangeCode({ lock, onClose }: { lock: PrivacyLock; onClose(): void }) {
  const [code] = useState(newCode);
  const [verified, setVerified] = useState<PrivacyLock | null>(null);
  return (
    <Modal title={tr("换一个恢复码")} onClose={onClose}>
      {verified && isCurrent(verified) ? (
        <>
          <p className="group-note">{tr("点“我已存好”后，旧的恢复码随即失效")}</p>
          <NewCode code={code} onSaved={() => setCode(verified, code).then(onClose)} />
        </>
      ) : (
        <Verify lock={lock} action={tr("验证")} onVerified={setVerified} />
      )}
    </Modal>
  );
}

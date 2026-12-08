// The settings of reminders every device has (docs/ui/settings.md): the reminders a task gets as it is given
// a due date, and in the apps, which remind, whether reminders hide what they are of, and the daily
// digest; email reminders where the server sends them.

import { useSession, useSetPrefs, useView } from "../session";
import { type ReactNode, useEffect, useId, useState } from "react";
import { useLocation } from "wouter";
import type { EmailAddress } from "../api/types/EmailAddress";
import type { EmailCode } from "../api/types/EmailCode";
import type { Profile } from "../api/types/Profile";
import type { Remind } from "../api/types/Remind";
import type { User } from "../api/types/User";
import { ApiError, api, app } from "../api/http";
import { fetchServerSettings, serverSettings } from "../attach";
import { DAY_REMINDERS, MAX_REMINDERS, REMINDERS, inOrder, remindLabel, remindersLabel } from "../domain/dates";
import { zoneHere } from "../prefs";
import { AGAIN_MINUTES, setDailyDigest, setHideReminders, setRemindAgain, setRemindNotes, defaultReminders, useDailyDigest, useHideReminders, useRemindAgain, useRemindNotes } from "../remind-settings";
import { Action, MultiSelect, Select, Switch } from "../ui/controls";
import { Modal, forUser, useFeedback } from "../ui/feedback";
import { inLocalMode } from "../local";
import { TimeRow } from "./due";
import { settingsUrl } from "./nav";
import { useRemindBefore, useRemindOn } from "./remind";
import { tr } from "../i18n";

/** The menu of `presets` and those of `value`, the reminders picked, ordered as for a task due at
 * `time`; “自定义…” opens a dialog of the rows of `custom`, which adds its reminder. */
function Pick<R extends Remind>(p: {
  label: string;
  presets: R[];
  value: R[];
  time: string | undefined;
  onChange(v: R[]): void;
  custom: [ReactNode, R];
}) {
  const [adding, setAdding] = useState(false);
  const { snack } = useFeedback();
  const key = (r: Remind) => JSON.stringify(r);
  // A task given a due date gets them all, and can't be saved with more.
  const set = (v: R[]) => (v.length > MAX_REMINDERS ? snack(tr("提醒最多 {{MAX_REMINDERS}} 个", { MAX_REMINDERS })) : p.onChange(v));
  const value = inOrder(p.value, p.time);
  // From the due time back.
  const listed = inOrder([...p.presets, ...value], p.time).reverse();
  return (
    <>
      <MultiSelect
        label={p.label}
        text={remindersLabel(value.map(remindLabel))}
        groups={[{ options: listed.map((r) => ({ value: key(r), text: remindLabel(r) })) }]}
        value={value.map(key)}
        onChange={(keys) => set(listed.filter((r) => keys.includes(key(r))))}
        none={tr("不提醒")}
        more={[tr("自定义…"), () => setAdding(true)]}
      />
      {adding && (
        <Modal
          title={tr("自定义提醒")}
          onClose={() => setAdding(false)}
          footer={
            <>
              <button className="text-btn" onClick={() => setAdding(false)}>
                {tr("取消")}
              </button>
              <button className="filled-btn" onClick={() => (set(inOrder([...value, p.custom[1]], p.time)), setAdding(false))}>
                {tr("添加")}
              </button>
            </>
          }
        >
          <div className="group settings">{p.custom[0]}</div>
        </Modal>
      )}
    </>
  );
}

export function RemindSettings() {
  const defaults = defaultReminders(useView().board);
  const setPrefs = useSetPrefs();
  const before = useRemindBefore();
  const on = useRemindOn();
  const hidden = useHideReminders();
  const notes = useRemindNotes();
  const digest = useDailyDigest();
  const again = useRemindAgain();
  // As last fetched, then as the server has it.
  const [mails, setMails] = useState(() => serverSettings().mail);
  useEffect(() => {
    void fetchServerSettings().then(() => setMails(serverSettings().mail));
  }, []);
  return (
    <>
      <div className="group settings">
        {/* Only so far before the time: one by the day, 当天 09:00 say, would come after a task due
            earlier. Any time orders those alike. */}
        <Pick
          label={tr("有时间的事项")}
          presets={REMINDERS.map((before) => ({ before }))}
          value={defaults.timed}
          time="00:00"
          onChange={(timed) => setPrefs({ reminders: { ...defaults, timed } })}
          custom={before}
        />
        <Pick
          label={tr("只有日期的事项")}
          presets={DAY_REMINDERS}
          value={defaults.dated}
          time={undefined}
          onChange={(dated) => setPrefs({ reminders: { ...defaults, dated } })}
          custom={on}
        />
      </div>
      {app && (
        <>
          <div className="group settings">
            <Switch label={tr("显示描述")} sub={tr("通知里显示事项描述的第一行")} on={notes && !hidden} disabled={hidden} onChange={setRemindNotes} />
            <Switch label={tr("隐藏通知内容")} sub={tr("通知里不显示事项的标题和文件夹")} on={hidden} onChange={setHideReminders} />
          </div>
          <div className="group settings">
            <Switch
              label={tr("每日汇总")}
              sub={tr("每天定时通知今天截止和已逾期的未完成事项")}
              on={digest.on}
              onChange={(on) => setDailyDigest({ ...digest, on })}
            />
            {digest.on && <TimeRow value={digest.time} onChange={(time) => setDailyDigest({ ...digest, time })} />}
          </div>
          <div className="group settings">
            <Select
              look="row"
              label={tr("未处理时再次提醒")}
              items={[["off", tr("关")], ...AGAIN_MINUTES.map((m): [string, string] => [String(m), tr("每 {{count}} 分钟", { count: m })])]}
              value={again === null ? "off" : String(again)}
              onChange={(v) => setRemindAgain(v === "off" ? null : Number(v))}
            />
          </div>
          {again !== null && <p className="group-note">{tr("最多再提醒 5 次。点开通知、完成或稍后提醒后不再提醒。")}</p>}
        </>
      )}
      {mails ? <EmailReminders /> : <NoMailbox />}
    </>
  );
}

/** Email reminders (docs/design/email.md#用户的设置): on only with an address verified, which is asked for
 * first; the account's, as the server has it. */
/** To the administrator, where email reminders can be turned on. */
function NoMailbox() {
  const { user } = useSession();
  const [, navigate] = useLocation();
  if (!user.is_admin || inLocalMode()) return null;
  return (
    <div className="group settings">
      <Action label={tr("邮件提醒")} value={tr("未配置发信邮箱")} onClick={() => navigate(settingsUrl("server"))} />
    </div>
  );
}

function EmailReminders() {
  const session = useSession();
  const [user, setUser] = useState(session.user);
  const [verifying, setVerifying] = useState(false);
  const { snack } = useFeedback();
  useEffect(() => {
    void session.check().then(() => setUser(session.user));
  }, [session]);
  const changed = (u: User) => {
    session.setUser(u);
    setUser(u);
  };
  const turn = async (on: boolean) => {
    if (on && !user.email) return setVerifying(true);
    try {
      if (on) zoneHere(session);
      changed(await api<User>("PATCH", "/me", { email_reminders: on } satisfies Profile));
    } catch (e) {
      snack(forUser(on ? tr("打开邮件提醒") : tr("关闭邮件提醒"), e));
    }
  };
  return (
    <>
      <div className="group settings">
        <Switch label={tr("邮件提醒")} sub={tr("到点时同时发送邮件，用于收不到通知的设备")} on={user.email_reminders} onChange={(on) => void turn(on)} />
        {user.email_reminders && <Action label={tr("邮箱")} value={user.email ?? ""} onClick={() => setVerifying(true)} />}
      </div>
      {verifying && (
        <VerifyEmail
          address={user.email ?? ""}
          onClose={() => setVerifying(false)}
          onVerified={(u) => {
            zoneHere(session);
            changed(u);
            setVerifying(false);
          }}
        />
      )}
    </>
  );
}

/** Takes an address for email reminders, once the code sent to it is entered; the one before stays until then. */
function VerifyEmail({ address: before, onClose, onVerified }: { address: string; onClose(): void; onVerified(u: User): void }) {
  const [address, setAddress] = useState(before);
  const [code, setCode] = useState("");
  // Where the code went.
  const [sent, setSent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const send = async () => {
    const to = address.trim();
    if (!to) return setError({ message: tr("请填写邮箱"), field: "address" });
    setBusy(true);
    try {
      await api("POST", "/me/email", { address: to } satisfies EmailAddress);
      setSent(to);
      setError(null);
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      setError({ message: e.message, field: e.field ?? "address" });
    } finally {
      setBusy(false);
    }
  };
  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return setError({ message: tr("请填写验证码"), field: "code" });
    setBusy(true);
    try {
      onVerified(await api<User>("POST", "/me/email/verify", { code: code.trim() } satisfies EmailCode));
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      setError({ message: e.message, field: e.field });
      setBusy(false);
    }
  };
  const wrong = (field: string) => error?.field === field;
  const form = useId();
  return (
    <Modal
      title={tr("验证邮箱")}
      onClose={onClose}
      footer={
        <>
          {error && (
            <p className="form-error" role="alert">
              {error.message}
            </p>
          )}
          <button type="button" className="text-btn" onClick={onClose}>
            {tr("取消")}
          </button>
          <button type="button" className="tonal-btn" onClick={() => void send()} disabled={busy}>
            {sent ? tr("重新发送") : tr("发送验证码")}
          </button>
          <button className="filled-btn" form={form} disabled={busy || !sent}>
            {tr("验证")}
          </button>
        </>
      }
    >
      <form id={form} onSubmit={verify}>
        <label className={`field${wrong("address") ? " error" : ""}`}>
          {tr("邮箱")}
          <input
            type="email"
            autoComplete="email"
            autoFocus
            value={address}
            onChange={(e) => (setAddress(e.target.value), setError(null))}
            aria-invalid={wrong("address")}
          />
        </label>
        <label className={`field${wrong("code") ? " error" : ""}`}>
          <span>
            {tr("验证码")} <span className="hint">{sent ? tr("已发送至 {{sent}}，10 分钟内有效", { sent }) : tr("6 位数字")}</span>
          </span>
          <input
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => (setCode(e.target.value), setError(null))}
            aria-invalid={wrong("code")}
          />
        </label>
      </form>
      <p className="group-note">{tr("提醒邮件含事项的标题、时间和文件夹，会经过服务器的发信邮箱和所用邮箱的服务商。")}</p>
    </Modal>
  );
}

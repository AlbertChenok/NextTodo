// In the phone apps: what reminders, and on Android the widget and the calendar, need from the system,
// and where to grant it.

import { ChevronRight } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { type CalendarTarget, type DeviceCalendar, NextTodo, type ReminderSettings, calendarFolders, setCalendar, setCalendarFolders } from "../mobile";
import { app } from "../api/http";
import type { FolderId } from "../api/types/FolderId";
import { useSession, useView } from "../session";
import { Select, Switch } from "../ui/controls";
import { forUser, useFeedback } from "../ui/feedback";
import { Icon } from "../ui/icons";
import { FolderChecks } from "./pickers";
import { tr } from "../i18n";

const TIP_SEEN = "nexttodo.backgroundTip";

/** Whether the reminder card was turned on without the permission it needs, which the system
 * settings opened for: it goes on once that is given. */
let wantCard = false;

async function reminderSettings(): Promise<ReminderSettings> {
  const now = await NextTodo.reminderSettings();
  const card = wantCard && now.overlay && !now.card;
  wantCard = false;
  if (!card) return now;
  await NextTodo.setCard({ on: true });
  // Read again: with the card on, its channel counts too.
  return NextTodo.reminderSettings();
}

const calendarAllowed = async () => (await NextTodo.checkPermissions()).calendar === "granted";

/** Asks for notifications. When they stay off, say because the system no longer asks once they
 * were turned off in its settings or turned down for good, opens the app's system settings. */
async function allowNotifications() {
  if (!(await NextTodo.allowNotifications()).notify) await NextTodo.openAppSettings();
}

/** What the system allows, read again on coming back from its settings. */
function useAllowed<T>(read: () => Promise<T>): [T | null, () => Promise<void>] {
  const [state, setState] = useState<T | null>(null);
  const check = useCallback(() => read().then(setState), [read]);
  useEffect(() => {
    const shown = () => document.visibilityState === "visible" && check();
    void check();
    document.addEventListener("visibilitychange", shown);
    return () => document.removeEventListener("visibilitychange", shown);
  }, [check]);
  return [state, check];
}

/** In the reminders' section: notifications, and on Android their sound, exact alarms and the reminder
 * card. */
export function NotificationSettings() {
  const [state, check] = useAllowed(reminderSettings);
  if (!state) return null;
  const card = async (on: boolean) => {
    if (on && !state.overlay) {
      wantCard = true;
      return NextTodo.openOverlaySettings();
    }
    await NextTodo.setCard({ on });
    await check();
  };
  const notify = <Row title={tr("通知")} sub={state.notify ? tr("已允许") : tr("未允许时不会弹出提醒")} action={state.notify ? undefined : [tr("允许"), () => allowNotifications().then(check)]} />;
  if (app === "ios") return <div className="group">{notify}</div>;
  return (
    <>
      <h2 className="group-title">{tr("通知")}</h2>
      <div className="group">
        {notify}
        <Row title={tr("铃声和振动")} sub={state.notify && state.quiet ? tr("“提醒”这类通知已调低或静音，到点可能不响或不弹出") : tr("在系统设置中选择")} action={[tr("打开设置"), () => NextTodo.openReminderSound()]} />
        <Row title={tr("准时提醒")} sub={state.exact ? tr("已允许") : tr("未允许时提醒可能延迟几分钟")} action={state.exact ? undefined : [tr("前往设置"), () => NextTodo.openExactAlarmSettings()]} />
        <Switch label={tr("弹窗提醒")} sub={tr("到时在屏幕底部弹出卡片，直到手动关闭")} on={state.card} onChange={card} />
        {state.card && !state.overlay && <Row title={tr("显示在其他应用上层")} sub={tr("未允许时弹窗提醒改用顶部横幅")} action={[tr("前往设置"), () => NextTodo.openOverlaySettings()]} />}
      </div>
    </>
  );
}

/** The system's section on Android: running in the background, and the system calendar. */
export function SystemSettings() {
  const [calendar, check] = useAllowed(calendarAllowed);
  return (
    <>
      <div className="group">
        <Row title={tr("自启动和省电")} sub={HYPER_OS} action={[tr("打开设置"), () => NextTodo.openAppSettings()]} />
      </div>
      {calendar !== null && <CalendarSettings allowed={calendar} onAllowed={check} />}
    </>
  );
}

/** What HyperOS needs for the widget and reminders: docs/android.md#澎湃-os. */
const HYPER_OS = tr("澎湃 OS 需允许自启动、将省电策略设为“无限制”，小组件和提醒才能按时工作；如需在屏幕顶部弹出提醒，还需在通知设置的“提醒”中允许“悬浮通知”");

function Row({ title, sub, action }: { title: string; sub: string; action?: [string, () => unknown] }) {
  return (
    <div className="row">
      <div className="row-inner">
        <span className="folder-main">
          <span>{title}</span>
          <span className="folder-sub">{sub}</span>
        </span>
        {action && (
          <button className="text-btn" onClick={action[1]}>
            {action[0]}
          </button>
        )}
      </div>
    </div>
  );
}

/** Which calendar the tasks with a deadline are written into, if any (docs/android.md#写进系统日历). */
function CalendarSettings({ allowed, onAllowed }: { allowed: boolean; onAllowed(): void }) {
  const { snack } = useFeedback();
  const [target, setTarget] = useState<CalendarTarget | "off" | null>(null);
  const [calendars, setCalendars] = useState<DeviceCalendar[] | null>(null);
  const [denied, setDenied] = useState(false);
  useEffect(() => {
    // Read again once allowed: the calendar written to may have gone, and writing with it.
    NextTodo.calendar().then(
      (r) => setTarget(r.target ?? "off"),
      (e) => snack(forUser(tr("读取日历设置"), e)),
    );
    if (allowed)
      NextTodo.calendars().then(
        (r) => setCalendars(r.calendars),
        (e) => snack(forUser(tr("读取手机上的日历"), e)),
      );
  }, [allowed, snack]);
  if (target === null) return null;
  const change = (to: CalendarTarget | "off") =>
    setCalendar(to === "off" ? undefined : to).then(
      () => setTarget(to),
      (e) => snack(forUser(tr("设置写进的日历"), e)),
    );
  const turnOn = async () => {
    if ((await NextTodo.requestPermissions({ permissions: ["calendar"] })).calendar !== "granted") return setDenied(true);
    onAllowed();
    await change("own");
  };
  const settings: [string, () => unknown] = [tr("前往设置"), () => NextTodo.openAppSettings()];
  const chosen = typeof target === "number" ? calendars?.find((c) => c.id === target) : undefined;
  let body;
  if (target === "off") {
    body = denied && !allowed ? <Row title={tr("写进系统日历")} sub={tr("未允许读写日历，需在系统设置中允许")} action={settings} /> : <Row title={tr("写进系统日历")} sub={tr("在系统日历里查看带截止时间的事项")} action={[tr("打开"), turnOn]} />;
  } else if (!allowed) {
    body = <Row title={tr("写进系统日历")} sub={tr("未允许读写日历，日程暂停更新")} action={settings} />;
  } else if (calendars) {
    const items: [string, string][] = [["off", tr("关闭", { context: "off" })], ["own", "NextTodo"], ...calendars.map((c): [string, string] => [`${c.id}`, c.name === c.account ? c.name : tr("{{name}}（{{account}}）", { name: c.name, account: c.account })])];
    body = (
      <>
        <Select look="row" label={tr("写进系统日历")} items={items} value={`${target}`} onChange={(v) => change(v === "off" || v === "own" ? v : Number(v))} />
        <CalendarFolders />
      </>
    );
  }
  const where = target === "own" ? tr("写入 App 新建的“NextTodo”日历，仅存于这台手机。") : chosen?.synced ? tr("日程会随账号 {{account}} 同步到云端。", { account: chosen.account }) : tr("该日历仅存于这台手机。");
  return (
    <>
      <h2 className="group-title">{tr("系统日历")}</h2>
      <div className="group">{body}</div>
      {target !== "off" && allowed && calendars && <p className="group-note">{tr("{{where}}日程不带提醒，提醒仍由 NextTodo 发出。", { where })}</p>}
    </>
  );
}

/** Shown once on the first start: autostart is off by default on HyperOS. */
export function BackgroundTip() {
  const [seen, setSeen] = useState(() => localStorage.getItem(TIP_SEEN) !== null);
  if (seen) return null;
  const dismiss = () => {
    localStorage.setItem(TIP_SEEN, "");
    setSeen(true);
  };
  return (
    <div className="tip-card">
      <p>{tr("为确保提醒和小组件按时工作，请在系统设置中允许 NextTodo 自启动，并将省电策略设为“无限制”；如需在屏幕顶部弹出提醒，还需在通知设置的“提醒”中允许“悬浮通知”。此项也可在设置中找到。")}</p>
      <div className="tip-actions">
        <button className="text-btn" onClick={dismiss}>
          {tr("关闭")}
        </button>
        <button
          className="text-btn"
          onClick={() => {
            dismiss();
            void NextTodo.openAppSettings();
          }}
        >
          {tr("前往设置")}
        </button>
      </div>
    </div>
  );
}

/** The folders whose tasks the calendar gets (docs/android.md#写进系统日历). */
function CalendarFolders() {
  const { snack } = useFeedback();
  const { user } = useSession();
  const { board } = useView();
  const [folders, setFolders] = useState(() => calendarFolders(user.id));
  const [picking, setPicking] = useState(false);
  const change = (to: (FolderId | null)[]) => {
    setFolders(to);
    setCalendarFolders(user.id, to).catch((e) => snack(forUser(tr("更新系统日历"), e)));
  };
  // Without those gone, deleted or no longer shared with the user.
  const live = folders.filter((f) => board.hasFolder(f));
  const names = live.includes(null) ? tr("全部") : live.map((f) => board.folderName(f)).join(tr("、")) || tr("未选");
  return (
    <>
      <button className="row pick" onClick={() => setPicking(true)}>
        <div className="row-inner">
          <span className="row-name">{tr("写入的文件夹")}</span>
          <span className="row-value long">{names}</span>
          <Icon of={ChevronRight} size={16} />
        </div>
      </button>
      {picking && <FolderChecks title={tr("写入的文件夹")} chosen={live} onChange={change} onClose={() => setPicking(false)} />}
    </>
  );
}

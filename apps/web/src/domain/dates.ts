// Due dates as people read them. Dates and times are the user's local ones, as stored.

import type { Due } from "../api/types/Due";
import type { DueAfter } from "../api/types/DueAfter";
import type { Remind } from "../api/types/Remind";
import type { RemindAt } from "../api/types/RemindAt";
import type { RemindOn } from "../api/types/RemindOn";
import type { Task } from "../api/types/Task";
import type { WeekStart } from "../api/types/WeekStart";
import { language, tr } from "../i18n";

/** The day `d` is on here written as `options` ask, the way the interface's language writes it
 * (docs/design/languages.md#写法). As a day in UTC: a formatter keeps the time zone it was made in, and the
 * system's may change meanwhile. */
function format(options: Intl.DateTimeFormatOptions) {
  const f = new Intl.DateTimeFormat(language, { ...options, timeZone: "UTC" });
  return (d: Date) => f.format(new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())));
}

/** The days of a week from Sunday, as `format` writes them; 2023-01-01 was a Sunday. */
const week = (weekday: "narrow" | "short" | "long") => Array.from({ length: 7 }, (_, i) => format({ weekday })(new Date(2023, 0, 1 + i)));
const WEEK_SHORT = week("short");
const WEEK_LONG = week("long");
const narrow = week("narrow");
/** The shortest names that tell the days apart: the narrow ones in Chinese, `五`; in English, where two
 * are `T`, the short ones, `Fri`. */
const WEEK = new Set(narrow).size === 7 ? narrow : WEEK_SHORT;
const cut = WEEK.map((name) => name.slice(0, 2));
/** In a circle, two letters while they still tell the days apart: `一`, `Mo`. */
const WEEK_CIRCLE = new Set(cut).size === 7 ? cut : WEEK;
const MONTH_DAY = { month: "short", day: "numeric" } as const;
const pad = (n: number) => String(n).padStart(2, "0");

/** `YYYY-MM-DD` of a moment, in local time. */
export const isoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** `HH:MM` of a moment, in local time. */
export const isoTime = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** The next time on the five minutes after `now`, as `HH:MM`: the nearest may be gone already, and a due
 * time it is set to would be due at once. 23:55 at the latest, gone or not. */
export function nextFive(now: Date): string {
  const m = Math.min((Math.floor((now.getHours() * 60 + now.getMinutes()) / 5) + 1) * 5, 23 * 60 + 55);
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

/** `HH:MM` of a time typed: `9:07`, `907`, or the hour alone, `9`; with a full-width colon or a dot as
 * well, as Chinese input methods give them. Null if it is none. */
export function parseTime(s: string): string | null {
  const m = /^(\d{1,2})(?:[:：.]?(\d{2}))?$/.exec(s.trim());
  if (!m) return null;
  const [h, min] = [Number(m[1]), Number(m[2] ?? 0)];
  return h < 24 && min < 60 ? `${pad(h)}:${pad(min)}` : null;
}

/** `2026-11-04 16:30 星期三`: the local time, as AI organizing reads "tomorrow" by, whatever the
 * interface's language. */
export const localTime = (d: Date) => `${isoDate(d)} ${isoTime(d)} 星期${"日一二三四五六"[d.getDay()]}`;

/** `11月20日`, `Nov 20`. */
export const monthDay = format(MONTH_DAY);
const monthDayYear = format({ ...MONTH_DAY, year: "numeric" });

/** `11月20日`, `Nov 20`; with the year when it is not `now`'s: `2027年3月15日`, `Mar 15, 2027`. */
export const dateOf = (d: Date, now: Date) => (d.getFullYear() === now.getFullYear() ? monthDay : monthDayYear)(d);

/** `周五`, `Fri`. */
export const weekdayName = (d: Date) => WEEK_SHORT[d.getDay()];

/** Day `i` of a week from Monday, 0–6, as repeats pick them: `一`, `Mon`; in a circle, `一`, `Mo`; in
 * full, `星期一`, `Monday`. */
export const nthWeekday = (i: number) => WEEK[(i + 1) % 7];
export const nthWeekdayCircle = (i: number) => WEEK_CIRCLE[(i + 1) % 7];
export const nthWeekdayLong = (i: number) => WEEK_LONG[(i + 1) % 7];

/** `星期五`, `Friday`. */
export const weekdayLong = (d: Date) => WEEK_LONG[d.getDay()];

const monthShort = format({ month: "short" });
const monthLong = format({ year: "numeric", month: "long" });
const yearLong = format({ year: "numeric" });

/** A month in a year's calendar: `12月`, `Dec`. */
export const monthName = (month: number) => monthShort(new Date(2000, month, 1));

/** A calendar's title: `2026年12月`, `December 2026`; a year's, `2026年`, `2026`. */
export const monthTitle = (year: number, month: number) => monthLong(new Date(year, month, 1));
export const yearTitle = (year: number) => yearLong(new Date(year, 0, 1));

/** `3 天`, `3 days`; and so for hours and minutes. */
export const daysText = (count: number) => tr("{{count}} 天", { count });
export const hoursText = (count: number) => tr("{{count}} 小时", { count });
export const minutesText = (count: number) => tr("{{count}} 分钟", { count });

/** The start of `date`, `YYYY-MM-DD`, in local time. */
export function day(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** When it is due: the time given, or the end of the day for a date alone. */
export function deadline(due: Due): Date {
  const d = day(due.date);
  if (!due.time) return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
  const [h, m] = due.time.split(":").map(Number);
  d.setHours(h, m);
  return d;
}

const daysFrom = (now: Date, date: string) =>
  Math.round((day(date).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 864e5);

export type DueKind = "overdue" | "today" | "week" | "later";

export function dueKind(due: Due, now: Date): DueKind {
  if (deadline(due) <= now) return "overdue";
  const days = daysFrom(now, due.date);
  return days === 0 ? "today" : days <= 7 ? "week" : "later";
}

/** `还有 3 天`, `逾期 5 小时`, `还有 20 分钟`: how long until it is due or since; by the hour within a day
 * of a due time or on its date, by the date otherwise. Null for a date alone due today, which `今天`
 * already says. */
export function dueIn(due: Due, now: Date): string | null {
  const ms = deadline(due).getTime() - now.getTime();
  const said = (amount: string) => (ms > 0 ? tr("还有 {{amount}}", { amount }) : tr("逾期 {{amount}}", { amount }));
  const days = Math.abs(daysFrom(now, due.date));
  // On its date, a day may have 25 hours, the clocks going back.
  if (due.time && (Math.abs(ms) < 864e5 || days === 0)) {
    const minutes = Math.floor(Math.abs(ms) / 60_000);
    if (minutes < 1) return ms > 0 ? tr("还有不到 1 分钟") : tr("逾期不到 1 分钟");
    return said(minutes < 60 ? minutesText(minutes) : hoursText(Math.floor(minutes / 60)));
  }
  return days === 0 ? null : said(daysText(days));
}

/** `前置完成后 3 天内`, `前置完成当天 18:00`: a due date still to come after the prerequisites, as the
 * server's `text::due_after` writes it. */
export function dueAfterLabel(a: DueAfter): string {
  const days = a.days === 0 ? tr("前置完成当天") : tr("前置完成后 {{count}} 天内", { count: a.days });
  return a.time ? `${days} ${a.time}` : days;
}

/** `s` with its first letter in capitals, for a label standing alone: English writes today, tomorrow and the
 * like in lowercase within a sentence. */
export const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** `今天 18:00`, `明天`, `周五`, `11月20日 18:00`, `2027年3月15日`. */
export function formatDue(due: Due, now: Date): string {
  const time = due.time ? ` ${due.time}` : "";
  const days = daysFrom(now, due.date);
  if (days === 0) return tr("今天{{time}}", { time });
  if (days === -1) return tr("昨天{{time}}", { time });
  if (days === 1) return tr("明天{{time}}", { time });
  const d = day(due.date);
  const leftThisWeek = 7 - ((now.getDay() + 6) % 7);
  if (days > 1 && days < leftThisWeek) return `${weekdayName(d)}${time}`;
  return `${dateOf(d, now)}${time}`;
}

/** `还有 20 天`, `逾期 3 天`: a due date as lists write it with “倒数日” on (docs/ui.md#事项行), for a task
 * not ended; as `formatDue` writes it otherwise, and for yesterday, today and tomorrow. */
export function dueLabel(due: Due, now: Date, countdown: boolean): string {
  const days = daysFrom(now, due.date);
  if (!countdown || Math.abs(days) <= 1) return formatDue(due, now);
  return days > 0 ? tr("还有 {{amount}}", { amount: daysText(days) }) : tr("逾期 {{amount}}", { amount: daysText(-days) });
}

/** `20:00 开始`, `明天开始`, `周五 09:30 开始`, `11月14日开始`: when a task starts, written as due dates
 * are; today's has a time, or it would have started. */
export function startLabel(date: string, time: string | undefined, now: Date): string {
  if (time && date === isoDate(now)) return tr("{{when}} 开始", { when: time });
  return time ? tr("{{when}} 开始", { when: formatDue({ date, time }, now) }) : tr("{{when}}开始", { when: formatDue({ date }, now) });
}

/** `截止当天`, `截止前 2 天 09:00`: a start counted back from the due date, as a repeating task's is
 * each time. */
export function startBeforeLabel(days: number, time: string | undefined): string {
  const back = days === 0 ? tr("截止当天") : tr("截止前 {{count}} 天", { count: days });
  return time ? `${back} ${time}` : back;
}

/** How many days `d` is into its week, as the calendars lay weeks out from `start` (docs/ui/calendar.md). */
export const intoWeek = (d: Date, start: WeekStart) => (d.getDay() + (start === "sunday" ? 0 : 6)) % 7;

/** `五`, `Fri` for a Friday, as a calendar's week heads its days. */
export const weekdayOf = (d: Date) => WEEK[d.getDay()];

/** The weekdays' names, as `weekdayOf` writes them, in the order the calendars lay a week out. */
export function weekdays(start: WeekStart): string[] {
  return start === "sunday" ? WEEK : [...WEEK.slice(1), WEEK[0]];
}

/** The day of the month, 1 or before, its calendar starts on. */
const gridStart = (year: number, month: number, start: WeekStart) => 1 - intoWeek(new Date(year, month, 1), start);

/** The days a month's calendar shows: `weeks` weeks from the start of the week of its first day, six by
 * default, which every month fits in. */
export function monthGrid(year: number, month: number, start: WeekStart, weeks = 6): Date[] {
  const first = gridStart(year, month, start);
  return Array.from({ length: weeks * 7 }, (_, i) => new Date(year, month, first + i));
}

/** How many weeks a month's days reach into, from four to six. */
export const weeksOf = (year: number, month: number, start: WeekStart) =>
  Math.ceil((new Date(year, month + 1, 0).getDate() - gridStart(year, month, start) + 1) / 7);

/** `11月2日 星期一`, `Monday, Nov 2`. */
export const formatToday = (now: Date) => tr("{{date}} {{weekday}}", { date: monthDay(now), weekday: weekdayLong(now) });

/** `今天`, `昨天`, `11月1日 周六`, `Sat, Nov 1`, with the year when it is not this year. */
export function formatDay(ms: number, now: Date): string {
  const d = new Date(ms);
  const days = daysFrom(now, isoDate(d));
  if (days === 0 || days === -1) return formatDue({ date: isoDate(d) }, now);
  return tr("{{date}} {{weekday}}", { date: dateOf(d, now), weekday: weekdayName(d) });
}

/** `11月2日 10:29`, with the year when it is not this year. */
export function formatMoment(ms: number, now: Date): string {
  const d = new Date(ms);
  return `${dateOf(d, now)} ${isoTime(d)}`;
}

/** `今天 10:29`, `昨天 10:29`, `11月2日 10:29`: when a task ended. */
export function formatEnded(ms: number, now: Date): string {
  const d = new Date(ms);
  return daysFrom(now, isoDate(d)) >= -1 ? formatDue({ date: isoDate(d), time: isoTime(d) }, now) : formatMoment(ms, now);
}

/** `刚刚`, `3 分钟前`, `2 小时前`, `5 天前`. */
export function ago(ms: number, now: Date): string {
  const s = Math.max(0, now.getTime() - ms) / 1000;
  if (s < 60) return tr("刚刚");
  if (s < 3600) return tr("{{count}} 分钟前", { count: Math.floor(s / 60) });
  if (s < 86_400) return tr("{{count}} 小时前", { count: Math.floor(s / 3600) });
  return tr("{{count}} 天前", { count: Math.floor(s / 86_400) });
}

/** How long `t` took from being created to being done (docs/design.md#完成时间); none for one given up
 * or repeated. */
export function took(t: Task): string | null {
  return t.done_at === null || t.dropped || t.completions ? null : duration(t.done_at - t.created_at);
}

/** `45 分钟`, `3 小时 20 分钟`, `2 天 4 小时`, as `fixtures/duration.json` has them; none under a minute. */
export function duration(ms: number): string | null {
  const m = Math.floor(ms / 60_000);
  if (m < 1) return null;
  if (m < 60) return minutesText(m);
  if (m < 1440) return [hoursText(Math.floor(m / 60)), m % 60 ? minutesText(m % 60) : ""].filter(Boolean).join(" ");
  return [daysText(Math.floor(m / 1440)), Math.floor(m / 60) % 24 ? hoursText(Math.floor(m / 60) % 24) : ""].filter(Boolean).join(" ");
}

/** The reminders offered for a task due at a time, in minutes before it. */
export const REMINDERS = [0, 5, 15, 30, 60, 120, 1440, 2880, 10_080];

/** And on the due date or days before it, for a task due on a date alone; as menus list them, from the
 * due date back. */
export const DAY_REMINDERS: RemindOn[] = [
  { days: 0, time: "09:00" },
  { days: 1, time: "20:00" },
  { days: 1, time: "09:00" },
  { days: 2, time: "09:00" },
  { days: 7, time: "09:00" },
];

/** The furthest ahead a reminder by the day may be, as the server has it. */
export const MAX_REMIND_DAYS = 30;

export const minutesOf = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};

/** `reminders` of a task due at `time`, if any, as the server keeps them: those before the time only
 * with one, each once, the first to come first, one before the time ahead of one by the day at the
 * same moment. */
export function inOrder<R extends Remind>(reminders: R[], time: string | undefined): R[] {
  // Minutes from the start of the due date.
  const before = time === undefined ? [] : reminders.flatMap((r) => ("before" in r ? [[minutesOf(time) - r.before, r] as const] : []));
  const on = reminders.flatMap((r) => ("days" in r ? [[minutesOf(r.time) - r.days * 1440, r] as const] : []));
  const unique = new Map([...before, ...on].map(([at, r]) => [JSON.stringify(r), [at, r] as const]));
  return [...unique.values()].sort(([a], [b]) => a - b).map(([, r]) => r);
}

/** Reminders by the start as the server keeps them: each once, those by the day ahead of those so long
 * before, each the first to come first. Not all by when they come, as that moves with the start's time,
 * a field of its own: moving it would change them too, and undoing it what was set since. */
export function startInOrder(reminders: Remind[]): Remind[] {
  const key = (r: Remind) => ("before" in r ? [1, -r.before] : [0, minutesOf(r.time) - r.days * 1440]);
  const unique = new Map(reminders.map((r) => [JSON.stringify(r), r]));
  return [...unique.values()].sort((a, b) => key(a)[0] - key(b)[0] || key(a)[1] - key(b)[1]);
}

/** When reminder `r` of `due` comes. */
export function remindAt(due: Due, r: Remind): Date {
  if ("before" in r) return new Date(deadline(due).getTime() - r.before * 60_000);
  const d = day(due.date);
  const [h, m] = r.time.split(":").map(Number);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - r.days, h, m);
}

/** The furthest ahead a reminder may be, as the server has it: 30 days. */
export const MAX_REMIND = 30 * 1440;

/** How many reminders a due date may have, as the server has it. */
export const MAX_REMINDERS = 100;

export type RemindUnit = "minute" | "hour" | "day";

export const REMIND_UNITS: Record<RemindUnit, { minutes: number; name(n: number): string; amount(n: number): string }> = {
  minute: { minutes: 1, name: (count) => tr("分钟", { count }), amount: minutesText },
  hour: { minutes: 60, name: (count) => tr("小时", { count }), amount: hoursText },
  day: { minutes: 1440, name: (count) => tr("天", { count }), amount: daysText },
};

/** In whole numbers only: 90 minutes are not 1.5 hours. */
function remindIn(minutes: number): [number, RemindUnit] {
  return minutes % 1440 === 0 ? [minutes / 1440, "day"] : minutes % 60 === 0 ? [minutes / 60, "hour"] : [minutes, "minute"];
}

/** `截止时`, `提前 90 分钟`, `提前 3 小时`, `提前 2 天`; `当天 09:00`, `前一天 20:00`, `提前 3 天 09:00`. */
export function remindLabel(r: Remind): string {
  if ("days" in r) return r.days === 0 ? tr("当天 {{time}}", { time: r.time }) : r.days === 1 ? tr("前一天 {{time}}", { time: r.time }) : tr("提前 {{count}} 天 {{time}}", { count: r.days, time: r.time });
  if (r.before === 0) return tr("截止时");
  const [n, unit] = remindIn(r.before);
  return tr("提前 {{amount}}", { amount: REMIND_UNITS[unit].amount(n) });
}

/** A reminder by the start: `开始时`, `开始前 30 分钟`, `开始当天 09:00`, `开始前一天 20:00`. */
export function startRemindLabel(r: Remind): string {
  if ("days" in r) return r.days === 0 ? tr("开始当天 {{time}}", { time: r.time }) : r.days === 1 ? tr("开始前一天 {{time}}", { time: r.time }) : tr("开始前 {{count}} 天 {{time}}", { count: r.days, time: r.time });
  if (r.before === 0) return tr("开始时");
  const [n, unit] = remindIn(r.before);
  return tr("开始前 {{amount}}", { amount: REMIND_UNITS[unit].amount(n) });
}

/** When a reminder at a time of its own comes. */
export const remindAtTime = (r: RemindAt) => remindAt({ date: r.date }, { days: 0, time: r.time });

/** A reminder at a time of its own: `11月28日 15:00`, with the year when it is not `now`'s. */
export function remindAtLabel(r: RemindAt, now: Date): string {
  return `${dateOf(day(r.date), now)} ${r.time}`;
}

/** Reminders at times of their own, as the server keeps them: the first first, none twice. */
export function timesInOrder(list: RemindAt[]): RemindAt[] {
  const moment = (r: RemindAt) => `${r.date} ${r.time}`;
  const sorted = [...list].sort((a, b) => (moment(a) < moment(b) ? -1 : moment(a) > moment(b) ? 1 : 0));
  return sorted.filter((r, i) => i === 0 || moment(r) !== moment(sorted[i - 1]));
}

/** Reminders on a row, said as `labels` in the order they come: up to two, all of them, `前一天 20:00、开始时`;
 *  more, the first and how many, `提前 7 天 09:00 等 5 个`; `不提醒` for none. */
export function remindersLabel(labels: string[]): string {
  if (!labels.length) return tr("不提醒");
  return labels.length > 2 ? tr("{{first}} 等 {{count}} 个", { first: labels[0], count: labels.length }) : labels.join(tr("、"));
}

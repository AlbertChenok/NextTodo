// When to remind of tasks (docs/design/dates.md#提醒): each reminder of a task, at the time it says, by its
// due date, its start, or at a time of its own. The phone apps hand these to the device; the desktop app
// shows them while it runs.

import type { Due } from "../api/types/Due";
import type { Occurrence } from "../api/types/Occurrence";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import type { Board } from "./board";
import { day, formatDue, isoDate, remindAt, remindAtLabel, remindAtTime, remindLabel, startRemindLabel, upperFirst } from "./dates";
import { occurrence } from "./repeat";
import { tr } from "../i18n";

export interface Reminder {
  at: Date;
  /** The time reminded of, should the task repeat: done from one reminder, the others of that time
   * go too, and a time done already is not done again (docs/api.md#改动). */
  occurrence?: Occurrence;
  /** Whether it can be done from the notification: not when a repeating task is also reminded then at
   * a time of its own, which is of none of its times. Such a reminder has no `occurrence` either, so
   * that doing or skipping a time doesn't take it away (docs/design/dates.md#提醒). */
  completable: boolean;
  title: string;
  body: string;
  /** The first line of the task's description with words on it, when reminders show it. */
  note?: string;
  task: Task;
}

/** How much reminders say (docs/design/dates.md#提醒): only that something is due, what and when, or
 * also the first line of what the task's description says. */
export type Telling = "hidden" | "brief" | "described";

/** What a reminder says when its content is hidden. */
export const HIDDEN = tr("有事项提醒");

/** The longest the line of a description a reminder shows may be, in characters. */
const NOTE_MAX = 100;

/** `s`, a part of a line outside code, without the marks of links, bold, struck and emphasized text;
 * underscores within a word, `__init__`, are no marks. */
const unmarked = (s: string) =>
  s
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|~~)(?=\S)(.+?)(?<=\S)\1/g, "$2")
    .replace(/(?<![\p{L}\p{N}_])__(?=\S)(.+?)(?<=\S)__(?![\p{L}\p{N}_])/gu, "$1")
    .replace(/\*(\S(?:[^*]*\S)?)\*/g, "$1");

/** The first line of `description` with words on it, as a reminder shows it: without the Markdown marks
 * of the line, links and emphasis, code as it is written, at most `NOTE_MAX` characters. None when
 * there is none. */
export function noteOf(description: string): string | undefined {
  let fenced = false;
  for (const raw of description.split("\n")) {
    // A fence's own line, with the code's language, says nothing.
    if (/^\s*(```|~~~)/.test(raw)) {
      fenced = !fenced;
      continue;
    }
    // Code in the line kept aside as it is, and put back once the marks around it are gone.
    const code: string[] = [];
    const line = fenced
      ? raw.trim()
      : unmarked(
          raw
            .replace(/^\s*(?:>\s*)*(?:#{1,6}\s+|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?/, "")
            .replace(/(`+)(.+?)\1/g, (_, _ticks, c: string) => `\uE000${code.push(c) - 1}\uE001`),
        )
          .replace(/\uE000(\d+)\uE001/g, (_, i: string) => code[Number(i)])
          .trim();
    if (!/[\p{L}\p{N}]/u.test(line)) continue;
    const chars = [...line];
    return chars.length > NOTE_MAX ? `${chars.slice(0, NOTE_MAX).join("")}…` : line;
  }
  return undefined;
}

/** The reminders of an unfinished task of the user's (docs/design/sharing.md), one at each moment,
 * saying as much as `telling` says. */
function remindersOf(board: Board, t: Task, telling: Telling): Reminder[] {
  if (t.done_at !== null || !board.mine(t)) return [];
  const due = t.due;
  const start = startOf(t);
  const until = (d: Due, starts: boolean) => (at: Date) => {
    const when = formatDue(d, at);
    if (starts) return d.time ? tr("{{when}} 开始", { when }) : tr("{{when}}开始", { when });
    return d.time ? tr("{{when}} 截止", { when }) : tr("{{when}}截止", { when });
  };
  // What a moment says is what the first of its reminders, by the due date, the start or at a time of
  // its own, goes by; `own`, whether one is at a time of its own.
  const moments = new Map<number, { says: (at: Date) => string; own: boolean }>();
  const add = (at: Date, says: (at: Date) => string, own: boolean) => {
    const m = moments.get(at.getTime());
    if (m) m.own ||= own;
    else moments.set(at.getTime(), { says, own });
  };
  if (due) for (const r of due.reminders ?? []) add(remindAt(due, r), until(due, false), false);
  if (start) for (const r of t.start_reminders ?? []) add(remindAt(start, r), until(start, true), false);
  for (const r of t.remind_at ?? []) add(remindAtTime(r), due ? until(due, false) : () => "", true);
  const where = t.folder_id ? board.place(t.folder_id) : "";
  const times = due?.repeat && t.completions ? tr("已完成 {{count}} 次", { count: t.completions.count }) : "";
  const note = telling === "described" ? noteOf(t.description) : undefined;
  return [...moments].map(([ms, { says: when, own }]) => {
    const at = new Date(ms);
    const says =
      telling === "hidden" ? { title: HIDDEN, body: "" } : { title: t.title, body: [upperFirst(when(at)), where, times].filter(Boolean).join(" · "), ...(note && { note }) };
    const completable = !(own && due?.repeat);
    return { at, occurrence: completable ? occurrence(t) : undefined, completable, task: t, ...says };
  });
}

/** What a task's reminders go by, and those reminders: a task, or one being written. */
export type Timing = Pick<Task, "due" | "due_after" | "start" | "start_time" | "start_reminders" | "remind_at">;

/** When `t` starts, as a due date is: the date, and the time if it has one. */
const startOf = (t: Timing): Due | null => (t.start ? { date: t.start, ...(t.start_time && { time: t.start_time }) } : null);

/** What each of `t`'s reminders says, `now`, in the order they come; those by a due date still to come
 * after its prerequisites last (docs/ui/dialogs.md). */
export function reminderLabels(t: Timing, now: Date): string[] {
  const { due } = t;
  const start = startOf(t);
  const dated: [number, string][] = [
    ...(due ? (due.reminders ?? []).map((r): [number, string] => [remindAt(due, r).getTime(), remindLabel(r)]) : []),
    ...(start ? (t.start_reminders ?? []).map((r): [number, string] => [remindAt(start, r).getTime(), startRemindLabel(r)]) : []),
    ...(t.remind_at ?? []).map((r): [number, string] => [remindAtTime(r).getTime(), remindAtLabel(r, now)]),
  ];
  const undated = due ? [] : (t.due_after?.reminders ?? []).map(remindLabel);
  return [...dated.sort(([a], [b]) => a - b).map(([, label]) => label), ...undated];
}

/** Every reminder there is, those past too, earliest first. */
export function reminders(board: Board, telling: Telling): Reminder[] {
  return board.snapshot.tasks.flatMap((t) => remindersOf(board, t, telling)).sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** A daily digest (docs/design/dates.md#提醒): of a day, the tasks left to do by its end, each with its
 * time, as reminders have it, for the device to take out one done there. */
export interface DailyDigest {
  at: Date;
  tasks: { task: TaskId; occurrence?: Occurrence; title: string }[];
}

/** How many days from today the digests are reckoned for: the app may not run in between. */
const DIGEST_DAYS = 7;

/** The digests at `time` of each day from yesterday, whose an alarm held back may not have shown yet,
 * to `DIGEST_DAYS` from today: of the user's open tasks due by that day, earliest first; none on a
 * day with none. */
export function digests(board: Board, time: string): DailyDigest[] {
  const open = board
    .byDue(board.snapshot.tasks.filter((t) => t.done_at === null && board.mine(t)))
    .flatMap((t) => (t.due ? [{ task: t.id, occurrence: occurrence(t), title: t.title, date: t.due.date }] : []));
  const today = day(board.now.today);
  const [h, m] = time.split(":").map(Number);
  return Array.from({ length: DIGEST_DAYS + 1 }, (_, i) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + i - 1, h, m)).flatMap((at) => {
    const left = open.filter((t) => t.date <= isoDate(at));
    return left.length ? [{ at, tasks: left.map(({ task, occurrence, title }) => ({ task, occurrence, title })) }] : [];
  });
}

/** What a digest of the tasks titled `titles` says: how many, and unless `hide`, which. The phone apps say it
 * alike of what is left once some are done there. */
export const digestText = (titles: string[], hide: boolean) => ({ title: tr("今天还有 {{count}} 项未完成", { count: titles.length }), body: hide ? "" : titles.join(tr("、")) });

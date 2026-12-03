// What the calendar shows (docs/design.md#日历): what the user is to do each day, and in shared folders
// others too (docs/design/sharing.md), the times repeating tasks will be due later included, and what
// was done each day. What is due is also in the core
// library, `crates/core/src/calendar.rs`, for the agenda; both are checked against
// `fixtures/board.json`.

import type { Op } from "../api/types/Op";
import type { Completion } from "../api/types/Completion";
import type { Task } from "../api/types/Task";
import { type Board, cmp } from "./board";
import { day, isoDate } from "./dates";
import { daysBefore, movedOn, nextDue } from "./repeat";

/** A task due on a day: when it is due now, or, `later`, a time a repeating one will be due after that. */
export interface DueOn {
  task: Task;
  later: boolean;
}

/** Something done on a day: a task, or a time a repeating one was done, as its `record` says. */
export interface DoneOn {
  task: Task;
  record?: Completion;
}

function add<T>(days: Map<string, T[]>, day: string, item: T) {
  const list = days.get(day);
  if (list) list.push(item);
  else days.set(day, [item]);
}

/** The tasks on the user's calendar due from `from` to `to` (`YYYY-MM-DD`, both in), by day: those with a time first
 * by the time, then in folder order and manual order. A repeating one is due again each time on from
 * its due date, as if done on the day, up to the day it repeats until. */
export function dueBetween(board: Board, from: string, to: string): Map<string, DueOn[]> {
  const days = new Map<string, DueOn[]>();
  for (const task of board.sort(board.snapshot.tasks.filter((t) => t.done_at === null && board.onCalendar(t)))) {
    if (!task.due) continue;
    const { date } = task.due;
    if (date >= from && date <= to) add(days, date, { task, later: false });
    // As it goes on when done each time.
    for (let at = task.due; at.repeat; ) {
      const next = nextDue(at.repeat, at.date, at.date);
      if (!next || next > to) break;
      if (next >= from) add(days, next, { task, later: true });
      at = movedOn(at, next);
    }
  }
  // Stable: in folder order and manual order at the same time.
  const time = (d: DueOn) => d.task.due!.time ?? "24:00";
  for (const list of days.values()) list.sort((a, b) => cmp(time(a), time(b)));
  return days;
}

/** The tasks on the user's calendar given up, by the day they were due, in folder order and manual order: listed
 * with what is due then (docs/design.md#放弃). */
export function droppedByDay(board: Board): Map<string, Task[]> {
  const days = new Map<string, Task[]>();
  for (const task of board.sort(board.snapshot.tasks.filter((t) => t.dropped && board.onCalendar(t)))) if (task.due) add(days, task.due.date, task);
  return days;
}

/** What was due from `from` to `to` (both in) and has ended, by the day it was due, as the month with
 * titles shows it: the tasks on the user's calendar done or given up, and the times repeating ones were done, but for the
 * one that ended a task, which is there as the task. Those with a time first by the time, then the tasks
 * in folder order and manual order, then the times. */
export function endedBetween(board: Board, from: string, to: string): Map<string, DoneOn[]> {
  const days = new Map<string, DoneOn[]>();
  const within = (d: string) => d >= from && d <= to;
  const ending = new Set<Completion>();
  for (const task of board.sort(board.snapshot.tasks.filter((t) => t.done_at !== null && t.due && within(t.due.date) && board.onCalendar(t)))) {
    add(days, task.due!.date, { task });
    const record = endingRecord(board, task);
    if (record) ending.add(record);
  }
  for (const record of board.snapshot.completions) {
    const task = board.task(record.task_id);
    if (task && board.onCalendar(task) && within(record.due) && !ending.has(record)) add(days, record.due, { task, record });
  }
  const time = (d: DoneOn) => d.task.due?.time ?? "24:00";
  for (const list of days.values()) list.sort((a, b) => cmp(time(a), time(b)));
  return days;
}

/** The open tasks on the user's calendar due before `day`, in the order of `Board.byDue`. */
export const overdue = (board: Board, day: string) =>
  board.byDue(board.snapshot.tasks.filter((t) => t.done_at === null && t.due !== null && t.due.date < day && board.onCalendar(t)));

/** What is due over `days` days from `from`, which may be before the board's today, by day in order;
 * and before them, what is `overdue`: the days before today have what is overdue from then on. */
export function agenda(board: Board, from: string, days: number) {
  const d = day(from);
  const due = dueBetween(board, from, isoDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() + days - 1)));
  return { overdue: overdue(board, from < board.now.today ? from : board.now.today), days: [...due].sort(([a], [b]) => cmp(a, b)) };
}

/** The record of the time that ended `task`, done for good the last time it repeated: its due date
 * stays that time's, and that time done more than once, the record is the latest. None for a task
 * given up, which was not done; the times it was done before were. */
const endingRecord = (board: Board, task: Task): Completion | undefined =>
  task.done_at === null || task.dropped
    ? undefined
    : board.completions(task.id).reduce<Completion | undefined>((l, r) => (r.due === task.due?.date && (!l || r.again > l.again) ? r : l), undefined);

/** The ending record, while the task's end is still that time's: reopened and done again later, it
 * ended another day, apart from the record. */
function endedBy(board: Board, task: Task): Completion | undefined {
  const record = endingRecord(board, task);
  return record && task.done_at !== null && record.done === isoDate(new Date(task.done_at)) ? record : undefined;
}

export function completionTimeOps(board: Board, task: Task, done_at: number): Op[] {
  const record = endedBy(board, task);
  return [
    { op: "task.update", id: task.id, done_at },
    ...(record ? [editCompletion(record, isoDate(new Date(done_at)))] : []),
  ];
}

export function completionDateOps(board: Board, task: Task, record: Completion, done: string): Op[] {
  const ops = [editCompletion(record, done)];
  const ended = endedBy(board, task);
  if (ended?.due !== record.due || ended.again !== record.again || task.done_at === null) return ops;
  const at = new Date(task.done_at);
  at.setDate(at.getDate() + daysBefore(isoDate(at), done));
  ops.push({ op: "task.update", id: task.id, done_at: at.getTime() });
  return ops;
}

function editCompletion({ task_id, due, again }: Completion, done: string): Op {
  return { op: "completion.update", task_id, due, again, done };
}

/** What was done, by day: the tasks on the user's calendar done, on the day they were here, and the times repeating tasks
 * were done, those given up since too. A task done for good the last time it repeated is there once,
 * as the task, on the day of its `endingRecord`: `done_at` is when the server took it, which may be a
 * day later for one done offline. */
export function doneByDay(board: Board): Map<string, DoneOn[]> {
  const days = new Map<string, DoneOn[]>();
  const last = new Set<Completion>();
  for (const task of board.snapshot.tasks) {
    if (task.done_at === null || task.dropped || !board.onCalendar(task)) continue;
    const record = endingRecord(board, task);
    if (record) last.add(record);
    add(days, record?.done ?? isoDate(new Date(task.done_at)), { task });
  }
  for (const record of board.snapshot.completions) {
    const task = board.task(record.task_id);
    if (task && board.onCalendar(task) && !last.has(record)) add(days, record.done, { task, record });
  }
  return days;
}

/** How deep a day is tinted for `n` things done: 0 for none, then 1, 2–3, 4–6, 7 and more. */
export const heat = (n: number) => (n === 0 ? 0 : n === 1 ? 1 : n <= 3 ? 2 : n <= 6 ? 3 : 4);

/** `按时`, `晚 3 天`, `提前 2 天`: when a repeating task was done, against when it was due. */
export function lateness(c: Completion): string {
  const day = (s: string) => Date.parse(`${s}T00:00:00Z`) / 86_400_000;
  const late = day(c.done) - day(c.due);
  return late === 0 ? "按时" : late > 0 ? `晚 ${late} 天` : `提前 ${-late} 天`;
}

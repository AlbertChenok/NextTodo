// What the calendar's time grid shows (docs/ui/calendar.md): a week of the user's tasks by the hour they
// are due, in half-hour cells, from the one they start in for those starting at a time that day; those due
// on a date alone in a row of their own.

import type { Completion } from "../api/types/Completion";
import type { Task } from "../api/types/Task";
import { type Board, cmp } from "./board";
import { type Shows, dueBetween, endedBetween } from "./calendar";
import { dueKind } from "./dates";
import { nextStart } from "./repeat";

/** How a block looks, by what it is: also how much it matters, the first most. */
const LOOKS = ["overdue", "ready", "waiting", "later", "done", "dropped"] as const;
export type Look = (typeof LOOKS)[number];

/** A task due on a day: as it is now, a time a repeating one will be due (`later`), or one it was done
 * (`record`). */
export interface Block {
  task: Task;
  look: Look;
  /** `HH:MM`, or none for one due on the day alone. */
  time: string | null;
  /** `HH:MM` it starts at, for one starting at a time earlier on the day it is due: drawn from then. */
  start?: string;
  later?: boolean;
  record?: Completion;
  /** Not the user's to do, in a shared folder (docs/ui/sharing.md). */
  theirs?: boolean;
}

/** The half hour of the day a time is in, from 0 at midnight to 47. */
export const slotOf = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  return h * 2 + (m >= 30 ? 1 : 0);
};

/** When a task due on `day` is drawn from, starting at a time earlier that day: as it is now, or another
 * time it repeats (`again`), its start moved there as its due date is. */
function startOf(t: Task, day: string, again: boolean) {
  if (!t.start || !t.start_time || !t.due?.time) return {};
  const start = again ? nextStart(t.due, t.start, t.start_time, day) : t.start;
  return start === day && t.start_time < t.due.time ? { start: t.start_time } : {};
}

/** `HH:MM` where half hour `slot` begins. */
export const slotTime = (slot: number) => `${String(Math.floor(slot / 2)).padStart(2, "0")}:${slot % 2 ? "30" : "00"}`;

/** The blocks of each of `days` (`YYYY-MM-DD`, in order), by the time they are due and then as the
 * lists have them: the user's tasks due that day, open, done or given up; the times repeating ones will
 * be due; and those they were done, on the day that time was due, at the task's time. A task done
 * for good the last time it repeated is there once, as the task, as in `doneByDay`. */
export function weekBlocks(board: Board, days: string[], now: Date, shows: Shows = (t) => board.onCalendar(t)): Map<string, Block[]> {
  const week = new Map(days.map((d) => [d, [] as Block[]]));
  const [from, to] = [days[0], days[days.length - 1]];
  for (const [day, list] of dueBetween(board, from, to, shows)) {
    for (const { task, later } of list) {
      const status = board.status(task);
      const look: Look = later ? "later" : dueKind(task.due!, now) === "overdue" ? "overdue" : status === "ready" ? "ready" : "waiting";
      week.get(day)!.push({ task, look, time: task.due!.time ?? null, ...startOf(task, day, later), ...(later && { later }), ...(!board.mine(task) && { theirs: true }) });
    }
  }
  for (const [day, list] of endedBetween(board, from, to, shows)) {
    for (const { task, record } of list) {
      week.get(day)!.push({ task, look: task.dropped && !record ? "dropped" : "done", time: task.due?.time ?? null, ...startOf(task, day, !!record), ...(record && { record }), ...(!board.mine(task) && { theirs: true }) });
    }
  }
  for (const list of week.values()) list.sort((a, b) => cmp(a.time ?? "", b.time ?? ""));
  return week;
}

/** `blocks` in one place, as many as `room` takes: when there are more, the last of those shown and the
 * rest go together in `merged`, which looks as the one of them that matters most. With room for one,
 * all of them go together. */
export function fit(blocks: Block[], room: number): { shown: Block[]; merged: Block[] } {
  if (blocks.length <= room) return { shown: blocks, merged: [] };
  const n = room <= 1 ? 0 : room - 1;
  return { shown: blocks.slice(0, n), merged: blocks.slice(n) };
}

export type Timed = Block & { time: string };
export const timed = (b: Block): b is Timed => b.time !== null;

/** The half hours `[from, to)` a block covers: from the one it starts in to its due time, rounded up, at
 * least one; or the one it is due in. */
export function spanOf(b: Timed): [from: number, to: number] {
  const due = slotOf(b.time);
  if (!b.start) return [due, due + 1];
  const from = slotOf(b.start);
  const [h, m] = b.time.split(":").map(Number);
  return [from, Math.max(from + 1, Math.ceil((h * 60 + m) / 30))];
}

/** Where a block goes on its day: half hours `[from, to)`, `i`th of `k` side by side. */
export type Placed = { from: number; to: number; i: number; k: number } & ({ block: Timed } | { merged: Timed[] });

/** A day's `blocks` laid out: those overlapping side by side, each in the first column free when it
 * starts, the longer first of those starting together, splitting the day's width; with more columns than `room` takes, those past the last but one go
 * together in it, from the first of them to start to the last to end, looking as the one that matters
 * most. With room for one, all overlapping go together. */
export function layOut(blocks: Timed[], room: number): Placed[] {
  const placed: Placed[] = [];
  let group: { block: Timed; from: number; to: number; column: number }[] = [];
  let ends: number[] = [];
  const close = () => {
    const k = ends.length;
    if (k <= room) {
      for (const { block, from, to, column } of group) placed.push({ block, from, to, i: column, k });
    } else {
      const shown = group.filter((g) => g.column < room - 1);
      const merged = group.filter((g) => g.column >= room - 1);
      for (const { block, from, to, column } of shown) placed.push({ block, from, to, i: column, k: room });
      placed.push({ merged: merged.map((g) => g.block), from: Math.min(...merged.map((g) => g.from)), to: Math.max(...merged.map((g) => g.to)), i: room - 1, k: room });
    }
    group = [];
    ends = [];
  };
  const spans = blocks.map((block) => ({ block, span: spanOf(block) })).sort((a, b) => a.span[0] - b.span[0] || b.span[1] - a.span[1]);
  for (const { block, span: [from, to] } of spans) {
    if (group.length && from >= Math.max(...ends)) close();
    let column = ends.findIndex((end) => end <= from);
    if (column < 0) column = ends.push(to) - 1;
    else ends[column] = to;
    group.push({ block, from, to, column });
  }
  if (group.length) close();
  return placed;
}

/** What matters most of `blocks`. */
export const firstLook = (blocks: Block[]): Look => LOOKS[Math.min(...blocks.map((b) => LOOKS.indexOf(b.look)))];

/** Where the grid opens, in minutes from midnight: this week, an hour and a half before now; another,
 * an hour before the first thing at a time that week, where it is drawn from; with none, 8:00. */
export function opensAt(week: Map<string, Block[]>, now: Date, today: string): number {
  if (week.has(today)) return Math.max(0, now.getHours() * 60 + now.getMinutes() - 90);
  const times = [...week.values()].flat().flatMap((b) => (b.time ? [b.start ?? b.time] : []));
  if (!times.length) return 8 * 60;
  const [h, m] = times.reduce((a, b) => (b < a ? b : a)).split(":").map(Number);
  return Math.max(0, h * 60 + m - 60);
}

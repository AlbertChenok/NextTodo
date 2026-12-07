// Dragging a task in the calendar to another day, or another half hour of the time grid
// (docs/ui/drag.md): lifted as the lists' rows are (drag.ts), a copy following the pointer over the day
// it would go to, lit, or a frame where it would go; held at the side, the page turns.

import { type RefObject, useEffect, useRef } from "react";
import type { Task } from "../api/types/Task";
import { minutesOf } from "../domain/dates";
import { edgeStep, hearDrags, scrollerOf } from "./drag";

/** How near the calendar's side, and how long there, turns the page. */
const EDGE = 32;
const TURN_MS = 700;

/** Half hours in a day of the time grid. */
const SLOTS = 48;
const DAY = 24 * 60;

const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

export interface CalendarDrag {
  /** The task an element's `data-task` names, if it may be dragged. */
  can(id: string): Task | undefined;
  /** Turns the page `by` one. */
  turn(by: number): void;
  /** Let go on `date`: at `time`, with none for `null`, as it was for none given. */
  drop(t: Task, date: string, time?: string | null): void;
}

/** Drags in `page` what has a `data-task` to what has a `data-day`: a day of the time grid (`.tg-col`)
 * by the half hour, its row for the day alone (`data-allday`), or a day elsewhere. */
export function useCalendarDrag(page: RefObject<HTMLElement | null>, drag: CalendarDrag) {
  const latest = useRef(drag);
  useEffect(() => {
    latest.current = drag;
  });
  useEffect(() => {
    const el = page.current!;
    const scroller = scrollerOf(el);
    let l: {
      task: Task;
      row: HTMLElement;
      ghost: HTMLElement;
      /** Where the pointer took the row, from its top left corner. */
      grab: { x: number; y: number };
      /** The half hours it covers on the time grid, the last one it may begin at, and the time it is due
       * put to begin at one: a block keeps its minutes, within the day. */
      slots: number;
      last: number;
      at: (slot: number) => number;
      x: number;
      y: number;
      on: HTMLElement | null;
      slot?: number;
      frame: HTMLElement | null;
      side: number;
      turning?: ReturnType<typeof setTimeout>;
      following: number;
    } | null = null;

    // What it is over, lit or framed; the page turning while it is held at a side.
    const aim = () => {
      const s = l!;
      s.ghost.style.transform = `translate(${s.x - s.grab.x}px, ${s.y - s.grab.y}px)`;
      const on =
        document
          .elementsFromPoint(s.x, s.y)
          .find((e) => el.contains(e))
          ?.closest<HTMLElement>("[data-day]") ?? null;
      const column = on?.classList.contains("tg-col") ? on : null;
      if (on !== s.on) {
        if (s.on) delete s.on.dataset.drop;
        if (on && !column) on.dataset.drop = "";
        s.on = on;
      }
      if (column) {
        const box = column.getBoundingClientRect();
        const top = s.y - s.grab.y - box.top;
        s.slot = Math.min(Math.max(Math.round((top / box.height) * SLOTS), 0), s.last);
        s.frame ??= Object.assign(document.createElement("div"), { className: "tg-new tg-drop" });
        if (s.frame.parentElement !== column) column.append(s.frame);
        Object.assign(s.frame.style, { top: `calc(${s.slot} * var(--hour) / 2 + 1px)`, height: `calc(${s.slots} * var(--hour) / 2 - 2px)`, left: "2px", right: "2px" });
      } else {
        s.slot = undefined;
        s.frame?.remove();
      }
      // The page, which stays as what it holds slides in.
      const box = el.getBoundingClientRect();
      const side = s.x < box.left + EDGE ? -1 : s.x > box.right - EDGE ? 1 : 0;
      if (side === s.side) return;
      s.side = side;
      clearTimeout(s.turning);
      if (side) s.turning = setTimeout(turn, TURN_MS);
    };
    // Still held at the side once turned, it turns again.
    const turn = () => {
      const s = l!;
      latest.current.turn(s.side);
      // Ended as the page turned, its row gone.
      if (l !== s) return;
      s.side = 0;
      aim();
    };
    // Each frame, what it is over: as it moves, as what scrolls keeps scrolling near its top or bottom
    // (the time grid's hours), and as a page turned slides in.
    const follow = () => {
      const s = l!;
      scroller.scrollTop += edgeStep(scroller, s.x, s.y);
      aim();
      s.following = requestAnimationFrame(follow);
    };

    const { stop } = hearDrags(el, "[data-task]", {
      can: (row) => !!latest.current.can(row.dataset.task!),
      lift(row, x, y) {
        const task = latest.current.can(row.dataset.task!)!;
        const box = row.getBoundingClientRect();
        const ghost = row.cloneNode(true) as HTMLElement;
        ghost.classList.add("cal-ghost");
        // Moved by its transform, from the corner.
        Object.assign(ghost.style, { position: "fixed", left: "0", top: "0", width: `${box.width}px`, height: `${box.height}px` });
        // Outside what may move or be cut off: on top of everything.
        document.body.append(ghost);
        row.dataset.lifted = "";
        const column = row.closest<HTMLElement>(".tg-col");
        const due = task.due?.time;
        let placed = { slots: 1, last: SLOTS - 1, at: (slot: number) => slot * 30 };
        if (column && due) {
          const grid = column.getBoundingClientRect();
          const half = grid.height / SLOTS;
          const slots = Math.max(1, Math.round(box.height / half));
          const from = Math.round((box.top - grid.top) / half);
          const at = (slot: number) => minutesOf(due) + (slot - from) * 30;
          placed = { slots, last: Math.min(SLOTS - slots, from + Math.floor((DAY - 1 - minutesOf(due)) / 30)), at };
        }
        l = { task, row, ghost, grab: { x: x - box.left, y: y - box.top }, ...placed, x, y, on: null, frame: null, side: 0, following: 0 };
        aim();
        l.following = requestAnimationFrame(follow);
      },
      move(x, y) {
        Object.assign(l!, { x, y });
      },
      end(drop) {
        const s = l!;
        // Where it is let go, should no frame have come since.
        if (drop) aim();
        l = null;
        cancelAnimationFrame(s.following);
        clearTimeout(s.turning);
        s.ghost.remove();
        s.frame?.remove();
        delete s.row.dataset.lifted;
        if (s.on) delete s.on.dataset.drop;
        // Done, given up or moved meanwhile, elsewhere: the time lifted is gone.
        const now = latest.current.can(s.task.id);
        const was = s.task;
        if (!drop || !s.on || !now || now.due?.date !== was.due?.date || now.due?.time !== was.due?.time || now.completions?.count !== was.completions?.count) return;
        const day = s.on.dataset.day!;
        if (s.slot === undefined) return latest.current.drop(now, day, "allday" in s.on.dataset ? null : undefined);
        latest.current.drop(now, day, hhmm(s.at(s.slot)));
      },
    });
    return stop;
  }, [page]);
}

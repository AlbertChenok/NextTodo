// Dragging rows to put them elsewhere (docs/ui/drag.md): up or down a list, into a folder, about the
// folder tree. A finger long-presses a row first, so as not to take a scroll or a swipe for a drag; a
// mouse just drags it.

import { type RefObject, useEffect, useRef } from "react";
import type { FolderId } from "../api/types/FolderId";

const HOLD_MS = 450;
/** A finger moving further than this before the hold is over scrolls or swipes; a mouse moving this
 * far drags. */
const SLOP = 8;
const EDGE = 56;
const SCROLL_STEP = 8;
/** How long a folder folded away is held over before it unfolds. */
const UNFOLD_MS = 700;

/** What a row standing for a place takes in: its `data-into`, a folder's id, or none for the root; or a
 * group of tags, `tag:` and its name. */
const intoOf = (row: HTMLElement): string | null => row.dataset.into || null;

/** The row standing for a folder under the pointer, other than the one `lifted`. */
function intoUnder(x: number, y: number, lifted: HTMLElement): HTMLElement | null {
  return (
    document
      .elementsFromPoint(x, y)
      .find((e) => !lifted.contains(e))
      ?.closest<HTMLElement>("[data-into]") ?? null
  );
}

/** What scrolls the page `el` is on: the main column's, the phone's or the desktop panel's. */
export const scrollerOf = (el: HTMLElement) => el.closest<HTMLElement>(".scroll, .main-scroll, .panel-scroll")!;

/** How far to scroll `scroller` with the pointer held near its top or bottom, over it. */
export function edgeStep(scroller: HTMLElement, x: number, y: number): number {
  const box = scroller.getBoundingClientRect();
  if (x < box.left || x > box.right) return 0;
  return y < box.top + EDGE ? -SCROLL_STEP : y > box.bottom - EDGE ? SCROLL_STEP : 0;
}

/** Unfolds the row of the folder tree folded away (`data-closed`) that a drag, about the tree or from
 * elsewhere, rests on for a moment: the row sends its tree an `unfold` event. */
function springs() {
  let at: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const over = (row: HTMLElement | null) => {
    if (row === at) return;
    at = row;
    clearTimeout(timer);
    if (row && "closed" in row.dataset) timer = setTimeout(() => row.dispatchEvent(new Event("unfold", { bubbles: true })), UNFOLD_MS);
  };
  return { over, stop: () => over(null) };
}

/** Lights up the row a drag would go into, `now`, rather than `was`. */
function light(was: HTMLElement | null, now: HTMLElement | null) {
  if (was === now) return;
  if (was) delete was.dataset.drop;
  if (now) now.dataset.drop = "";
}

export interface Gesture {
  /** Whether a press on `row` may lift it. */
  can(row: HTMLElement): boolean;
  lift(row: HTMLElement, x: number, y: number): void;
  move(x: number, y: number): void;
  /** Let go (`drop`), or cut short. */
  end(drop: boolean): void;
}

/** Hears a press on one of `rows` in `el` becoming a drag, and the drag's moves and end, wherever they
 * happen: once up, the moves are the drag's alone, not also a swipe's under it. Returns how to cut the
 * drag short, and to stop hearing, cutting it short too. */
export function hearDrags(el: HTMLElement, rows: string, g: Gesture): { cancel(): void; stop(): void } {
  // The pointer whose press became a drag: letting it go is not also a tap.
  let spent: number | null = null;
  // A mouse's press has no timer: it drags as soon as it moves.
  let press: { id: number; x: number; y: number; row: HTMLElement; touched: EventTarget; timer?: ReturnType<typeof setTimeout> } | null = null;
  /** The pointer whose press lifted a row, and what it touched. */
  let lifted: { id: number; touched: EventTarget } | null = null;
  // Once a row is up, the finger moves it instead of scrolling the page: heard on `el`, so that the
  // browser waits for that from the touch's start, and on what it touched, which still has its touches
  // should the row go meanwhile, as a calendar's page turns.
  const still = (e: Event) => e.preventDefault();
  const touchMove = (e: TouchEvent) => {
    if (lifted !== null) e.preventDefault();
  };
  const lift = () => {
    const { id, x, y, row, touched } = press!;
    press = null;
    // Gone or changed while held.
    if (!el.contains(row) || !g.can(row)) return;
    row.setPointerCapture(id);
    lifted = { id, touched };
    touched.addEventListener("touchmove", still, { passive: false });
    navigator.vibrate?.(10);
    g.lift(row, x, y);
  };
  const cancelPress = () => {
    if (press) clearTimeout(press.timer);
    press = null;
  };
  const end = (drop: boolean) => {
    cancelPress();
    if (lifted === null) return;
    spent = lifted.id;
    lifted.touched.removeEventListener("touchmove", still);
    lifted = null;
    g.end(drop);
  };
  const down = (e: PointerEvent) => {
    const row = (e.target as Element).closest<HTMLElement>(rows);
    // With Control held, a Mac takes the click for a right click: it opens the row's menu.
    if (!e.isPrimary || e.button !== 0 || e.ctrlKey || !row || !el.contains(row) || lifted !== null || !g.can(row)) return;
    spent = null;
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, row, touched: e.target!, timer: e.pointerType === "mouse" ? undefined : setTimeout(lift, HOLD_MS) };
  };
  const move = (e: PointerEvent) => {
    if (press?.id === e.pointerId && Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLOP) {
      if (press.timer === undefined) lift();
      else cancelPress();
    }
    if (lifted?.id !== e.pointerId) return;
    e.stopPropagation();
    g.move(e.clientX, e.clientY);
  };
  const up = (e: PointerEvent) => {
    if (press?.id === e.pointerId || lifted?.id === e.pointerId) end(e.type === "pointerup");
    // The click comes right after.
    if (spent === e.pointerId) setTimeout(() => (spent = null), 50);
  };
  const blur = () => end(false);
  const key = (e: KeyboardEvent) => {
    if (lifted === null || e.key !== "Escape") return;
    e.preventDefault();
    end(false);
  };
  const menu = (e: Event) => {
    if (press || lifted !== null) e.preventDefault();
  };
  const click = (e: Event) => {
    if (spent !== null) e.stopPropagation();
  };
  el.addEventListener("pointerdown", down);
  // Moves and the release are heard wherever they happen, also outside `el`, and first: a row's swipe
  // (rows.tsx) keeps its moves from what holds it.
  addEventListener("pointermove", move, true);
  addEventListener("pointerup", up, true);
  addEventListener("pointercancel", up, true);
  addEventListener("blur", blur);
  // Before what Esc closes otherwise, such as the details (views/Desktop.tsx), whenever that listens from.
  addEventListener("keydown", key, true);
  el.addEventListener("touchmove", touchMove, { passive: false });
  el.addEventListener("contextmenu", menu);
  el.addEventListener("click", click, true);
  return {
    cancel: () => end(false),
    stop() {
      end(false);
      el.removeEventListener("pointerdown", down);
      removeEventListener("pointermove", move, true);
      removeEventListener("pointerup", up, true);
      removeEventListener("pointercancel", up, true);
      removeEventListener("blur", blur);
      removeEventListener("keydown", key, true);
      el.removeEventListener("touchmove", touchMove);
      el.removeEventListener("contextmenu", menu);
      el.removeEventListener("click", click, true);
    },
  };
}

export interface Drag {
  /** Where the row at `from` may go, first to last. */
  places(from: number): Place[];
  /** The row at `from` was let go at place `to` in the list without it, which may be further up or
   * down than it may go. */
  drop(from: number, to: number): void;
  /** Whether the row at `from` may go into `into`, what a row standing for a place takes in (`data-into`):
   * one elsewhere under the pointer, or one of these rows, by its middle half. */
  canInto(from: number, into: string | null): boolean;
  /** The row at `from` was let go into `into`. */
  into(from: number, into: string | null): void;
  /** Rows stay put, as while tasks are being chosen. */
  off?: boolean;
}

/** A place a row may go, `at` that in the list without it, and the order the rows take then. */
export interface Place {
  at: number;
  /** Where each row is now, top to bottom. */
  rows(): number[];
}

/** Of `places`, first to last, the one closest to `target`. */
export function nearest<P extends Place>(places: P[], target: number): P {
  return places.reduce((best, p) => (Math.abs(p.at - target) < Math.abs(best.at - target) ? p : best));
}

/** The order of `count` rows with the one at `from` put at place `to`. */
export function moved(count: number, from: number, to: number): number[] {
  const rows = [...Array(count).keys()].filter((i) => i !== from);
  rows.splice(to, 0, from);
  return rows;
}

/** Drags the children of `list` that match `rows`, all as tall as each other. A drag stops without
 * a drop when rows come, go or move meanwhile. */
export function useRowDrag(list: RefObject<HTMLDivElement | null>, rows: string, drag: Drag) {
  const latest = useRef(drag);
  useEffect(() => {
    latest.current = drag;
  });
  useEffect(() => {
    const el = list.current!;
    const scroller = scrollerOf(el);
    const spring = springs();
    let l: {
      row: HTMLElement;
      rows: HTMLElement[];
      height: number;
      from: number;
      startY: number;
      startScroll: number;
      x: number;
      y: number;
      places: Place[];
      /** Where the rows are shown making way for it. */
      shown?: Place;
      /** The rows take others in, as folders do: then the top or bottom quarter of one puts the row
       * before or after it. */
      nests: boolean;
      target: number;
      into: HTMLElement | null;
      /** What follows the pointer in place of the row, which its group would cut off past its edges. */
      ghost: HTMLElement;
      frame: number;
    } | null = null;

    // The other rows make way where the row may go, or stay put while it is over a folder; its copy
    // follows the pointer anyway.
    const layout = () => {
      const s = l!;
      const dy = s.y - s.startY + scroller.scrollTop - s.startScroll;
      // Which row the lifted row's middle is over, as the rows were, and how far down that row.
      const at = s.from + 0.5 + dy / s.height;
      const i = Math.floor(at);
      const part = at - i;
      const under = intoUnder(s.x, s.y, s.row);
      const elsewhere = under && !el.contains(under) ? under : null;
      const box = el.getBoundingClientRect();
      const here = s.nests && i !== s.from && part > 0.25 && part < 0.75 && s.x >= box.left && s.x <= box.right ? s.rows[i] : undefined;
      // A folder, whether or not the row may go into it: let go on one it may not, it goes back.
      const over = elsewhere ?? (here && "into" in here.dataset ? here : null);
      const taken = over && latest.current.canInto(s.from, intoOf(over)) ? over : null;
      spring.over(elsewhere);
      light(s.into, taken);
      s.into = taken;
      s.ghost.classList.toggle("into", !!taken);
      s.ghost.style.transform = `translateY(${s.y - s.startY}px)`;
      // Before row `i` by its top half, after it by its bottom half; as places in the list without the
      // row lifted, those below it are one further up.
      const beside = i === s.from || !s.nests ? i : i - Number(i > s.from) + Number(part >= 0.5);
      s.target = over ? s.from : Math.min(Math.max(beside, 0), s.rows.length - 1);
      const place = nearest(s.places, s.target);
      if (place === s.shown) return;
      s.shown = place;
      place.rows().forEach((r, k) => {
        s.rows[r].style.transform = k === r ? "" : `translateY(${(k - r) * s.height}px)`;
      });
    };
    // Near the top or bottom of the scrolling area, keep scrolling while the row is held there.
    const scroll = () => {
      const step = edgeStep(scroller, l!.x, l!.y);
      if (step) {
        scroller.scrollTop += step;
        layout();
      }
      l!.frame = requestAnimationFrame(scroll);
    };
    const drags = hearDrags(el, rows, {
      can: (row) => row.parentElement === el && !latest.current.off,
      lift(row, x, y) {
        const all = [...el.querySelectorAll<HTMLElement>(`:scope > ${rows}`)];
        const from = all.indexOf(row);
        const places = latest.current.places(from);
        const nests = all.some((r) => "into" in r.dataset);
        // The row in a copy of the list, which its look depends on, over the app.
        const ghost = el.cloneNode() as HTMLElement;
        ghost.classList.add("drag-ghost");
        ghost.ariaHidden = "true";
        ghost.append(row.cloneNode(true));
        const box = row.getBoundingClientRect();
        Object.assign(ghost.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px` });
        el.closest(".app")!.append(ghost);
        l = { row, rows: all, height: row.offsetHeight, from, startY: y, startScroll: scroller.scrollTop, x, y, places, nests, target: from, into: null, ghost, frame: 0 };
        row.dataset.lifted = "";
        el.classList.add("reordering");
        l.frame = requestAnimationFrame(scroll);
      },
      move(x, y) {
        l!.x = x;
        l!.y = y;
        layout();
      },
      end(drop) {
        const { row, rows, from, target, into, ghost, frame } = l!;
        l = null;
        cancelAnimationFrame(frame);
        spring.stop();
        ghost.remove();
        delete row.dataset.lifted;
        light(into, null);
        el.classList.remove("reordering");
        for (const r of rows) r.style.transform = "";
        if (!drop) return;
        if (into) latest.current.into(from, intoOf(into));
        else latest.current.drop(from, target);
      },
    });
    const rowsChanged = new MutationObserver(() => drags.cancel());
    rowsChanged.observe(el, { childList: true });
    return () => {
      if (l) {
        cancelAnimationFrame(l.frame);
        l.ghost.remove();
      }
      spring.stop();
      rowsChanged.disconnect();
      drags.stop();
    };
  }, [list, rows]);
}

export interface TreeDrag {
  /** Whether `folder` may go into `parent`: not into itself, nor anywhere inside it. */
  canPlace(folder: FolderId, parent: FolderId | null): boolean;
  /** `folder` was let go in `parent`, before the folder `before` there, or last. */
  place(folder: FolderId, parent: FolderId | null, before: FolderId | null): void;
  /** A drag, this one or one from elsewhere, rested on `folder`, folded away. */
  unfold(folder: FolderId | null): void;
}

/** Where a folder dragged about the tree would go: into a row, lit up; or among the rows, where a line
 * shows, at a depth. */
type Spot = { parent: FolderId | null; before: FolderId | null } & ({ into: HTMLElement } | { line: { top: number; depth: number } });

/** Drags the folders of the tree in `tree`: its rows `.sb-item[data-into]` (empty for the root, which
 * stays put), with `data-parent`, `data-depth` and, folded away with folders inside, `data-closed`.
 * Let go on a row's middle half, a folder goes into it; between two rows, before the one below, at its
 * depth; under them all, last at the top. The rows stay put, the one dragged follows the pointer up
 * or down. Gone meanwhile, deleted on another device say, it is dropped nowhere. The folders others
 * share with the user come after the user's own, inside an element with `data-theirs`: their rows,
 * `data-fixed`, stay put too and take folders in only. */
export function useTreeDrag(tree: RefObject<HTMLElement | null>, drag: TreeDrag) {
  const latest = useRef(drag);
  useEffect(() => {
    latest.current = drag;
  });
  useEffect(() => {
    const el = tree.current!;
    const line = document.createElement("div");
    line.className = "sb-line";
    const spring = springs();
    let s: {
      row: HTMLElement;
      folder: FolderId;
      parent: FolderId | null;
      startY: number;
      startScroll: number;
      x: number;
      y: number;
      spot: Spot | null;
      frame: number;
    } | null = null;

    /** Where the folder would go, let go at the pointer over `row` of `rows`, whose bottom is `end` down
     * the tree; nowhere it may not. */
    const spotAt = (rows: HTMLElement[], end: number, own: number, row: HTMLElement | null, x: number, y: number): Spot | null => {
      const box = el.getBoundingClientRect();
      if (x < box.left || x > box.right) return null;
      const atEnd: Spot = { parent: null, before: null, line: { top: own, depth: 1 } };
      let spot: Spot;
      if (row) {
        const r = row.getBoundingClientRect();
        const part = (y - r.top) / r.height;
        const below = part <= 0.25 ? row : rows[rows.indexOf(row) + 1];
        // Nothing goes before the root, or among the folders others share: they take the folder in anywhere.
        if (!row.dataset.into || "fixed" in row.dataset || (part > 0.25 && part < 0.75)) spot = { parent: intoOf(row), before: null, into: row };
        else if (below && !("fixed" in below.dataset))
          spot = { parent: below.dataset.parent || null, before: intoOf(below), line: { top: below.offsetTop, depth: Number(below.dataset.depth) } };
        else if (!row.closest("[data-theirs]")) spot = atEnd;
        else return null;
      } else if (own === end && y - box.top - el.clientTop + el.scrollTop > end) spot = atEnd;
      else return null;
      // Into the folder it is in already, it would only go last: that is not going into it. Right
      // before itself, it stays where it is.
      if ("into" in spot ? spot.parent === s!.parent : spot.before === s!.folder) return null;
      return latest.current.canPlace(s!.folder, spot.parent) ? spot : null;
    };
    const show = (spot: Spot | null) => {
      const was = s!.spot;
      const into = spot && "into" in spot ? spot.into : null;
      light(was && "into" in was ? was.into : null, into);
      if (spot && "line" in spot) {
        line.style.top = `${spot.line.top}px`;
        line.style.setProperty("--depth", String(spot.line.depth));
        el.append(line);
      } else line.remove();
      s!.spot = spot;
    };
    // Each frame: near the top or bottom, scroll on; the folder follows the pointer, and the rows may
    // have moved under it, a folder unfolding.
    const frame = () => {
      const { row, x, y } = s!;
      if (!row.isConnected) return drags.cancel();
      const step = edgeStep(el, x, y);
      if (step) el.scrollTop += step;
      const rows = [...el.querySelectorAll<HTMLElement>(".sb-item[data-into]")];
      // Where the rows end, as laid out: the one dragged moves, not its place; and the user's own.
      const bottom = (row: HTMLElement) => row.offsetTop + row.offsetHeight;
      const end = bottom(rows.at(-1)!);
      const own = bottom(rows.filter((r) => !r.closest("[data-theirs]")).at(-1)!);
      // Not much further than the rows, which would make the tree longer, to scroll on and on.
      const dy = Math.min(y - s!.startY + el.scrollTop - s!.startScroll, end - row.offsetTop);
      row.style.transform = `translateY(${dy}px)`;
      const under = intoUnder(x, y, row);
      const over = under && el.contains(under) ? under : null;
      spring.over(over);
      show(spotAt(rows, end, own, over, x, y));
      s!.frame = requestAnimationFrame(frame);
    };
    const drags = hearDrags(el, ".sb-item[data-into]", {
      can: (row) => !!row.dataset.into && !("fixed" in row.dataset),
      lift(row, x, y) {
        s = { row, folder: intoOf(row)!, parent: row.dataset.parent || null, startY: y, startScroll: el.scrollTop, x, y, spot: null, frame: 0 };
        row.dataset.lifted = "";
        s.frame = requestAnimationFrame(frame);
      },
      move(x, y) {
        s!.x = x;
        s!.y = y;
      },
      end(drop) {
        const { row, folder, spot, frame } = s!;
        show(null);
        cancelAnimationFrame(frame);
        spring.stop();
        s = null;
        delete row.dataset.lifted;
        row.style.transform = "";
        if (drop && spot) latest.current.place(folder, spot.parent, spot.before);
      },
    });
    const unfold = (e: Event) => latest.current.unfold(intoOf(e.target as HTMLElement));
    el.addEventListener("unfold", unfold);
    return () => {
      if (s) cancelAnimationFrame(s.frame);
      spring.stop();
      line.remove();
      drags.stop();
      el.removeEventListener("unfold", unfold);
    };
  }, [tree]);
}

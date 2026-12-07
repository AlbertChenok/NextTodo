import { useRef } from "react";
import { flushSync } from "react-dom";

/** Turning what the element given `el` shows, days of a month or a week, or months of a year, by
 * `turn`. `step(by, from)` turns it, the next ones coming in from the side they are on, from `from`
 * px that way (docs/ui/calendar.md): from beside the ones turned away from, or, as a swipe leaves
 * them, from where that would put them.
 *
 * Swiped sideways across it, with `handlers` on it too, they follow the finger. Let go a quarter of the
 * way across, or flicked, they turn as with the arrows, the next ones coming in where they would be
 * beside these; else these go back. What it began on takes no click from it; a browser may send none,
 * so a key's click (`detail` 0) still counts. Not in what they open, a panel or a menu, whose events
 * come by React's tree, nor on a task row swiped the way it does something, which keeps those moves
 * (rows.tsx). Up and down, the page scrolls. One finger, or pen, at a time: once sideways, that one. Taken up while they still slide, they go on from where they are (`from`), the turn going by
 * the finger alone. */
export function useSwipeTurn(turn: (by: number) => void) {
  const el = useRef<HTMLDivElement>(null);
  const slideIn = (from: number) => {
    const e = el.current!;
    e.getAnimations().forEach((a) => a.cancel());
    if (from === 0 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    e.animate([{ transform: `translateX(${from}px)` }, { transform: "none" }], { duration: 220, easing: "cubic-bezier(.2, .8, .2, 1)" });
  };
  const step = (by: number, from: number) => {
    flushSync(() => turn(by));
    slideIn(from);
  };
  type Swipe = { id: number; x: number; y: number; at: number; from: number; dx: number; sideways: boolean };
  const swipe = useRef<Swipe | null>(null);
  const swept = useRef(false);
  const mine = (e: React.PointerEvent) => (swipe.current?.id === e.pointerId ? swipe.current : null);
  const handlers = {
    onPointerDown(e: React.PointerEvent) {
      // Not yet sideways, a pen may have been let go outside unseen: the new one is the one.
      if (swipe.current?.sideways) return;
      swept.current = false;
      if (e.pointerType !== "mouse" && el.current!.contains(e.target as Node))
        swipe.current = { id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp, from: 0, dx: 0, sideways: false };
    },
    onPointerMove(e: React.PointerEvent) {
      const s = mine(e);
      if (!s) return;
      const [dx, dy] = [e.clientX - s.x, e.clientY - s.y];
      if (!s.sideways) {
        // A pen let go outside, and back over them unpressed.
        if (e.buttons === 0) {
          swipe.current = null;
          return;
        }
        if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) swipe.current = null;
        if (Math.abs(dx) < 10 || Math.abs(dx) <= Math.abs(dy)) return;
        s.sideways = true;
        // A pen let go outside still lets go here.
        el.current!.setPointerCapture(e.pointerId);
        s.from = new DOMMatrix(getComputedStyle(el.current!).transform).m41;
        el.current!.getAnimations().forEach((a) => a.cancel());
      }
      s.dx = dx;
      el.current!.style.transform = `translateX(${s.from + dx}px)`;
    },
    onPointerUp(e: React.PointerEvent) {
      const s = mine(e);
      if (!s) return;
      swipe.current = null;
      if (!s.sideways) return;
      swept.current = true;
      el.current!.style.transform = "";
      const width = el.current!.offsetWidth;
      const fast = Math.abs(s.dx) > 30 && Math.abs(s.dx) / (e.timeStamp - s.at) > 0.5;
      if (Math.abs(s.dx) > width / 4 || fast) {
        const by = s.dx < 0 ? 1 : -1;
        step(by, by * width + s.from + s.dx);
      } else slideIn(s.from + s.dx);
    },
    onPointerCancel(e: React.PointerEvent) {
      const s = mine(e);
      if (!s) return;
      swipe.current = null;
      el.current!.style.transform = "";
      if (s.sideways) slideIn(s.from + s.dx);
    },
    onClickCapture(e: React.MouseEvent) {
      if (swept.current && e.detail > 0) e.stopPropagation();
      swept.current = false;
    },
  };
  return { el, step, handlers };
}

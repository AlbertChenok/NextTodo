// The phone's detail panel: half open (the list behind stays usable) or fully open, dragged from
// anywhere. In the content a drag starts once the content is scrolled to the top, or upward from
// half open; a quick flick down goes from full to half, and from half to closed.

import { type ReactNode, createContext, useCallback, useEffect, useRef, useState } from "react";
import { useBack } from "./back";
import { useLeave } from "./leave";

/** Opens the panel fully, where there is one: half open, its lower part is off screen, and what is
 * written there would go out of sight. */
export const OpenFully = createContext(() => {});

export function Sheet({ label, onClose, children }: { label: string; onClose(): void; children: ReactNode }) {
  const [full, setFull] = useState(false);
  const scrim = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const state = useRef({ full, onClose });
  useBack("panel", onClose);
  useLeave([scrim, sheet]);
  useEffect(() => {
    state.current = { full, onClose };
  });

  useEffect(() => {
    const el = sheet.current!;
    let drag: { startY: number; startTop: number; fullTop: number; top: number | null; v: number; lastY: number; lastT: number } | null = null;
    let touch: { y: number; mode: "drag" | "scroll" | null } | null = null;

    const start = (y: number) => {
      drag = { startY: y, startTop: el.getBoundingClientRect().top, fullTop: innerHeight - el.offsetHeight, top: null, v: 0, lastY: y, lastT: performance.now() };
      el.classList.add("dragging");
    };
    const move = (y: number) => {
      if (!drag) return;
      const now = performance.now();
      drag.v = (y - drag.lastY) / Math.max(1, now - drag.lastT);
      drag.lastY = y;
      drag.lastT = now;
      drag.top = Math.max(drag.fullTop, drag.startTop + y - drag.startY);
      el.style.transform = `translateY(${drag.top - drag.fullTop}px)`;
    };
    const end = () => {
      if (!drag) return;
      const { top, v } = drag;
      drag = null;
      el.classList.remove("dragging");
      if (top === null) return;
      const { full, onClose } = state.current;
      // Closed, it goes on down from where it was let go.
      if (v > 0.6 ? !full : v >= -0.6 && top > innerHeight * 0.72) return onClose();
      el.style.transform = "";
      const toFull = v < -0.6 || (v <= 0.6 && top < innerHeight * 0.3);
      // Half open, what is written would go out of sight: writing stops, and opens it fully again.
      const focused = document.activeElement;
      if (!toFull && focused instanceof HTMLElement && el.contains(focused)) focused.blur();
      setFull(toFull);
    };

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Element;
      if (e.pointerType === "touch" || !target.closest("[data-drag]") || target.closest("button, input, textarea")) return;
      start(e.clientY);
    };
    const onPointerMove = (e: PointerEvent) => e.pointerType !== "touch" && move(e.clientY);
    const onPointerUp = (e: PointerEvent) => e.pointerType !== "touch" && end();
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1 || (e.target as Element).closest("textarea, input")) return;
      touch = { y: e.touches[0].clientY, mode: null };
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!touch) return;
      const y = e.touches[0].clientY;
      const dy = y - touch.y;
      if (!touch.mode) {
        if (Math.abs(dy) < 3) return;
        const content = scroller.current!;
        const pull = !content.contains(e.target as Node) || (dy > 0 && content.scrollTop <= 0) || (dy < 0 && !state.current.full);
        touch.mode = pull ? "drag" : "scroll";
        if (pull) start(touch.y);
      }
      if (touch.mode === "drag") {
        e.preventDefault();
        move(y);
      }
    };
    const onTouchEnd = () => {
      if (touch?.mode === "drag") end();
      touch = null;
    };

    el.addEventListener("pointerdown", onPointerDown);
    addEventListener("pointermove", onPointerMove);
    addEventListener("pointerup", onPointerUp);
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd);
    return () => {
      el.removeEventListener("pointerdown", onPointerDown);
      removeEventListener("pointermove", onPointerMove);
      removeEventListener("pointerup", onPointerUp);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
    };
  }, []);

  const mode = full ? "full" : "half";
  const openFully = useCallback(() => setFull(true), []);
  return (
    <>
      <div ref={scrim} className={`scrim ${mode} enter`} onClick={onClose} />
      <div ref={sheet} className={`sheet ${mode} enter`} role="dialog" aria-label={label}>
        <div className="sheet-grab" data-drag>
          <span className="handle" />
        </div>
        <div ref={scroller} className="sheet-scroll">
          <OpenFully value={openFully}>{children}</OpenFully>
        </div>
      </div>
    </>
  );
}

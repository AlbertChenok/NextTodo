// Whether the on-screen keyboard is up, as far as a page can tell (docs/ui.md#布局): a field to type in
// has the focus, and what is visible is well short of what it was with none, at this width. Turned
// while typing, it can't tell: as it was.

import { useSyncExternalStore } from "react";

const TYPED = "textarea, input:not([type=checkbox], [type=radio], [type=button], [type=submit], [type=range], [type=color], [type=file]), [contenteditable]";

/** What was visible the last time no field had the focus: as the app starts, before any page focuses one. */
let bare = { width: visualViewport!.width, height: visualViewport!.height };
let up = false;
const listeners = new Set<() => void>();

function check() {
  const { width, height } = visualViewport!;
  const typing = !!document.activeElement?.matches(TYPED);
  if (!typing) bare = { width, height };
  const now = typing && (width === bare.width ? height < bare.height - 120 : up);
  if (now === up) return;
  up = now;
  for (const l of listeners) l();
}

// Once the focus has moved: going from one field to another, none has it in between.
const settled = () => setTimeout(check);

function subscribe(changed: () => void) {
  if (!listeners.size) {
    check();
    visualViewport!.addEventListener("resize", check);
    document.addEventListener("focusin", settled);
    document.addEventListener("focusout", settled);
  }
  listeners.add(changed);
  return () => {
    listeners.delete(changed);
    if (listeners.size) return;
    visualViewport!.removeEventListener("resize", check);
    document.removeEventListener("focusin", settled);
    document.removeEventListener("focusout", settled);
  };
}

export const useKeyboardUp = () => useSyncExternalStore(subscribe, () => up);

// How the desktop widget looks (docs/desktop.md#桌面小组件): the background, opacity and text colour of
// the Android widgets (domain/widget-look.ts), whether tasks name their folder and how due dates are
// written, kept on this computer. Its colours on its page are paint-widget.ts's; its text size is its zoom
// (zoom.ts).

import { useSyncExternalStore } from "react";
import { inWidget } from "./desktop";
import type { WidgetDue, WidgetFolders, WidgetLook } from "./domain/widget-look";
import { keep, onKept } from "./kept";

/** Its tasks are two lines whatever its size, so a folder is shown or not, never `auto`. */
export type DesktopLook = Pick<WidgetLook, "background" | "opacity" | "text" | "due"> & { folders: Exclude<WidgetFolders, "auto"> };

const KEY = "nexttodo.widgetLook";

/** See-through for the most part, as it is wanted on the desktop. */
const DEFAULT: DesktopLook = { background: "system", opacity: 70, text: "auto", folders: "show", due: "follow" };

/** Calls `l` as the look changes: chosen in the main window's settings, for the widget's. */
export const onLook = (l: () => void) => onKept((key) => (key === null || key === KEY) && l());

/** The same object until it changes, as React wants of what it subscribes to. */
let last: { saved: string | null; look: DesktopLook } | undefined;
export function desktopLook(): DesktopLook {
  const saved = localStorage.getItem(KEY);
  if (last?.saved !== saved) last = { saved, look: saved === null ? DEFAULT : { ...DEFAULT, ...(JSON.parse(saved) as Partial<DesktopLook>) } };
  return last.look;
}

export const setDesktopLook = (look: DesktopLook) => keep(KEY, JSON.stringify(look));

export const useDesktopLook = () => useSyncExternalStore(onLook, desktopLook);

/** How due dates are written in this window: as its look says in a widget, as “倒数日” elsewhere. */
export function useWidgetDue(): WidgetDue {
  const look = useDesktopLook();
  return inWidget ? look.due : "follow";
}

/** Whether rows that name their folder do in this window: not in a widget set to leave it out. */
export function useFolderPaths() {
  const look = useDesktopLook();
  return !inWidget || look.folders === "show";
}

// What only the desktop app does: reminders, shown by the app while it runs, the panel of the
// menu bar or tray icon and its shortcut, and the command line it carries. See docs/desktop.md.

import { getCurrentWindow } from "@tauri-apps/api/window";
import { navigate } from "wouter/use-browser-location";
import { app } from "./api/http";
import type { Attachment } from "./api/types/Attachment";
import type { Language } from "./api/types/Language";
import { digestText, digests, reminders } from "./domain/reminders";
import { isLocked, lockNow, onLock, privacyLock } from "./lock";
import { dailyDigest, onRemindSettings, remindAgain, telling } from "./remind-settings";
import type { Store } from "./sync/store";
import { invoke } from "./native";

/** Changes coming close together are handled once, at most this long after the first: a stream of
 * them does not hold back a reminder. */
const SETTLE_MS = 2000;

/** How long after its time a reminder missed is still shown (docs/design/dates.md#提醒). */
const CATCH_UP_MS = 72 * 3600 * 1000;

/** Hands the reminders to come to the app (`apps/desktop/src-tauri/src/reminders.rs`): the daily
 * digests too, of no task; and how often one not handled comes again. */
const hand = (list: { title: string; body: string; at: number; task?: string }[]) => invoke("set_reminders", { reminders: list, again: remindAgain() });

/** Keeps the app's reminders in step with the local copy, also when the window comes back: the time
 * has moved on. Not before the copy is `settled`, caught up with the server or found it can't be for now:
 * the app takes the first handover as which of those it kept from before are still wanted, and shows
 * those missed meanwhile (docs/desktop.md#提醒). A handover that fails is reported to `failed`; the next
 * change tries again. Returns how to stop and clear them. */
export function watch(store: Store, settled: Promise<void>, failed: (e: unknown) => void, widgetRemoved: (label: string) => void): () => Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let handing = false;
  const update = () => {
    // Those due in the last `CATCH_UP_MS` too, which the app may not have shown yet, as while it was not
    // running: it tells which it has, and shows those still wanted.
    const after = Date.now() - CATCH_UP_MS;
    const { board } = store.getView();
    // Locked, they say no more than that something is due (docs/design.md#隐私锁).
    const says = telling(isLocked());
    const { on, time } = dailyDigest();
    const list = [
      ...reminders(board, says).map((r) => ({ title: r.title, body: [r.body, r.note].filter(Boolean).join("\n"), at: r.at, task: r.task.id })),
      ...(on ? digests(board, time).map((d) => ({ at: d.at, ...digestText(d.tasks.map((t) => t.title), says === "hidden") })) : []),
    ];
    return hand(list.map((r) => ({ ...r, at: r.at.getTime() })).filter((r) => r.at > after));
  };
  const changed = () => {
    if (!handing) return;
    timer ??= setTimeout(() => {
      timer = undefined;
      update().catch(failed);
    }, SETTLE_MS);
  };
  const shown = () => document.visibilityState === "visible" && changed();
  const unsubscribe = store.subscribe(changed);
  const unset = onRemindSettings(changed);
  // At once: a reminder due in the meantime would say what it is of.
  const unwatch = onLock(() => void (handing && update().catch(failed)));
  document.addEventListener("visibilitychange", shown);
  let stopped = false;
  // Not known to be caught up, it hands over the copy here, as when offline.
  const start = () => {
    if (stopped) return;
    handing = true;
    update().catch(failed);
  };
  settled.then(start, (e: unknown) => {
    failed(e);
    start();
  });
  const widgets = desktopWidget.onChange((removed) => {
    if (removed) {
      localStorage.removeItem(widgetPageKey(removed));
      widgetRemoved(removed);
    }
  });
  // Report now even if the session lasts a long time; its cleanup still waits for registration.
  const unlisten = widgets.catch(failed);
  return async () => {
    stopped = true;
    handing = false;
    unsubscribe();
    unset();
    unwatch();
    document.removeEventListener("visibilitychange", shown);
    clearTimeout(timer);
    (await unlisten)?.();
    // Those due but not shown yet go too.
    await invoke("clear_reminders");
  };
}

const label = app === "desktop" ? getCurrentWindow().label : "main";
export const widgetLabel = label.startsWith("widget-") ? label : null;
export const inWidget = widgetLabel !== null;
/** In the menu bar or tray panel (docs/desktop.md#菜单栏小窗), or the desktop widget, which shows the
 * same, rather than the main window. */
export const inPanel = label === "panel" || inWidget;

/** Tells the native part the interface's language, for the tray and reminders (docs/design/languages.md#用哪种). */
export const setLanguage = (language: Language) => invoke<void>("set_language", { language });

/** Shows `path` in the main window: the panel's task or page, which it closes for. */
export const openMain = (path: string) => invoke<void>("open_main", { path });

/** Closes the panel, giving the focus back to the app it was opened from (`src-tauri/src/panel.rs`). */
export const hidePanel = () => invoke<void>("hide_panel");

/** Hands attachment `a`'s file to the app (`src-tauri/src/attachments.rs`): the body is the file, not
 * JSON. */
const handOver = async <T>(command: string, a: Pick<Attachment, "id" | "name">, file: Blob) =>
  invoke<T>(command, new Uint8Array(await file.arrayBuffer()), { headers: { "x-id": a.id, "x-name": encodeURIComponent(a.name) } });

/** Opens the file with the system's default app. */
export const openAttachment = (a: Attachment, file: Blob) => handOver<void>("open_attachment", a, file);

/** Shows a path on this computer, written in a description, selected in the file manager. */
export const reveal = (written: string) => invoke<void>("reveal", { written });

/** Asks where to save the file; where it went, nothing when the user cancelled. */
export const saveAttachment = (a: Pick<Attachment, "id" | "name">, file: Blob) => handOver<string | null>("save_attachment", a, file);

/** What a widget does before it closes: true once its changes are saved, for the main window to send
 * them (docs/desktop.md#桌面小组件). Nothing to wait for while it shows no data. */
let beforeRemove = () => Promise.resolve(true);

/** Has the widget run `f` before it closes, until the returned function is called. */
export function whenRemoved(f: () => Promise<boolean>) {
  beforeRemove = f;
  return () => {
    beforeRemove = () => Promise.resolve(true);
  };
}

/** Listens, each window only to what is sent to it: the panel for being opened, to quick add; the main
 * window for what to show, from the panel or a click on a reminder, and for the menu's 锁定, which
 * with no lock set opens its settings; a widget for being removed. */
export async function listen() {
  const here = getCurrentWindow();
  if (inWidget) return void (await here.listen("widget-remove", async () => (await beforeRemove()) && (await invoke("close_widget"))));
  if (inPanel) return void (await here.listen("shown", () => navigate(`${location.pathname}?add`, { replace: true })));
  await here.listen<string>("open", (e) => navigate(e.payload));
  await here.listen("lock", () => (privacyLock() ? lockNow() : void openMain("/settings/lock")));
}

/** Where the command line the app carries stands: on macOS its place may hold another one, `by` says
 * what (`apps/desktop/src-tauri/src/cli.rs`). */
export type CliStatus = { state: "installed" | "missing" } | { state: "taken"; by: string };

/** The command line the app carries: where it stands, and putting it where a terminal finds it, in
 * place of another one only when told to `replace` it. */
export const cli = {
  status: () => invoke<CliStatus>("cli_status"),
  install: (replace: boolean) => invoke<void>("install_cli", { replace }),
};

declare global {
  interface Window {
    /** The page a desktop widget just added was chosen to show, set by the app as it opens it. */
    nexttodoFirstPage?: string;
  }
}

export const widgetPageKey = (label: string) => `nexttodo.widgetPage.${label}`;

type Widgets = { labels: string[]; full: boolean; dock: boolean };

export const desktopWidget = {
  list: () => invoke<Widgets>("widgets"),
  /** A new widget showing `page`, a path of the panel's. */
  add: (page: string) => invoke<void>("add_widget", { page }),
  remove: (label: string) => invoke<void>("remove_widget", { label }),
  /** Whether this widget is set to be over every window instead of under them. */
  pinned: () => invoke<boolean>("widget_pinned"),
  pin: (pinned: boolean) => invoke<void>("pin_widget", { pinned }),
  /** Whether widgets dragged to the edge of the screen slide into it. */
  dock: (on: boolean) => invoke<void>("dock_widgets", { on }),
  onChange: (changed: (removed: string | null) => void) => getCurrentWindow().listen<string | null>("widgets-changed", ({ payload }) => changed(payload)),
};

/** Tells the app while this widget is in use, typed in or with a menu or dialog open as it has the
 * focus: at the edge of the screen, it stays out meanwhile (docs/desktop.md#桌面小组件). */
export function reportUse() {
  let was = false;
  const check = () => {
    const a = document.activeElement;
    const typing =
      a instanceof HTMLTextAreaElement || (a instanceof HTMLInputElement && !["checkbox", "radio", "button"].includes(a.type)) || (a instanceof HTMLElement && a.isContentEditable);
    const now = document.hasFocus() && (typing || document.querySelector("[role=menu], [role=dialog], [role=alertdialog]") !== null);
    if (now === was) return;
    was = now;
    void invoke("widget_in_use", { inUse: now });
  };
  // Where the focus went is known once it has moved.
  for (const event of ["focusin", "focusout"]) document.addEventListener(event, () => setTimeout(check));
  addEventListener("focus", check);
  addEventListener("blur", check);
  new MutationObserver(check).observe(document.body, { childList: true, subtree: true });
}

/** The panel's global shortcut, as `control+alt+KeyK`, and whether another app had it when the app
 * registered it (`apps/desktop/src-tauri/src/shortcut.rs`). */
export type Shortcut = { keys: string; taken: boolean };

/** The panel's global shortcut, if any; stopped while the settings take a new one. */
export const shortcut = {
  get: () => invoke<Shortcut | null>("shortcut"),
  set: (keys: string | null) => invoke<void>("set_shortcut", { keys }),
  pause: (paused: boolean) => invoke<void>("pause_shortcut", { paused }),
};

/** Whether a click on the menu bar or tray icon opens the main window instead of the panel
 * (`apps/desktop/src-tauri/src/tray_click.rs`). */
export const trayClick = {
  get: () => invoke<boolean>("tray_opens_main"),
  set: (main: boolean) => invoke<void>("set_tray_opens_main", { main }),
};

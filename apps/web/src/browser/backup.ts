// Backups on the app page (docs/local/web.md#防止数据丢失): one made ahead of the tap that hands it
// over, since sharing has to begin as the user taps, and when the last was handed over, for the
// reminder.

import type { Store } from "../sync/store";
import { download } from "../ui/files";
import * as worker from "./link";

/** When the last backup was handed over, the first change after it was made, and the reminder put
 * off to: Unix milliseconds. */
export interface Kept {
  backedUp?: number;
  changed?: number;
  later?: number;
}

const KEPT = "nexttodo.webBackups";
/** Days between reminders; 0 for none. */
const EVERY = "nexttodo.webBackupEvery";

export const DAY_MS = 86_400_000;
export const EVERY_DAYS = [1, 3, 7, 30, 0] as const;
export type Every = (typeof EVERY_DAYS)[number];

const listeners = new Set<() => void>();
const told = () => listeners.forEach((l) => l());

/** Hears of each change to the backups: the one made ahead, those handed over, the reminder. */
export const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const kept = (): Kept => JSON.parse(localStorage.getItem(KEPT) ?? "{}") as Kept;
const keep = (k: Kept) => {
  localStorage.setItem(KEPT, JSON.stringify(k));
  told();
};

export const every = (): Every => {
  const days = Number(localStorage.getItem(EVERY) ?? 7);
  return EVERY_DAYS.find((d) => d === days) ?? 7;
};
export const setEvery = (days: `${Every}`) => {
  localStorage.setItem(EVERY, days);
  told();
};

/** Whether to remind of a backup at `now`: `every` days after the last, a change made since; never
 * backed up, after the first change. Not before the time it was put off to. The days it has been,
 * when it is time; else null. */
export function due(k: Kept, every: Every, now: number): number | null {
  if (!every || k.changed === undefined || now < (k.later ?? 0)) return null;
  const days = Math.floor((now - (k.backedUp ?? k.changed)) / DAY_MS);
  return days >= every ? days : null;
}

/** Notes a change made here: the first since the last backup. */
export function changed(now: number) {
  const k = kept();
  if (k.changed === undefined) keep({ ...k, changed: now });
}

/** Puts the reminder off for a day. */
export const later = (now: number) => keep({ ...kept(), later: now + DAY_MS });

/** The backup made ahead, of the data as it is: none while one is being made, or a change waits to
 * reach the server; or why making it failed. */
type Made = { backup: ArrayBuffer } | { failed: unknown } | null;

let made: Made = null;
let users = 0;
let stop = () => {};
function set(m: Made) {
  made = m;
  told();
}

export const madeAhead = () => made;

/** Keeps a backup ready while what it gives isn't called: made again as the data in `store` changes,
 * once nothing made there waits for the server. */
export function prepare(store: Store): () => void {
  if (users++ === 0) stop = keepReady(store);
  return () => {
    if (--users) return;
    stop();
    set(null);
  };
}

/** Calls `changed` as the data in `store` changes: made here, by the server itself (an AI request's
 * tasks), or outside sync (the AI notes). */
export function watch(store: Store, changed: () => void): () => void {
  let since = store.since;
  const stopSync = store.subscribe(() => {
    if (store.since === since) return;
    since = store.since;
    changed();
  });
  const stopWrites = worker.onWritten(changed);
  return () => {
    stopSync();
    stopWrites();
  };
}

function keepReady(store: Store): () => void {
  // The backup is of the data after `at` of the changes seen; null while a change made here waits for
  // the server. Only the last asked for is kept.
  let seen = 0;
  let at: number | null | undefined;
  const check = () => {
    const now = store.getView().pending ? null : seen;
    if (now === at) return;
    at = now;
    set(null);
    if (now === null) return;
    worker.backup().then(
      (backup) => at === now && set({ backup }),
      (failed: unknown) => at === now && set({ failed }),
    );
  };
  const stopChanges = watch(store, () => {
    seen++;
    check();
  });
  check();
  const stopPending = store.subscribe(check);
  return () => {
    stopChanges();
    stopPending();
  };
}

/** Hands the backup out of the browser, named `name` (docs/local/web.md#点一下就备份): on a phone to
 * the system's share sheet, where the browser can share it, else as a download. Its name; null when
 * sharing was cancelled, which is no backup. */
export async function hand(name: string): Promise<string | null> {
  const file = new File([made && "backup" in made ? made.backup : await worker.backup()], name, { type: "application/x-tar" });
  const shared = await share(file);
  if (shared === false) return null;
  if (shared === null) download(name, file);
  keep({ backedUp: Date.now() });
  return name;
}

/** Shares `file` through the system's share sheet, on a phone: false when the user cancelled; null
 * where the browser can't share it. */
async function share(file: File): Promise<boolean | null> {
  // Not every browser can share: an app's, say.
  if (!matchMedia("(pointer: coarse)").matches || !("canShare" in navigator) || !navigator.canShare({ files: [file] })) return null;
  try {
    await navigator.share({ files: [file] });
    return true;
  } catch (e) {
    if (!(e instanceof DOMException)) throw e;
    if (e.name === "AbortError") return false;
    // Chrome on Android says it can share any file, then turns down all but pictures, audio, video,
    // text and PDFs.
    if (e.name === "NotAllowedError") return null;
    throw e;
  }
}

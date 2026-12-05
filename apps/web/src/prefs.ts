// The settings that go with the account (docs/ui/settings.md#跟着账号的设置), which the user's data holds.
// Each device kept its own before; it still has them, for until the account's are known: in a copy from
// before the update, or from a server too old to keep them (docs/design/updates.md).

import type { Op } from "./api/types/Op";
import type { Prefs } from "./api/types/Prefs";
import type { Region } from "./api/types/Region";
import type { WeekStart } from "./api/types/WeekStart";
import type { Board } from "./domain/board";
import { type LanguageSetting, keepLanguage, language, languageOf, systemLanguage } from "./i18n";
import { keep } from "./kept";
import type { Session } from "./session";
import type { Store } from "./sync/store";

/** Where this device kept them. The accent stays there too, for the theme to show before a sign-in. */
export const ACCENT = "nexttodo.accent";
const DEFAULT_REMINDERS = "nexttodo.defaultReminders";
const TIME_GRID = "nexttodo.timeGrid";
const HOLIDAY_MARKS = "nexttodo.holidayMarks";
const KEEP_DONE = "nexttodo.keepDone";
const fixedAddTo = (user: string) => `nexttodo.addToFixed:${user}`;

/** Set once this device's own have gone into an account: from then on it has the account's. */
const MOVED = "nexttodo.prefsMoved";

/** This device's own, those it has. */
function devicePrefs(user: string): Prefs {
  const read = (key: string) => {
    const kept = localStorage.getItem(key);
    return kept === null ? undefined : JSON.parse(kept);
  };
  const on = (key: string) => {
    const kept = localStorage.getItem(key);
    return kept === null ? undefined : kept !== "off";
  };
  const fixed = localStorage.getItem(fixedAddTo(user));
  return {
    reminders: read(DEFAULT_REMINDERS),
    accent: localStorage.getItem(ACCENT) ?? undefined,
    time_grid: on(TIME_GRID),
    holidays: on(HOLIDAY_MARKS),
    keep_done: read(KEEP_DONE),
    add_to: fixed === null ? undefined : { folder: JSON.parse(fixed) },
  };
}

/** The settings in effect: the account's, or else, until they are known, this device's. */
export const prefsOf = (board: Board): Prefs => board.snapshot.prefs ?? devicePrefs(board.me);

/** The day the calendars' weeks start on. */
export const weekStartOf = (p: Prefs): WeekStart => p.week_start ?? "monday";

/** Whose days off a 每个法定工作日 set now goes by (docs/design/repeat.md#其他地区). */
export const regionOf = (p: Prefs): Region => p.holiday_region ?? "CN";

/** Whose days off calendars mark, unless they mark none. */
export const markedRegionOf = (p: Prefs): Region | undefined => (p.holidays === false ? undefined : regionOf(p));

type Following = Pick<Session, "store" | "user">;

type Zoning = Pick<Session, "store" | "connection" | "watchConnection">;

/** Once caught up with the server and in front, sets what `here` says of this device where the account's
 * settings have otherwise: as the account has them then, not as the copy here does, which another device
 * may have changed since. One left in the background tells as it comes back, not as it reconnects there. */
function tellHere(session: Zoning, here: (prefs: Prefs) => Omit<Extract<Op, { op: "prefs.set" }>, "op"> | null) {
  // Whether it was caught up, and so it is.
  const told = () => {
    if (session.connection !== "online" || document.hidden) return false;
    const prefs = session.store.getView().board.snapshot.prefs;
    const fields = prefs && here(prefs);
    if (fields) session.store.commit([{ op: "prefs.set", ...fields }]);
    return true;
  };
  if (told()) return;
  const stop = session.watchConnection(() => {
    if (told()) stop();
  });
}

/** Has the account's time zone be this device's, for email reminders to come on time by its clock
 * (docs/design/email.md#什么时候发). */
export function zoneHere(session: Zoning) {
  tellHere(session, (p) => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return p.time_zone === zone ? null : { time_zone: zone };
  });
}

/** Has the account's system language be this device's, for what the server writes while the account's
 * language follows the systems (docs/design/languages.md#用哪种). */
export function systemLanguageHere(session: Zoning) {
  tellHere(session, (p) => {
    const spoken = systemLanguage();
    return p.system_language === spoken ? null : { system_language: spoken };
  });
}

/** Whether all the changes made so far are written on this device, those made while waiting too. */
async function allSaved(store: Store): Promise<boolean> {
  for (;;) {
    const saving = store.saved();
    if (!(await saving)) return false;
    if (store.saved() === saving) return true;
  }
}

/** Whether something is being typed or asked on the page, which loading it again would lose; not an
 * overlay playing its way out (`ui/leave.ts`). */
const busy = () =>
  !!document.activeElement?.matches("input, textarea, [contenteditable=true]") ||
  !!document.querySelector(":is([role=dialog], [role=alertdialog]):not([inert], [inert] *)");

/** Once nothing is being typed or asked: looked at again as the page changes, and once focus has left
 * what is typed in, which keeps it as it is left. */
const idle = () =>
  new Promise<void>((done) => {
    const check = () => {
      if (busy()) return;
      watching.disconnect();
      removeEventListener("focusout", left);
      done();
    };
    const left = () => setTimeout(check);
    const watching = new MutationObserver(check);
    watching.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["inert"] });
    addEventListener("focusout", left);
    check();
  });

let reloading = false;

/** Set as the page loads again in another language: the new one fades in as it first shows. */
const ARRIVING = "nexttodo.arriving";

/** The page fades out before it loads again, and the new one in, rather than gone and back at once,
 * which flashes; at once for those who would rather have less motion. */
const fade = (app: HTMLElement, keyframes: Keyframe[], ms: number) =>
  app.animate(keyframes, { duration: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : ms, easing: "ease-out", fill: "forwards" });

/** Loads the page again, in the language now set, once nothing is being typed or asked and all is saved.
 * Should saving fail, which is told, it stays as it is, to try again with the next change. */
async function reloadWhenIdle(store: Store) {
  if (reloading) return;
  reloading = true;
  const app = document.getElementById("app")!;
  for (;;) {
    do {
      await idle();
      if (!(await allSaved(store))) return void (reloading = false);
    } while (busy());
    // Nothing to begin while it fades; what began or changed all the same, a snack's undo say, holds it.
    app.inert = true;
    const out = fade(app, [{ opacity: 0 }], 150);
    await out.finished;
    const saved = await allSaved(store);
    // Looked at as the page is, a dialog in it opened meanwhile too; nothing awaited until it loads again.
    app.inert = false;
    if (saved && !busy()) break;
    out.cancel();
    if (!saved) return void (reloading = false);
  }
  sessionStorage.setItem(ARRIVING, "1");
  location.reload();
}

/** As the page loads, has it fade in as the app first shows, if it was loaded again for a language. */
export function arrive() {
  if (!sessionStorage.getItem(ARRIVING)) return;
  sessionStorage.removeItem(ARRIVING);
  const app = document.getElementById("app")!;
  // Called before the next paint, with the app in it.
  new MutationObserver((_, watching) => {
    watching.disconnect();
    fade(app, [{ opacity: 0 }, { opacity: 1 }], 200);
  }).observe(app, { childList: true });
}

/** Once the account's settings are known, has this device's own go into it where it has none yet, and
 * the language and accent kept on this device follow the account's; returns how to stop. */
export function followPrefs({ store, user }: Following): () => void {
  let moving = false;
  let accent: string | null | undefined;
  let spoken: LanguageSetting | undefined;
  const follow = () => {
    if (!store.getView().board.snapshot.prefs) return;
    if (!moving && localStorage.getItem(MOVED) === null) {
      moving = true;
      const mine = devicePrefs(user.id);
      // Only into what is not set when the server makes it, which may know more than this copy: another
      // device's may have gone in first. Tried again on the next change, should saving it here fail.
      if (Object.values(mine).some((v) => v !== undefined)) store.commit([{ op: "prefs.set", ...mine, if_unset: true }]);
      void store.saved().then((saved) => (saved ? localStorage.setItem(MOVED, "1") : (moving = false)));
    }
    // Kept as the account's changes, for the page to load in it, and another window behind on it not to
    // put back what it had. Each window loads again in it as it hears of it.
    const setting = store.getView().board.snapshot.prefs?.language ?? "system";
    if (setting !== spoken) keepLanguage((spoken = setting));
    if (languageOf(setting) !== language) void reloadWhenIdle(store);
    // Only as the account's changes: a colour of the user's own being dragged meanwhile stays.
    const now = store.getView().board.snapshot.prefs?.accent ?? null;
    if (now !== accent) keep(ACCENT, (accent = now));
  };
  follow();
  return store.subscribe(follow);
}

// Loading the page again without losing what is on it: for a language set on another device, or a new
// version of the web app (docs/design/updates.md).

import type { Store } from "./sync/store";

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

/** Set as the page loads again: the new one fades in as it first shows. */
const ARRIVING = "nexttodo.arriving";

/** The page fades out before it loads again, and the new one in, rather than gone and back at once,
 * which flashes; at once for those who would rather have less motion. */
const fade = (app: HTMLElement, keyframes: Keyframe[], ms: number) =>
  app.animate(keyframes, { duration: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : ms, easing: "ease-out", fill: "forwards" });

/** Loads the page again, in the language now set or the version the service worker has now, once nothing
 * is being typed or asked and all `store` has is saved; there is none before signing in. Should saving
 * fail, which is told, it stays as it is, to try again with the next change. */
export async function reloadWhenIdle(store?: Store) {
  const saved = () => (store ? allSaved(store) : Promise.resolve(true));
  if (reloading) return;
  reloading = true;
  const app = document.getElementById("app")!;
  for (;;) {
    do {
      await idle();
      if (!(await saved())) return void (reloading = false);
    } while (busy());
    // Nothing to begin while it fades; what began or changed all the same, a snack's undo say, holds it.
    app.inert = true;
    const out = fade(app, [{ opacity: 0 }], 150);
    await out.finished;
    const kept = await saved();
    // Looked at as the page is, a dialog in it opened meanwhile too; nothing awaited until it loads again.
    app.inert = false;
    if (kept && !busy()) break;
    out.cancel();
    if (!kept) return void (reloading = false);
  }
  sessionStorage.setItem(ARRIVING, "1");
  location.reload();
}

/** As the page loads, has it fade in as the app first shows, if `reloadWhenIdle` loaded it again. */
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

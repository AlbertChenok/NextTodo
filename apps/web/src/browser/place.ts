// Where the app page's data is kept, and whether it stays there (docs/local/web.md#放在可靠的地方): the
// browser may clear what a page keeps, unless it is opened from the home screen, or the browser keeps
// it for good.

/** How to move to where the data stays: the browser's own install prompt, or from where it put the
 * page once accepted; the steps on an iPhone or iPad, out of an app's browser into the system's, or
 * the browser's menu. */
export type Way = "install" | "installed" | "ios" | "inApp" | "menu";

export interface Place {
  reliable: boolean;
  /** On an iPhone or iPad, from the home screen: the data is not Safari's. */
  iosHome: boolean;
  way: Way;
}

/** What the page knows of the browser. */
export interface Seen {
  userAgent: string;
  maxTouchPoints: number;
  /** Opened from the home screen, or as an installed app. */
  standalone: boolean;
  persisted: boolean;
  installable: boolean;
  /** Installed from this page, which carries on in the browser. */
  installed: boolean;
}

export function place(seen: Seen): Place {
  // iPadOS says it is a Mac, one with a touch screen.
  const ios = /iPhone|iPad|iPod/.test(seen.userAgent) || (/Macintosh/.test(seen.userAgent) && seen.maxTouchPoints > 1);
  const inApp = /MicroMessenger|\bQQ\//.test(seen.userAgent);
  // Safari keeps no data for good: what the home screen's page keeps is its own.
  const reliable = seen.standalone || (seen.persisted && !ios && !inApp);
  const way = inApp ? "inApp" : seen.installed ? "installed" : seen.installable ? "install" : ios ? "ios" : "menu";
  return { reliable, iosHome: ios && seen.standalone, way };
}

/** The browser's install prompt, once it offers one: Chromium's. */
interface InstallPrompt extends Event {
  prompt(): Promise<{ outcome: "accepted" | "dismissed" }>;
}

declare global {
  interface WindowEventMap {
    beforeinstallprompt: InstallPrompt;
  }
}

let prompt: InstallPrompt | null = null;
let installed = false;
let persisted = false;
const listeners = new Set<() => void>();
let current: Place | undefined;

const standalone = () =>
  matchMedia("(display-mode: standalone)").matches || matchMedia("(display-mode: fullscreen)").matches || ("standalone" in navigator && navigator.standalone === true);

function update() {
  current = place({ userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints, standalone: standalone(), persisted, installable: prompt !== null, installed });
  listeners.forEach((l) => l());
}

/** Follows where the data is, and asks the browser to keep it for good, which it may grant now or
 * never: by the app page's entry, before the app's first render. */
export async function watch() {
  update();
  addEventListener("beforeinstallprompt", (e) => {
    // Shown when the user asks for it.
    e.preventDefault();
    prompt = e;
    update();
  });
  // Also when installed from the browser's menu.
  addEventListener("appinstalled", () => {
    prompt = null;
    installed = true;
    update();
  });
  matchMedia("(display-mode: standalone)").addEventListener("change", update);
  persisted = await navigator.storage.persist();
  update();
}

export const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const where = () => current!;

/** Shows the browser's install prompt. */
export async function install() {
  const { outcome } = await prompt!.prompt();
  // A prompt is shown once.
  prompt = null;
  installed = outcome === "accepted";
  update();
}

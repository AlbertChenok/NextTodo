// Where the app page's data is kept, and whether it stays there (docs/local/web.md#放在可靠的地方): the
// browser may clear what a page keeps, unless it is opened from the home screen, or the browser keeps
// it for good.

/** How to add the page to the home screen (docs/local/web.md#添加到主屏幕): first out of an app's browser
 * into the system's; the browser's own install prompt, or from where it put the page once accepted; the
 * steps of Safari or another browser on an iPhone or iPad, of Huawei's or another browser on HarmonyOS,
 * of Edge, Samsung Internet, Firefox or another browser on Android; on a computer, the browser's menu. */
export type Way = "inApp" | "install" | "installed" | "ios" | "iosOther" | "huawei" | "harmony" | "edge" | "samsung" | "firefox" | "android" | "menu";

/** A phone's or a tablet's, by the system. */
export type System = "ios" | "harmony" | "android";

export interface Place {
  reliable: boolean;
  /** On an iPhone or iPad, from the home screen: the data is not Safari's. */
  iosHome: boolean;
  /** Null on a computer. */
  system: System | null;
  /** On a phone or tablet, opened in a browser rather than from the home screen: better added there. */
  addable: boolean;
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

/** The browsers of WeChat (and WeCom), QQ (not QQ Browser's `MQQBrowser`), DingTalk, Feishu, Weibo,
 * Douyin, Xiaohongshu and Alipay. */
const IN_APP = /MicroMessenger|\bQQ\/|DingTalk|\bLark\/|Feishu|Weibo|aweme|xhsdiscover|AlipayClient/;

function systemOf({ userAgent, maxTouchPoints }: Seen): System | null {
  // iPadOS says it is a Mac, one with a touch screen.
  if (/iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) return "ios";
  // Before Android, which HarmonyOS may also name.
  if (/OpenHarmony/.test(userAgent)) return "harmony";
  return /Android/.test(userAgent) ? "android" : null;
}

function stepsOf(ua: string, system: System | null): Way {
  switch (system) {
    case "ios":
      return /Version\/.*Safari\//.test(ua) && !/EdgiOS|CriOS|FxiOS/.test(ua) ? "ios" : "iosOther";
    case "harmony":
      return /HuaweiBrowser\//.test(ua) ? "huawei" : "harmony";
    case "android":
      return /EdgA\//.test(ua) ? "edge" : /SamsungBrowser\//.test(ua) ? "samsung" : /Firefox\//.test(ua) ? "firefox" : "android";
    case null:
      return "menu";
  }
}

export function place(seen: Seen): Place {
  const system = systemOf(seen);
  const inApp = IN_APP.test(seen.userAgent);
  // Safari keeps no data for good: what the home screen's page keeps is its own.
  const reliable = seen.standalone || (seen.persisted && system !== "ios" && !inApp);
  const way = inApp ? "inApp" : seen.installed ? "installed" : seen.installable ? "install" : stepsOf(seen.userAgent, system);
  return { reliable, iosHome: system === "ios" && seen.standalone, system, addable: system !== null && !seen.standalone, way };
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

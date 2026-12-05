// Light, dark, or following the system; and the accent colour (docs/ui.md#颜色), which goes with the
// account (`prefs.ts`). Switching cross-fades the whole page instead of letting every element run its
// own transition.

import { SystemBars, SystemBarsStyle } from "@capacitor/core";
import { useSyncExternalStore } from "react";
import { app } from "./api/http";
import { type Accent, accentOf, colors, hueOf } from "./domain/accent";
import { type Hex, parseHex } from "./domain/color";
import { onKept } from "./kept";
import { ACCENT } from "./prefs";
import { NextTodo, inCard } from "./mobile";

export type Theme = "system" | "light" | "dark";

const KEY = "nexttodo.theme";
const dark = matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set<() => void>();

const theme = (): Theme => (localStorage.getItem(KEY) as Theme | null) ?? "system";
export const accent = (): Accent => accentOf(localStorage.getItem(ACCENT));
export const isDark = () => theme() === "dark" || (theme() === "system" && dark.matches);

/** Where a colour of the user's own starts, to change a little: the primary the page shows now. */
export function startOwn(): Hex {
  const primary = getComputedStyle(document.documentElement).getPropertyValue("--primary");
  const hex = parseHex(primary);
  if (!hex) throw new Error(`--primary is not a colour: ${primary}`);
  return hex;
}

/** The colours put on the page for the accent, to take off for another; at first the surface put there
 * before the first paint, by index.html. */
let applied = ["--surface"];

export function applyTheme() {
  const root = document.documentElement;
  const a = accent();
  const made = a === "emerald" ? {} : colors(hueOf(a), isDark());
  root.dataset.theme = isDark() ? "dark" : "light";
  for (const name of applied) root.style.removeProperty(name);
  for (const [name, value] of Object.entries(made)) root.style.setProperty(name, value);
  applied = Object.keys(made);
  // Older engines keep the space before a custom property's value.
  const surface = getComputedStyle(root).getPropertyValue("--surface").trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", surface);
  // For index.html to paint the next load with, in either: the other as the accent makes it, or for the
  // default, whose are the CSS's, none until it is shown.
  const other = isDark() ? "light" : "dark";
  localStorage.setItem(`nexttodo.surface.${root.dataset.theme}`, surface);
  if (a === "emerald") localStorage.removeItem(`nexttodo.surface.${other}`);
  else localStorage.setItem(`nexttodo.surface.${other}`, colors(hueOf(a), !isDark())["--surface"]);
  // Left alone, the apps color the status bar's icons by the system's appearance, not the page's.
  if (app === "ios") void SystemBars.setStyle({ style: isDark() ? SystemBarsStyle.Dark : SystemBarsStyle.Light });
  // The quick add card leaves the bars to the app it is over.
  else if (app === "android" && !inCard) void NextTodo.setSystemBars({ color: surface, dark: isDark() });
}

// Skipped, on a hidden page (the menu bar's panel as it opens) or as the next one starts, the
// cross-fade still makes the change, only at once.
const crossFade = (change: () => void) => {
  if (!document.startViewTransition) return change();
  document.startViewTransition(change).ready.catch((e: unknown) => {
    if (!(e instanceof DOMException)) throw e;
  });
};

const changed = () => {
  applyTheme();
  for (const l of listeners) l();
};

// Kept at once, in the order chosen; the cross-fade only shows it, as it is by then.
export function setTheme(t: Theme) {
  localStorage.setItem(KEY, t);
  crossFade(changed);
}
/** A colour of the user's own as it is being picked: shown at once, not cross-faded, and kept in the
 * account once the user lets go of it. */
export function tuneAccent(color: Hex) {
  localStorage.setItem(ACCENT, color);
  changed();
}

dark.addEventListener("change", () => crossFade(changed));
// Switched in another tab, the desktop app's other window, or, the accent, on another device.
onKept((key) => (key === null || key === KEY || key === ACCENT) && crossFade(changed));

/** Calls `l` each time the theme or the accent changes; returns how to stop. */
export const onThemeChange = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export const useTheme = () => useSyncExternalStore(onThemeChange, theme);
export const useAccent = () => useSyncExternalStore(onThemeChange, accent);
export const useDark = () => useSyncExternalStore(onThemeChange, isDark);

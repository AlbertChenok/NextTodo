// The phone apps' icon (docs/ui.md#换图标): an accent's colour on a deep tile or a white one, or the
// accent's own, following it. The icon on the home screen is the system's to know; only following is kept
// here, on this device.

import { App } from "@capacitor/app";
import { app } from "./api/http";
import { nearestPreset } from "./domain/accent";
import { type AppIcon, type IconBase, NextTodo } from "./mobile";
import { accent, onThemeChange } from "./theme";

const KEY = "nexttodo.app-icon";
/** How long the accent stays before the icon follows it on iOS: a colour of the user's own being dragged
 * changes it many times, and each change of icon comes with the system's alert. */
const SETTLE_MS = 1000;

/** The tile the icon keeps as it follows the accent; none when it does not. */
export const following = () => localStorage.getItem(KEY) as IconBase | null;

/** Follows the accent from now on with the icon on `base`, or with none, no longer. */
export const follow = (base: IconBase | null) => (base ? localStorage.setItem(KEY, base) : localStorage.removeItem(KEY));

export const baseOf = (icon: AppIcon): IconBase => (icon.endsWith("-white") ? "white" : "dark");

/** Has the icon follow the accent, should it: now, and as the accent changes. Android only notes the icon,
 * to change it as the app is left, so at once. iOS changes it there and then, only while the app is active,
 * not behind an alert or on its way out: once the accent rests, and what changed meanwhile as the app is
 * active again. */
export function followAccent() {
  let active = app !== "ios";
  const update = () => {
    const base = following();
    if (active && base) void NextTodo.setAppIcon({ icon: `${nearestPreset(accent())}-${base}` });
  };
  if (app !== "ios") {
    update();
    onThemeChange(update);
    return;
  }
  const now = ({ isActive }: { isActive: boolean }) => {
    active = isActive;
    update();
  };
  void App.addListener("appStateChange", now);
  void App.getState().then(now);
  let settling: number | undefined;
  onThemeChange(() => {
    clearTimeout(settling);
    settling = window.setTimeout(update, SETTLE_MS);
  });
}

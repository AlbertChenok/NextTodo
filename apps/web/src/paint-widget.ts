// The desktop widget's colours on its page (docs/desktop.md#桌面小组件), worked out as the Android widgets'
// from its look (widget.ts) and the theme.

import { nativePalettes, widgetColors } from "./domain/widget-look";
import { accent, isDark, onThemeChange } from "./theme";
import { desktopLook, onLook } from "./widget";

/** In the widget: its colours on the page, for styles/desktop.css, as chosen and as the theme is light or dark;
 * again whenever either changes. */
export function paintWidget() {
  const paint = () => {
    const c = widgetColors(desktopLook(), isDark(), nativePalettes(accent()));
    const root = document.documentElement.style;
    root.setProperty("--w-bg", c.background);
    root.setProperty("--w-text", c.text);
    root.setProperty("--w-secondary", c.secondary);
    root.setProperty("--w-done", c.done);
    root.setProperty("--w-divider", c.divider);
    root.setProperty("--w-primary", c.primary);
    root.setProperty("--w-on-primary", c.onPrimary);
    root.setProperty("--w-overdue", c.overdue);
    root.setProperty("--w-today", c.today);
    root.setProperty("--w-surface", c.surface);
    document.documentElement.dataset.wTone = c.tone;
    root.setProperty("--w-primary-container", c.primaryContainer);
    root.setProperty("--w-on-primary-container", c.onPrimaryContainer);
    root.setProperty("--w-error-container", c.errorContainer);
  };
  paint();
  onLook(paint);
  onThemeChange(paint);
}

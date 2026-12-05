// How the Android widgets look (docs/android/widgets.md#小组件的设置), and the colours they are drawn in, worked
// out as the widgets' `Colors` (apps/android/.../widget/Look.kt) does, for the settings' preview; the
// desktop widget takes its colours from the same (docs/desktop.md#桌面小组件).

import { type Accent, hueOf, tones } from "./accent";
import { type Hex, luminance, parseHex, rgbOf } from "./color";

export type WidgetTextSize = "small" | "standard" | "large";

/** The “一周” widget's days: today and the six after, or this week, from the day weeks start on. */
export type WidgetWeek = "today" | "week";

/** Whether tasks have a line with their folder: as the widget's size and the folders' colours have it
 * (Android only), always, or never. */
export type WidgetFolders = "auto" | "show" | "hide";

/** Due dates as the app's “倒数日” has them, or always as a date or the days left. */
export type WidgetDue = "follow" | "date" | "countdown";

/** A colour is `white`, `black` or `#rrggbb`. */
export interface WidgetLook {
  /** `system`, or a colour. */
  background: string;
  /** The background's, 0–100. */
  opacity: number;
  /** `auto`, or a colour. */
  text: string;
  /** What the header has. */
  title: boolean;
  refresh: boolean;
  add: boolean;
  size: WidgetTextSize;
  week: WidgetWeek;
  folders: WidgetFolders;
  due: WidgetDue;
}

/** The colours the native parts take, light and dark (`Palette.kt`): the widgets, and on Android the
 * reminder card. Emerald's are the page's, tuned by hand as there. */
const EMERALD = {
  light: {
    primary: "#1B6B51",
    onPrimary: "#FFFFFF",
    primaryContainer: "#A6F2D1",
    onPrimaryContainer: "#002116",
    secondaryContainer: "#CEE9DB",
    onSecondaryContainer: "#082016",
    surface: "#F5FBF6",
    group: "#FFFFFF",
    surfaceContainer: "#E9EFEA",
    surfaceHigh: "#E4EAE5",
    surfaceHighest: "#DEE4DF",
    onSurface: "#171D1A",
    onSurfaceVariant: "#404944",
    outline: "#707973",
    rail: "#BFC9C2",
    segOn: "#FFFFFF",
    error: "#BA1A1A",
    errorContainer: "#FFDAD6",
    warn: "#8A5100",
    onWarn: "#FFFFFF",
    divider: "#DDE4DF",
  },
  dark: {
    primary: "#8BD6B6",
    onPrimary: "#003827",
    primaryContainer: "#00513B",
    onPrimaryContainer: "#A6F2D1",
    secondaryContainer: "#334B40",
    onSecondaryContainer: "#CEE9DB",
    surface: "#0F1512",
    group: "#1B211E",
    surfaceContainer: "#222825",
    surfaceHigh: "#2A302D",
    surfaceHighest: "#343A37",
    onSurface: "#DEE4DF",
    onSurfaceVariant: "#BFC9C2",
    outline: "#89938D",
    rail: "#56605A",
    segOn: "#3A413D",
    error: "#FFB4AB",
    errorContainer: "#93000A",
    warn: "#FFB870",
    onWarn: "#4A2800",
    divider: "#2A302D",
  },
} satisfies Record<string, Record<string, Hex>>;

type NativePalette = Record<keyof typeof EMERALD.light, Hex>;
export type NativePalettes = { light: NativePalette; dark: NativePalette };

/** The native parts' colours for accent `a`: made as the page's are, with what all accents share, the
 * groups white in light say, as emerald has it; the widgets' divider, fainter than the page's lines,
 * the tone of surface-highest in light and of surface-high in dark, as emerald's nearly is. */
export function nativePalettes(a: Accent): NativePalettes {
  if (a === "emerald") return EMERALD;
  const { light, dark } = tones(hueOf(a));
  const shared = (t: typeof light | typeof dark) => ({
    primary: t["--primary"],
    primaryContainer: t["--primary-container"],
    onPrimaryContainer: t["--on-primary-container"],
    secondaryContainer: t["--secondary-container"],
    onSecondaryContainer: t["--on-secondary-container"],
    surface: t["--surface"],
    surfaceContainer: t["--surface-container"],
    surfaceHigh: t["--surface-high"],
    surfaceHighest: t["--surface-highest"],
    onSurface: t["--on-surface"],
    onSurfaceVariant: t["--on-surface-variant"],
    outline: t["--outline"],
    rail: t["--rail"],
  });
  return {
    light: { ...EMERALD.light, ...shared(light), divider: light["--surface-highest"] },
    dark: { ...EMERALD.dark, ...shared(dark), onPrimary: dark["--on-primary"], group: dark["--group-bg"], segOn: dark["--seg-on"], divider: dark["--surface-high"] },
  };
}


const colorOf = (s: string): Hex => (s === "white" ? "#ffffff" : s === "black" ? "#000000" : parseHex(s)!);

/** Whether dark text reads better on `c` than light: it is nearer white than black by contrast. */
const light = (c: Hex) => luminance(c) > 0.179;

const alpha = (c: Hex, a: number) => `rgb(${rgbOf(c).join(" ")} / ${a})`;

/** The colours the widgets are drawn in as `look` has them, the system `dark` or not: the text and the
 * marks those of the palette that go on a light background or on a dark one; one's own text colour,
 * fainter for what is less to the fore. */
export function widgetColors(look: Pick<WidgetLook, "background" | "opacity" | "text">, dark: boolean, palettes: NativePalettes) {
  const system = palettes[dark ? "dark" : "light"];
  const ground = look.background === "system" ? system.surface : colorOf(look.background);
  const own = look.text === "auto" ? null : colorOf(look.text);
  const tone = own
    ? palettes[light(own) ? "dark" : "light"]
    : // Mostly the wallpaper shows through, light or dark no one knows: as the system is.
      look.background === "system" || look.opacity < 50
      ? system
      : palettes[light(ground) ? "light" : "dark"];
  const faint = (a: number, c: Hex) => (own ? alpha(own, a) : c);
  return {
    background: alpha(ground, look.opacity / 100),
    text: own ?? tone.onSurface,
    secondary: faint(0.7, tone.onSurfaceVariant),
    done: faint(0.5, tone.outline),
    divider: faint(0.15, tone.divider),
    primary: tone.primary,
    onPrimary: tone.onPrimary,
    overdue: tone.error,
    today: tone.warn,
    /** The time grid's blocks of what can be done and what is overdue: solid, the wallpaper under. */
    primaryContainer: tone.primaryContainer,
    onPrimaryContainer: tone.onPrimaryContainer,
    errorContainer: tone.errorContainer,
    /** Under the text where the desktop widget can't be see-through: a row as it is swiped. */
    surface: tone.surface,
    /** Which of the accent's palettes those are of: the folders' colours of tasks go by it too. */
    tone: tone === palettes.dark ? ("dark" as const) : ("light" as const),
  };
}

// The accent colours (docs/ui.md#颜色): the presets, and the colours made from a hue as Material 3's
// Tonal Spot makes them, for the page (`theme.ts`) and the native parts' palette (`widget-look.ts`).

import { Hct, TonalPalette, argbFromHex, blueFromArgb, greenFromArgb, redFromArgb } from "@material/material-color-utilities";
import { type Hex, hexOfArgb as hex, parseHex } from "./color";

/** An accent's HCT hue; none for gray, whose colours have no chroma. */
type Hue = number | null;
/** The accents besides the default, emerald, by their hue, in the order they are offered; also the app
 * icon's colours (`scripts/icons.js`). */
export const PRESETS = { lime: 120, cyan: 210, blue: 260, indigo: 285, purple: 310, pink: 350, gray: null } as const satisfies Record<string, Hue>;
/** Emerald's hue, that of its hand-tuned primary, for what is made from a hue all the same: the app icon on
 * white, the preset nearest a colour of the user's own. */
export const EMERALD_HUE = 169;
export type Preset = keyof typeof PRESETS;
/** The default, emerald, is the colours `:root` has; the others are made from a hue: a preset's, or
 * that of a colour of the user's own, which makes gray when it has next to no chroma. */
export type Accent = "emerald" | Preset | Hex;

export const isPreset = (a: string): a is Preset => Object.hasOwn(PRESETS, a);

/** An accent as kept: anything else, written by a version to come say, is the default. */
export const accentOf = (kept: string | null | undefined): Accent => (!kept ? "emerald" : isPreset(kept) ? kept : (parseHex(kept) ?? "emerald"));

export function hueOf(a: Preset | Hex): Hue {
  if (isPreset(a)) return PRESETS[a];
  const hct = Hct.fromInt(argbFromHex(a));
  return hct.chroma < 8 ? null : hct.hue;
}

const rgba = (argb: number, alpha: number) => `rgba(${redFromArgb(argb)}, ${greenFromArgb(argb)}, ${blueFromArgb(argb)}, ${alpha})`;

/** The chromas of the primary palette, the secondary, the neutral and the neutral variant. */
const CHROMAS = [36, 16, 6, 8];
const primaryTone = (dark: boolean) => (dark ? 80 : 40);
const palette = (hue: Hue, chroma: number) => TonalPalette.fromHueAndChroma(hue ?? 0, hue === null ? 0 : chroma);

/** The colours of the accent of `hue`, as Material 3's Tonal Spot makes them, at the tones emerald's
 * are; what all accents share, such as white groups in the light theme, is left to `:root`. */
export function tones(hue: Hue) {
  const [p, s, n, v] = CHROMAS.map((chroma) => palette(hue, chroma));
  const at = (palette: TonalPalette, tone: number) => hex(palette.tone(tone));
  return {
    dark: {
      "--primary": at(p, primaryTone(true)),
      "--on-primary": at(p, 20),
      "--primary-container": at(p, 30),
      "--on-primary-container": at(p, 90),
      "--secondary-container": at(s, 30),
      "--on-secondary-container": at(s, 90),
      "--surface": at(n, 6),
      "--group-bg": at(n, 12),
      "--surface-low": at(n, 10),
      "--surface-container": at(n, 15.5),
      "--surface-high": at(n, 19),
      "--surface-highest": at(n, 24),
      "--seg-on": at(n, 26.5),
      "--on-surface": at(n, 90),
      "--on-surface-variant": at(v, 80),
      "--outline": at(v, 60),
      "--outline-variant": at(v, 30),
      "--rail": at(v, 40),
      "--inverse-surface": at(n, 90),
      "--inverse-on-surface": at(n, 20),
      "--inverse-primary": at(p, 40),
    },
    light: {
      "--primary": at(p, primaryTone(false)),
      "--primary-container": at(p, 90),
      "--on-primary-container": at(p, 10),
      "--secondary-container": at(s, 90),
      "--on-secondary-container": at(s, 10),
      "--surface": at(n, 98),
      "--surface-low": at(n, 96),
      "--surface-container": at(n, 94),
      "--surface-high": at(n, 92),
      "--surface-highest": at(n, 90),
      "--on-surface": at(n, 10),
      "--on-surface-variant": at(v, 30),
      "--outline": at(v, 50),
      "--outline-variant": at(v, 80),
      "--rail": at(v, 80),
      "--inverse-surface": at(n, 20),
      "--inverse-on-surface": at(n, 95),
      "--inverse-primary": at(p, 80),
    },
  };
}

/** `tones`, with the bars', the press's and the shadows' colours, as the page takes them. */
export function colors(hue: Hue, dark: boolean): Record<string, string> {
  const n = palette(hue, CHROMAS[2]);
  const on = n.tone(dark ? 90 : 10);
  if (dark) return { ...tones(hue).dark, "--bar-bg": rgba(n.tone(6), 0.78), "--press": rgba(on, 0.08) };
  return {
    ...tones(hue).light,
    "--bar-bg": rgba(n.tone(98), 0.8),
    "--press": rgba(on, 0.06),
    "--shadow-1": `0 1px 2px ${rgba(on, 0.08)}, 0 1px 3px ${rgba(on, 0.06)}`,
    "--shadow-3": `0 4px 8px ${rgba(on, 0.1)}, 0 2px 3px ${rgba(on, 0.08)}`,
  };
}

/** The preset `a` is, or for a colour of the user's own, the one of the nearest hue, emerald among them;
 * gray for one with next to no chroma. */
export function nearestPreset(a: Accent): "emerald" | Preset {
  if (a === "emerald" || isPreset(a)) return a;
  const hue = hueOf(a);
  if (hue === null) return "gray";
  const away = (p: "emerald" | Preset) => {
    const h = p === "emerald" ? EMERALD_HUE : PRESETS[p];
    return h === null ? Infinity : Math.min(Math.abs(h - hue), 360 - Math.abs(h - hue));
  };
  return Object.keys(PRESETS).filter(isPreset).reduce<"emerald" | Preset>((nearest, p) => (away(p) < away(nearest) ? p : nearest), "emerald");
}

/** `a`'s primary colour, as its swatch shows it. */
export const primaryOf = (a: Preset | Hex, dark: boolean) => hex(palette(hueOf(a), CHROMAS[0]).tone(primaryTone(dark)));

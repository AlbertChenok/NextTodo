// What gives an element a folder's colour (docs/ui.md#文件夹的颜色和图标) as CSS variables, `.fc` in
// lists.css choosing those of the theme.

import { Hct, TonalPalette, argbFromHex, hexFromArgb } from "@material/material-color-utilities";
import type { CSSProperties } from "react";
import { type Hex, roles } from "../domain/color";

export type Tint = { className: string; style?: CSSProperties };

/** What gives an element of `className` the colour `hex` as `--fc-*`, its look as is for none. */
export function tint(className: string, hex: Hex | null): Tint {
  if (!hex) return { className };
  const r = roles(hex);
  return { className: `${className} fc`, style: { "--fc-light": r.light, "--fc-dark": r.dark, "--fc-on": r.on } };
}

/** What gives a block of `className`, as the calendar draws a task, the colour `hex` as `--tc-*`: the
 * tones primary-container and the text on it have, of its hue and, up to 48, its chroma. */
export function blockTint(className: string, hex: Hex | null): Tint {
  if (!hex) return { className };
  const hct = Hct.fromInt(argbFromHex(hex));
  const p = TonalPalette.fromHueAndChroma(hct.hue, Math.min(hct.chroma, 48));
  const at = (tone: number) => hexFromArgb(p.tone(tone));
  const style = { "--tc-l": at(90), "--tc-on-l": at(10), "--tc-text-l": at(40), "--tc-d": at(30), "--tc-on-d": at(90), "--tc-text-d": at(80) };
  return { className: `${className} fc`, style };
}

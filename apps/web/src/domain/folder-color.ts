// The colours folders can have (docs/ui.md#文件夹的颜色和图标), and the one tasks in a folder take
// (docs/ui.md#事项的颜色).

import { Hct, TonalPalette, argbFromHex } from "@material/material-color-utilities";
import type { ColorPreset } from "../api/types/ColorPreset";
import type { FolderId } from "../api/types/FolderId";
import type { Board } from "./board";
import { type Hex, hexOfArgb, parseHex } from "./color";

/** Where a colour of one's own starts from, when the folder has none to start from. */
export const BLUE: Hex = "#2071f3";

/** In the order the dialog lists them. */
export const FOLDER_COLORS: [ColorPreset, string, Hex][] = [
  ["red", "红", "#f52027"],
  ["orange", "橙", "#fb7c05"],
  ["amber", "琥珀", "#f1a201"],
  ["yellow", "黄", "#e5d513"],
  ["lime", "草绿", "#96d507"],
  ["green", "绿", "#05b047"],
  ["teal", "青绿", "#0eb09e"],
  ["cyan", "青", "#03b5e4"],
  ["blue", "蓝", BLUE],
  ["indigo", "靛蓝", "#5e44e6"],
  ["purple", "紫", "#a23de4"],
  ["pink", "粉", "#f43d99"],
  ["brown", "棕", "#8c5c3a"],
  ["gray", "灰", "#868686"],
];

const PRESET_HEX = new Map<string, Hex>(FOLDER_COLORS.map(([key, , hex]) => [key, hex]));

/** The colour `color` is, as `#rrggbb`: none for a preset of a newer version than this. */
export const hexOfColor = (color: string) => PRESET_HEX.get(color) ?? (color.startsWith("#") ? parseHex(color) : null);

/** The colour tasks in folder `f` take: the nearest one chosen, up from it. */
export function folderColor(board: Board, f: FolderId | null): Hex | null {
  for (let id = f; id; ) {
    const folder = board.folder(id);
    const hex = folder?.color && hexOfColor(folder.color);
    if (hex) return hex;
    id = folder?.parent_id ?? null;
  }
  return null;
}

/** The colours a block in the calendar of a task in colour `hex` takes, light and dark: the tones
 * primary-container and the text on it have, and that of a later time's text, of its hue and, up to 48,
 * its chroma. */
export function blockTones(hex: Hex) {
  const hct = Hct.fromInt(argbFromHex(hex));
  const p = TonalPalette.fromHueAndChroma(hct.hue, Math.min(hct.chroma, 48));
  const at = (tone: number) => hexOfArgb(p.tone(tone));
  return { light: at(90), onLight: at(10), textLight: at(40), dark: at(30), onDark: at(90), textDark: at(80) };
}

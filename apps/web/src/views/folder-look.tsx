// A folder's colour, a preset or one of the user's own, and its icon, a preset, shown on its icon and,
// as the settings have it, on its tasks' marks (docs/ui.md#文件夹的颜色和图标); and the dialog that
// chooses them.

import {
  Baby,
  Bike,
  BookOpen,
  Briefcase,
  Calculator,
  Camera,
  Car,
  Code,
  Coffee,
  Dumbbell,
  FileText,
  Flag,
  FlaskConical,
  Folder as FolderDefault,
  FolderRoot,
  FolderUsers,
  Gamepad2,
  Gift,
  GraduationCap,
  Heart,
  HeartPulse,
  House,
  Laptop,
  Leaf,
  Lightbulb,
  type LucideIcon,
  MapPin,
  Music,
  Palette,
  PawPrint,
  PenLine,
  PiggyBank,
  Pill,
  Plane,
  Rocket,
  Shirt,
  ShoppingCart,
  Star,
  Target,
  Trophy,
  Users,
  Utensils,
  Wallet,
  Wrench,
} from "lucide-react";
import { useState } from "react";
import type { Folder } from "../api/types/Folder";
import type { FolderColor } from "../api/types/FolderColor";
import type { FolderIcon } from "../api/types/FolderIcon";
import type { FolderId } from "../api/types/FolderId";
import type { Task } from "../api/types/Task";
import type { Board } from "../domain/board";
import { type Hex, parseHex, roles } from "../domain/color";
import { BLUE, FOLDER_COLORS, folderColor, hexOfColor } from "../domain/folder-color";
import { useCommit, usePrefs, useUndo, useView } from "../session";
import { Modal, useFeedback } from "../ui/feedback";
import { ColorPicker } from "../ui/color-picker";
import { Swatch } from "../ui/controls";
import { Icon } from "../ui/icons";
import { tint } from "../ui/tint";
import { tr } from "../i18n";

/** The user's own colour, if `color` is one. */
const ownColor = (color: FolderColor | null) => (color?.startsWith("#") ? parseHex(color) : null);

const ICONS: [FolderIcon, LucideIcon, string][] = [
  ["briefcase", Briefcase, tr("公文包")],
  ["graduation-cap", GraduationCap, tr("学士帽")],
  ["book", BookOpen, tr("书")],
  ["pen", PenLine, tr("笔")],
  ["file", FileText, tr("文档")],
  ["laptop", Laptop, tr("笔记本电脑")],
  ["code", Code, tr("代码")],
  ["flask", FlaskConical, tr("烧瓶")],
  ["calculator", Calculator, tr("计算器")],
  ["lightbulb", Lightbulb, tr("灯泡")],
  ["target", Target, tr("靶心")],
  ["house", House, tr("房子")],
  ["cart", ShoppingCart, tr("购物车")],
  ["utensils", Utensils, tr("餐具")],
  ["coffee", Coffee, tr("咖啡")],
  ["shirt", Shirt, tr("衣服")],
  ["baby", Baby, tr("婴儿")],
  ["paw", PawPrint, tr("爪印")],
  ["heart", Heart, tr("心")],
  ["gift", Gift, tr("礼物")],
  ["dumbbell", Dumbbell, tr("哑铃")],
  ["bike", Bike, tr("自行车")],
  ["heart-pulse", HeartPulse, tr("心跳")],
  ["pill", Pill, tr("药丸")],
  ["wallet", Wallet, tr("钱包")],
  ["piggy-bank", PiggyBank, tr("存钱罐")],
  ["plane", Plane, tr("飞机")],
  ["car", Car, tr("汽车")],
  ["map-pin", MapPin, tr("地点")],
  ["music", Music, tr("音乐")],
  ["camera", Camera, tr("相机")],
  ["palette", Palette, tr("调色板")],
  ["gamepad", Gamepad2, tr("游戏手柄")],
  ["star", Star, tr("星")],
  ["flag", Flag, tr("旗")],
  ["rocket", Rocket, tr("火箭")],
  ["trophy", Trophy, tr("奖杯")],
  ["wrench", Wrench, tr("扳手")],
  ["leaf", Leaf, tr("叶子")],
  ["users", Users, tr("人群")],
];

const GLYPHS = new Map(ICONS.map(([key, icon]) => [key, icon]));

/** The icon of a folder that looks as `look` says, `shared` with others or not. */
const glyph = (look: Pick<Folder, "icon">, shared: boolean): LucideIcon =>
  (look.icon && GLYPHS.get(look.icon)) || (shared ? FolderUsers : FolderDefault);

/** The colour of a task's marks (docs/ui.md#事项的颜色): its folder's, unless the settings say not, or
 * the theme's. */
export function useTaskColor(): (t: Task) => Hex | null {
  const { board } = useView();
  const on = usePrefs().task_colors !== false;
  return (t) => (on ? folderColor(board, t.folder_id) : null);
}

/** What gives an element of `className` folder `f`'s colour. */
const folderTint = (board: Board, f: FolderId | null, className: string) => {
  const color = f ? board.folder(f)?.color : null;
  return tint(className, color ? hexOfColor(color) : null);
};

/** The icon folder `f` shows: the one chosen, else a folder, with two people when it is shared; the
 * root's own. */
const folderIcon = (board: Board, f: FolderId | null): LucideIcon => {
  if (!f) return FolderRoot;
  const folder = board.folder(f);
  return folder ? glyph(folder, board.sharedRoot(f) === f) : FolderDefault;
};

/** Whether folder `f` has a colour or icon chosen. */
export const styled = (board: Board, f: FolderId | null): boolean => {
  const folder = f ? board.folder(f) : undefined;
  return !!((folder?.color && hexOfColor(folder.color)) || folder?.icon);
};

/** Folder `f`'s icon in its colour, or the root's. */
export function FolderGlyph({ board, id, size = 18, className = "" }: { board: Board; id: FolderId | null; size?: number; className?: string }) {
  return (
    <span {...folderTint(board, id, `folder-glyph${className && ` ${className}`}`)}>
      <Icon of={folderIcon(board, id)} size={size} />
    </span>
  );
}

/** A colour or an icon a folder had, by its code, drawn and named, as the change log shows it: one of
 * the user's own colours by its `#rrggbb`. A newer server's that this version doesn't know shows by its
 * code. */
export function LookValue({ field, code }: { field: "color" | "icon"; code: string }) {
  if (field === "color") {
    const hex = hexOfColor(code);
    return (
      <span className="look-value">
        {hex && <span {...tint("look-dot", hex)} />}
        {FOLDER_COLORS.find(([key]) => key === code)?.[1] ?? code}
      </span>
    );
  }
  const found = ICONS.find(([key]) => key === code);
  return (
    <span className="look-value">
      {found && <Icon of={found[1]} size={16} />}
      {found?.[2] ?? code}
    </span>
  );
}

/** The dialog choosing folder `f`'s colour and icon: one change, which can be undone. */
export function FolderLookDialog({ board, folder: f, onClose }: { board: Board; folder: Folder; onClose(): void }) {
  const commit = useCommit();
  const undo = useUndo();
  const { snack } = useFeedback();
  // Only what the user picks: the rest stays as it is by then, changed meanwhile on another device, say.
  const [picked, setPicked] = useState<{ color?: FolderColor | null; icon?: FolderIcon | null }>({});
  const color = picked.color === undefined ? f.color : picked.color;
  const icon = picked.icon === undefined ? f.icon : picked.icon;
  // One of a newer version than this shows as the default, as it does elsewhere.
  const hex = color && hexOfColor(color);
  const own = ownColor(color);
  const [picking, setPicking] = useState(false);
  const setColor = (c: FolderColor | null) => setPicked((p) => ({ ...p, color: c }));
  const setIcon = (i: FolderIcon | null) => setPicked((p) => ({ ...p, icon: i }));
  const shared = board.sharedRoot(f.id) === f.id;
  const save = () => {
    onClose();
    if (color === f.color && icon === f.icon) return;
    const r = commit([{ op: "folder.update", id: f.id, ...(color !== f.color && { color }), ...(icon !== f.icon && { icon }) }]);
    if (r) snack({ text: tr("已改“{{name}}”的颜色和图标", { name: f.name }), action: tr("撤销"), onAction: () => undo(r.id) });
  };
  const iconChoice = (value: FolderIcon | null, label: string, face: LucideIcon) => (
    <button key={String(value)} type="button" className="look-icon" aria-label={label} aria-pressed={value === icon} title={label} onClick={() => setIcon(value)}>
      <Icon of={face} />
    </button>
  );
  return (
    <Modal
      title={tr("颜色和图标")}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="text-btn" onClick={onClose}>
            {tr("取消")}
          </button>
          <button type="button" className="filled-btn" onClick={save}>
            {tr("保存")}
          </button>
        </>
      }
    >
      <div className="look-preview">
        <span {...tint("folder-glyph", hex)}>
          <Icon of={glyph({ icon }, shared)} size={28} />
        </span>
        <span className="truncate">{f.name}</span>
      </div>
      <h2 className="look-title">{tr("颜色")}</h2>
      <div className="color-choices">
        <Swatch label={tr("默认")} chosen={!hex} onChoose={() => (setColor(null), setPicking(false))} />
        {FOLDER_COLORS.map(([key, name, hex]) => (
          <Swatch key={key} label={name} color={hex} on={roles(hex).on} chosen={color === key} onChoose={() => (setColor(key), setPicking(false))} />
        ))}
        <Swatch
          label={tr("自定义")}
          color={own ?? undefined}
          on={own ? roles(own).on : undefined}
          rainbow
          chosen={own !== null}
          // From the colour there was, to change a little.
          onChoose={() => (own ? setPicking(!picking) : (setColor(hex || BLUE), setPicking(true)))}
        />
      </div>
      {/* Folded away, it keeps where it was dragged to: black or grey has no hue of its own. */}
      {own && (
        <div hidden={!picking}>
          <ColorPicker value={own} onChange={setColor} />
        </div>
      )}
      <h2 className="look-title">{tr("图标")}</h2>
      <div className="look-icons">
        {iconChoice(null, tr("默认"), shared ? FolderUsers : FolderDefault)}
        {ICONS.map(([key, face, name]) => iconChoice(key, name, face))}
      </div>
    </Modal>
  );
}

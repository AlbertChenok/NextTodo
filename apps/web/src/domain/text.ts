import { tr } from "../i18n";
// The same checks the server makes on text (`crates/core/src/model/`), so the app can say what is
// wrong before anything is sent. Each returns the cleaned value or an error message.

export type Checked = { ok: true; value: string } | { ok: false; error: string };

const length = (s: string) => [...s].length;

/** Control characters but line breaks and tabs, which the server refuses: dropped, as they can't be
 * seen to be taken out. Some chat apps, QQ on Android among them, copy them in place of emoji. */
const control = /[^\P{Cc}\n\r\t]/gu;

function line(s: string, what: string, max: number): Checked {
  // A tab on one line is a space: between cells pasted from a spreadsheet, say.
  const value = s.replace(control, "").replace(/\t/g, " ").trim();
  if (!value) return { ok: false, error: tr("{{what}}不能为空", { what }) };
  if (/[\n\r]/.test(value)) return { ok: false, error: tr("{{what}}不能换行", { what }) };
  if (length(value) > max) return { ok: false, error: tr("{{what}}不能超过 {{max}} 个字", { what, max }) };
  return { ok: true, value };
}

export const checkTitle = (s: string) => line(s, tr("标题"), 200);

/** Blanks, control characters and punctuation but `_` and `-` (docs/design/tags.md#标点). */
const stops = /[\p{White_Space}\p{Cc}!-,./:-@[-^`{-~\u3000-\u303f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65\u2010-\u2027\u00b7]/u;

/** Whether `c`, one character, may not be in a tag, and so ends one written in text. */
export const endsTag = (c: string) => stops.test(c);

/** Where something is written in a text, from `from` up to `to`, in UTF-16 units as a text field has it. */
export interface Span {
  from: number;
  to: number;
}

/** Where each of `chars`, the characters of a text, starts in it in UTF-16 units, and last where the
 * text ends. */
export function starts(chars: string[]): number[] {
  const at = [0];
  for (const c of chars) at.push(at[at.length - 1] + c.length);
  return at;
}

/** `text` without what `span` covers, nor the blanks before it, or at the start those after it: as a tag
 * goes (docs/design/tags.md#加标签). The rest of the text is where it was. */
export function without(text: string, { from, to }: Span): string {
  const before = text.slice(0, from).trimEnd();
  const after = text.slice(to);
  return before ? before + after : after.trimStart();
}

/** A tag, as `crates/core/src/model/mod.rs` checks it: given as `#早上`, it is `早上`. */
export function checkTag(s: string): Checked {
  const given = s.trim();
  const c = line(given.startsWith("#") ? given.slice(1) : given, tr("标签"), 20);
  if (!c.ok) return c;
  if ([...c.value].some(endsTag)) return { ok: false, error: tr("标签不能包含空格和标点") };
  if (/^[0-9]+$/.test(c.value)) return { ok: false, error: tr("标签不能全是数字") };
  return c;
}

/** The longest a folder name may be, in characters. */
export const MAX_NAME = 100;

export function checkFolderName(s: string): Checked {
  const c = line(s, tr("名称"), MAX_NAME);
  return c.ok && c.value.includes("/") ? { ok: false, error: tr("文件夹名称不能包含 /") } : c;
}

export function checkDescription(s: string): Checked {
  const value = s.replace(control, "");
  if (length(value) > 20_000) return { ok: false, error: tr("描述不能超过 20000 个字") };
  return { ok: true, value };
}

/** An attachment's name, which is the file's name when it is saved: not a path. */
export function checkFileName(s: string): Checked {
  const c = line(s, tr("名称"), 200);
  if (!c.ok) return c;
  if (/[/\\]/.test(c.value)) return { ok: false, error: tr("名称不能包含 / 或 \\") };
  if (c.value === "." || c.value === "..") return { ok: false, error: tr("名称不能是 . 或 ..") };
  return c;
}

/** Whether `s` says nothing once the checks have taken out what they take out. */
export const blank = (s: string) => !s.replace(control, "").trim();

/** Text for AI to organize: long and on many lines, as written; empty when the pictures attached say
 * it all, which its callers see to. */
export function checkJobText(s: string): Checked {
  const value = s.replace(control, "");
  if (length(value) > 10_000) return { ok: false, error: tr("内容不能超过 10000 个字") };
  return { ok: true, value };
}

/** The most quick instructions there may be: `MAX_TIDY_PROMPTS` in crates/core/src/model/prefs.rs. */
export const MAX_TIDY_PROMPTS = 50;

/** What the user calls one of their model configs. */
export const checkConfigName = (s: string) => line(s, tr("名字"), 20);

/** A quick instruction's name, on its chip. */
export const checkPromptName = (s: string) => line(s, tr("名字"), 20);

/** A saved filter's name, on its chip. */
export const checkFilterName = (s: string) => line(s, tr("名字"), 20);

/** As `TagGroup` in the core. */
export const checkTagGroup = (s: string) => line(s, tr("分组名"), 20);

/** What a quick instruction puts in the request for a tidying: as that may be, but not empty. */
export function checkPromptText(s: string): Checked {
  const c = checkJobText(s);
  return c.ok && !c.value.trim() ? { ok: false, error: tr("内容不能为空") } : c;
}

/** A note for AI organizing in a folder: empty clears it. */
export function checkNoteText(s: string): Checked {
  const value = s.replace(control, "").trim();
  if (length(value) > 2000) return { ok: false, error: tr("说明不能超过 2000 个字") };
  return { ok: true, value };
}

export const checkDisplayName = (s: string) => line(s, tr("显示名"), 50);

export const checkTokenName = (s: string) => line(s, tr("令牌名"), 50);
/** Empty for the name the device gave as it signed in. */
export const checkDeviceName = (s: string): Checked => (blank(s) ? { ok: true, value: "" } : line(s, tr("设备名称"), 100));
export const checkLinkName = (s: string) => line(s, tr("名字"), 50);

// Tags written in text as `#早上` (docs/design/tags.md#加标签): in what is typed in the quick add bar,
// and in what is searched for. A twin of `crates/core/src/tags.rs`; both are checked against
// `fixtures/tags.json`.

import type { FolderColor } from "../api/types/FolderColor";
import type { Tag } from "../api/types/Tag";
import type { TagGroup } from "../api/types/TagGroup";
import type { TagStyle } from "../api/types/TagStyle";
import type { Task } from "../api/types/Task";
import { cmp, matches } from "./board";
import { type Span, checkTag, endsTag, starts, without } from "./text";

/** The most tags a task may have, as `MAX_TAGS` in the core. */
export const MAX_TAGS = 10;

/** The most tags given a color or mark, as `MAX_TAG_STYLES` in the core. */
export const MAX_TAG_STYLES = 200;

const byName = new Intl.Collator("zh-CN").compare;

const blank = (c: string | undefined) => c !== undefined && /\p{White_Space}/u.test(c);

/** `text` without the tags written in it, trimmed, and those tags, each once, in order. A tag goes
 * with the blanks before it, or at the start those after it; a `#` after anything but a blank, or
 * before what is no tag, stays. */
export function takeTags(text: string): [string, Tag[]] {
  const found = tagsIn(text);
  return [found.reduceRight(without, text).trim(), [...new Set(found.map((s) => s.tag))]];
}

/** Where tags are written in `text`, and which: after a blank or at the start, a `#` and up to a blank
 * or a stop, if that makes a tag. */
export function tagsIn(text: string): (Span & { tag: Tag })[] {
  const chars = [...text];
  const at = starts(chars);
  const found: (Span & { tag: Tag })[] = [];
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] !== "#" || (i > 0 && !blank(chars[i - 1]))) continue;
    let end = i + 1;
    while (end < chars.length && !endsTag(chars[end])) end++;
    const tag = checkTag(chars.slice(i + 1, end).join(""));
    if (!tag.ok) continue;
    found.push({ from: at[i], to: at[end], tag: tag.value });
    i = end - 1;
  }
  return found;
}

/** The tag being written in `text` where the caret is, at `caret`, to complete: where its `#` is and what
 * follows it, which a tag may have and ends there. */
export function tagAt(text: string, caret: number): { at: number; typed: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf("#");
  if (at < 0 || (at > 0 && !blank(before[at - 1]))) return null;
  const typed = before.slice(at + 1);
  const next = text[caret];
  return [...typed].some(endsTag) || (next !== undefined && !endsTag(next)) ? null : { at, typed };
}

/** What a search looks for (docs/design/tags.md#搜索): tasks with each of the tags written in it as
 * `#早上`, whose title or description has the rest, any case. */
export function searching(query: string): { tags: Tag[]; text: string } {
  const [text, tags] = takeTags(query);
  return { tags, text: text.toLowerCase() };
}

export const finds = (q: { tags: Tag[]; text: string }, t: Task) => q.tags.every((g) => t.tags?.includes(g)) && matches(t, q.text);

/** As `TagStyles::renamed`: styles once tag `from` is renamed `to`, or with none deleted: its style goes
 * to the new name where it was, unless that has a group, a colour or a mark of its own. */
export function renamedStyles(styles: TagStyle[], from: Tag, to: Tag | null): TagStyle[] {
  const own = (s: TagStyle) => !!(s.group || s.color || s.mark || s.countdown);
  const into = to !== null && styles.some((s) => s.name === from) && !styles.some((s) => s.name === to && own(s)) ? to : null;
  return styles.flatMap((s) => (s.name === from ? (into ? [{ ...s, name: into }] : []) : s.name === into ? [] : [s]));
}

/** As `TagStyles::styled`: with tag `name` in `color`, marked and counting down as `mark` and `countdown`
 * say, where given, in its place; kept with none of them too, as a tag made before any task has it. */
export function styled(styles: TagStyle[], name: Tag, color: FolderColor | null | undefined, mark?: boolean, countdown?: boolean): TagStyle[] {
  const was = styles.find((s) => s.name === name);
  const c = color === undefined ? was?.color : (color ?? undefined);
  const m = mark ?? was?.mark ?? false;
  const d = countdown ?? was?.countdown ?? false;
  const style: TagStyle = { name, ...(was?.group && { group: was.group }), ...(c && { color: c }), ...(m && { mark: true }), ...(d && { countdown: true }) };
  return was ? styles.map((s) => (s === was ? style : s)) : [...styles, style];
}

/** `styles` with the tags in `group`, or in none, being `names` in that order, the group where it was
 * (docs/design/tags.md#分组和顺序): those not styled yet are kept from then on, but for those in none left
 * last by name, as they would be anyway. */
export function arranged(styles: readonly TagStyle[], group: TagGroup | null, all: readonly Tag[]): TagStyle[] {
  let kept = all.length;
  const unplaced = (name: Tag) => !styles.some((s) => s.name === name);
  if (group === null) while (kept > 0 && unplaced(all[kept - 1]) && (kept === all.length || byName(all[kept - 1], all[kept]) < 0)) kept--;
  const names = all.slice(0, kept);
  const moving = new Set(names);
  const first = styles.findIndex((s) => (s.group ?? null) === group && moving.has(s.name));
  const rest = styles.filter((s) => !moving.has(s.name));
  const at = first < 0 ? rest.length : styles.slice(0, first).filter((s) => !moving.has(s.name)).length;
  const placed = names.map((name): TagStyle => {
    const { group: _, ...style } = styles.find((s) => s.name === name) ?? { name };
    return group ? { ...style, group } : style;
  });
  return [...rest.slice(0, at), ...placed, ...rest.slice(at)];
}

/** `styles` with tag `name` moved into `group`, or into none, last there of those placed
 * (docs/design/tags.md#分组和顺序). */
export function movedInto(styles: readonly TagStyle[], uses: readonly TagUse[], name: Tag, group: TagGroup | null): TagStyle[] {
  const there = (grouped(uses, styles).find(([g]) => g === group)?.[1] ?? []).map((u) => u.name).filter((n) => n !== name);
  const placed = there.filter((n) => styles.some((s) => s.name === n)).length;
  return arranged(styles, group, [...there.slice(0, placed), name, ...there.slice(placed)]);
}

/** `styles` with group `from` named `to`, or with none, its tags in no group. */
export const regrouped = (styles: readonly TagStyle[], from: TagGroup, to: TagGroup | null): TagStyle[] =>
  styles.map((s) => {
    if (s.group !== from) return s;
    const { group: _, ...style } = s;
    return to ? { ...style, group: to } : style;
  });

export type TagUse = { name: Tag; all: number; open: number };

/** The user's tags (docs/design/tags.md#标签是什么): those on `tasks`, the ones they see, and those
 * `styles` has, the most used first, as the `tags` tool lists them; each with how many tasks have it,
 * and how many of those are open. */
export function tagsOf(tasks: readonly Task[], styles: readonly TagStyle[]): TagUse[] {
  const uses = new Map<Tag, TagUse>(styles.map((s) => [s.name, { name: s.name, all: 0, open: 0 }]));
  for (const t of tasks)
    for (const name of t.tags ?? []) {
      const use = uses.get(name) ?? { name, all: 0, open: 0 };
      uses.set(name, use);
      use.all++;
      if (t.done_at === null) use.open++;
    }
  return [...uses.values()].sort((a, b) => b.all - a.all || cmp(a.name, b.name));
}

/** The user's tags as the settings list them (docs/design/tags.md#分组和顺序): by group, in order, then
 * those in none, the ones not ordered yet last by name. */
export function grouped(uses: readonly TagUse[], styles: readonly TagStyle[]): [TagGroup | null, TagUse[]][] {
  const left = new Map(uses.map((u) => [u.name, u]));
  const groups = new Map<TagGroup, TagUse[]>();
  const loose: TagUse[] = [];
  for (const s of styles) {
    // `tagsOf` has every styled one.
    const use = left.get(s.name)!;
    left.delete(s.name);
    if (s.group) groups.set(s.group, [...(groups.get(s.group) ?? []), use]);
    else loose.push(use);
  }
  return [...groups, [null, [...loose, ...[...left.values()].sort((a, b) => byName(a.name, b.name))]]];
}

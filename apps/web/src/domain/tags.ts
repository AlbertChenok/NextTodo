// Tags written in text as `#早上` (docs/design/tags.md#加标签): in what is typed in the quick add bar,
// and in what is searched for. A twin of `crates/core/src/tags.rs`; both are checked against
// `fixtures/tags.json`.

import type { FolderColor } from "../api/types/FolderColor";
import type { Tag } from "../api/types/Tag";
import type { TagStyle } from "../api/types/TagStyle";
import type { Task } from "../api/types/Task";
import { cmp, matches } from "./board";
import { checkTag, endsTag } from "./text";

/** The most tags a task may have, as `MAX_TAGS` in the core. */
export const MAX_TAGS = 10;

/** The most tags given a color or mark, as `MAX_TAG_STYLES` in the core. */
export const MAX_TAG_STYLES = 200;

const blank = (c: string | undefined) => c !== undefined && /\p{White_Space}/u.test(c);

/** `text` without the tags written in it, trimmed, and those tags, each once, in order. A tag goes
 * with the blanks before it, or at the start those after it; a `#` after anything but a blank, or
 * before what is no tag, stays. */
export function takeTags(text: string): [string, Tag[]] {
  const chars = [...text];
  let rest = "";
  const tags: Tag[] = [];
  for (let i = 0; i < chars.length; ) {
    if (chars[i] === "#" && (i === 0 || blank(chars[i - 1]))) {
      let end = i + 1;
      while (end < chars.length && !endsTag(chars[end])) end++;
      const tag = checkTag(chars.slice(i + 1, end).join(""));
      if (tag.ok) {
        rest = rest.trimEnd();
        if (!tags.includes(tag.value)) tags.push(tag.value);
        i = end;
        if (!rest) while (blank(chars[i])) i++;
        continue;
      }
    }
    rest += chars[i];
    i++;
  }
  return [rest.trim(), tags];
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

/** As `TagStyles::renamed`: styles once tag `from` is renamed `to`, or with none deleted. */
export function renamedStyles(styles: TagStyle[], from: Tag, to: Tag | null): TagStyle[] {
  const kept = styles.filter((s) => s.name !== from);
  const style = styles.find((s) => s.name === from);
  return to !== null && style && !kept.some((s) => s.name === to && (s.color || s.mark || s.countdown)) ? [...kept.filter((s) => s.name !== to), { ...style, name: to }] : kept;
}

/** As `TagStyles::styled`: with tag `name` in `color`, marked and counting down as `mark` and `countdown`
 * say, where given; kept with none of them too, as a tag made before any task has it. */
export function styled(styles: TagStyle[], name: Tag, color: FolderColor | null | undefined, mark?: boolean, countdown?: boolean): TagStyle[] {
  const was = styles.find((s) => s.name === name);
  const c = color === undefined ? was?.color : (color ?? undefined);
  const m = mark ?? was?.mark ?? false;
  const d = countdown ?? was?.countdown ?? false;
  return [...styles.filter((s) => s.name !== name), { name, ...(c ? { color: c } : {}), ...(m ? { mark: true } : {}), ...(d ? { countdown: true } : {}) }];
}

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

// Tags as the views show them (docs/design/tags.md#显示), each in the colour the user chose for it, and
// which tags the user has.

import { Plus, Search } from "lucide-react";
import { Popover } from "radix-ui";
import { Fragment, type ReactNode, type RefObject, useId, useMemo, useState } from "react";
import type { Tag } from "../api/types/Tag";
import type { Task } from "../api/types/Task";
import { markedBetween } from "../domain/calendar";
import type { Hex } from "../domain/color";
import { hexOfColor } from "../domain/folder-color";
import { type TagUse, tagAt, tagsOf } from "../domain/tags";
import { checkTag } from "../domain/text";
import { useCalendarShows } from "../next-filter";
import { usePrefs, useView } from "../session";
import { Box } from "../ui/controls";
import { Modal } from "../ui/feedback";
import { composing } from "../ui/keys";
import { Icon } from "../ui/icons";
import { tint } from "../ui/tint";
import { tr } from "../i18n";

/** The colour the user shows each tag in. */
export function useTagColor(): (name: Tag) => Hex | null {
  const styles = usePrefs().tag_styles;
  const colors = useMemo(() => new Map((styles ?? []).map((s) => [s.name, s.color ? hexOfColor(s.color) : null])), [styles]);
  return (name) => colors.get(name) ?? null;
}

/** The user's tags, the most used first. */
export function useTags(): TagUse[] {
  const { board } = useView();
  const styles = usePrefs().tag_styles;
  return useMemo(() => tagsOf(board.snapshot.tasks, styles ?? []), [board, styles]);
}

/** What a calendar writes under a day for a task with a tag marked: its title, in that tag's colour, or the
 * theme's for none. */
export type Mark = { title: string; hex: Hex | null };

/** The mark of each day from `from` to `to` that has one (docs/design/tags.md#颜色和日历标记). */
export function useMarked(from: string, to: string): Map<string, Mark> {
  const { board } = useView();
  const styles = usePrefs().tag_styles;
  const shows = useCalendarShows(board);
  const color = useTagColor();
  const marked = new Set(styles?.filter((s) => s.mark).map((s) => s.name));
  if (!marked.size) return new Map();
  const days = markedBetween(board, from, to, (t) => t.tags?.find((g) => marked.has(g)), shows);
  return new Map([...days].map(([day, { task, tag }]) => [day, { title: task.title, hex: color(tag) }]));
}

/** A task's tags, last in its row's details. */
export function TagsMeta({ tags }: { tags: Tag[] }) {
  const color = useTagColor();
  return (
    <span className="m-tags">
      {tags.map((name, i) => (
        <Fragment key={name}>
          {i > 0 && " "}
          <span {...tint("m-tag", color(name))}>#{name}</span>
        </Fragment>
      ))}
    </span>
  );
}

/** A tag's colour as a dot, a ring for none. */
export const TagDot = ({ hex }: { hex: Hex | null }) => <span {...tint("tag-dot", hex)} />;

/** Tags as the details show a task's: each in a chip, its colour's dot before its name. */
export function TagChips({ tags }: { tags: Tag[] }) {
  const color = useTagColor();
  return tags.map((name) => {
    const hex = color(name);
    return (
      <span key={name} className="tag-chip">
        {hex && <TagDot hex={hex} />}
        <span>{name}</span>
      </span>
    );
  });
}

/** Chooses the tags of `tasks` (docs/design/tags.md#加标签): one all of them have is ticked, one only
 * some have half; each tap counts at once, `onTag` putting the tag on them all or taking it off, and
 * saying whether it did. */
export function TagPicker({ tasks, onTag, onClose }: { tasks: Task[]; onTag(name: Tag, on: boolean): boolean; onClose(): void }) {
  const tags = useTags();
  const color = useTagColor();
  const [query, setQuery] = useState("");
  // As they were when it opened, those made in it first: a row doesn't move away from under the finger.
  const [order] = useState(() => tags.map((u) => u.name));
  const [made, setMade] = useState<Tag[]>([]);
  const all = [...made, ...order];
  const state = (name: Tag) => {
    const n = tasks.filter((t) => t.tags?.includes(name)).length;
    return n === 0 ? false : n === tasks.length ? true : "mixed";
  };
  const typed = query.trim().replace(/^#/, "").trim();
  const shown = all.filter((name) => name.toLowerCase().includes(typed.toLowerCase()));
  const named = checkTag(query);
  const fresh = typed !== "" && !all.includes(named.ok ? named.value : typed);
  const make = () => {
    if (!named.ok || !onTag(named.value, true)) return;
    setMade([named.value, ...made]);
    setQuery("");
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (fresh) make();
    else if (named.ok && state(named.value) !== true && onTag(named.value, true)) setQuery("");
  };
  return (
    <Modal title={tr("标签")} onClose={onClose}>
      <form onSubmit={submit}>
        <label className="search">
          <Icon of={Search} size={18} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("搜索或新建标签")} autoComplete="off" enterKeyHint="done" />
        </label>
      </form>
      {(fresh || shown.length > 0) && (
        <div className="group tag-rows">
          {fresh && (
            <button className="row add-row" disabled={!named.ok} onClick={make}>
              <div className="row-inner">
                <Icon of={Plus} />
                <span className="folder-main">
                  <span>{tr("新建“{{typed}}”", { typed })}</span>
                  {!named.ok && <span className="folder-sub">{named.error}</span>}
                </span>
              </div>
            </button>
          )}
          {shown.map((name) => {
            const on = state(name);
            return (
              <button key={name} className="row" role="checkbox" aria-checked={on} onClick={() => onTag(name, on !== true)}>
                <div className="row-inner">
                  <TagDot hex={color(name)} />
                  <span className="folder-main">
                    <span>#{name}</span>
                  </span>
                  <Box checked={on} />
                </div>
              </button>
            );
          })}
        </div>
      )}
      {!typed && !all.length && <p className="empty">{tr("还没有标签，在上方输入名字新建。")}</p>}
    </Modal>
  );
}

/** The most of the user's tags listed to complete one being written. */
const COMPLETIONS = 6;

/** Completing a tag written as `#早` in `field` (docs/design/tags.md#加标签): those it may be, over the
 * field, the most used first, to pick with a tap, or the arrow keys and Enter or Tab; picked, it is
 * written in full and a blank after it. `text` is the field's, `onText` writes it. */
export function useTagCompletion(field: RefObject<HTMLTextAreaElement | null>, text: string, onText: (text: string) => void) {
  const tags = useTags();
  const color = useTagColor();
  const id = useId();
  // What is written where the caret is, as of the text it was in: Esc, or the text being changed
  // otherwise, as by adding it, puts it away.
  const [writing, setWriting] = useState<{ text: string; at: number; end: number; typed: string } | null>(null);
  const [active, setActive] = useState(-1);
  /** Looks again at what is written where the caret is: as it moves, and as the text changes, which
   * inserting text, as input methods do, may not count as a move. */
  const look = () => {
    const el = field.current!;
    const w = el.selectionStart === el.selectionEnd ? tagAt(el.value, el.selectionStart) : null;
    setWriting(w && { text: el.value, ...w, end: el.selectionStart });
    setActive(-1);
  };
  const typed = writing?.text === text ? writing.typed.toLowerCase() : null;
  const found = typed === null ? [] : tags.filter((u) => u.name.toLowerCase().includes(typed)).slice(0, COMPLETIONS);
  // Written in full already, it needs no help.
  const options = found.length === 1 && found[0].name.toLowerCase() === typed ? [] : found;
  const open = options.length > 0;
  const pick = (name: string) => {
    const { at, end } = writing!;
    const rest = text.slice(end);
    const put = `#${name}${/^\s/u.test(rest) ? "" : " "}`;
    onText(text.slice(0, at) + put + rest);
    setWriting(null);
    const caret = at + put.length + (/^\s/u.test(rest) ? 1 : 0);
    requestAnimationFrame(() => field.current?.setSelectionRange(caret, caret));
  };
  /** Whether key `e` went to the list. */
  const key = (e: React.KeyboardEvent) => {
    if (!open || composing(e)) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const n = options.length;
      setActive(e.key === "ArrowDown" ? (active + 1) % n : active <= 0 ? n - 1 : active - 1);
    } else if ((e.key === "Enter" && active >= 0) || e.key === "Tab") pick(options[Math.max(active, 0)].name);
    else return false;
    e.preventDefault();
    return true;
  };
  const props = {
    role: "combobox",
    "aria-autocomplete": "list",
    "aria-expanded": open,
    "aria-controls": id,
    "aria-activedescendant": open && active >= 0 ? `${id}-${active}` : undefined,
    onSelect: look,
    onBlur: () => setWriting(null),
  } as const;
  /** The list, over `anchor`, the field. In a portal: the bar it is in may clip it. */
  const around = (anchor: ReactNode) => (
    <Popover.Root open={open} onOpenChange={(o) => !o && setWriting(null)}>
      <Popover.Anchor asChild>{anchor}</Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          id={id}
          role="listbox"
          className="menu suggest tag-suggest"
          side="top"
          align="start"
          sideOffset={8}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.target === field.current && e.preventDefault()}
        >
          {options.map((u, i) => (
            <div
              key={u.name}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              className="menu-item"
              data-highlighted={i === active ? "" : undefined}
              onMouseMove={() => setActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(u.name)}
            >
              <TagDot hex={color(u.name)} />
              <span>#{u.name}</span>
            </div>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
  return { props, look, key, around };
}

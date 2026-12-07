// Tags as the views show them (docs/design/tags.md#显示), each in the colour the user chose for it, and
// which tags the user has.

import { Plus, Search } from "lucide-react";
import { useMemo, useState } from "react";
import type { Tag } from "../api/types/Tag";
import type { Task } from "../api/types/Task";
import { markedBetween } from "../domain/calendar";
import type { Hex } from "../domain/color";
import { hexOfColor } from "../domain/folder-color";
import { type TagUse, grouped, tagsOf } from "../domain/tags";
import { checkTag } from "../domain/text";
import { useCalendarShows } from "../next-filter";
import { usePrefs, useView } from "../session";
import { Box } from "../ui/controls";
import { Modal } from "../ui/feedback";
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

/** What a calendar writes under a day a task with a tag marked is due: the tag's name, in its colour, or
 * the theme's for none. */
export type Mark = { tag: Tag; hex: Hex | null };

/** The mark of each day from `from` to `to` that has one (docs/design/tags.md#颜色和日历标记). */
export function useMarked(from: string, to: string): Map<string, Mark> {
  const { board } = useView();
  const styles = usePrefs().tag_styles;
  const shows = useCalendarShows(board);
  const color = useTagColor();
  const tags = useTags();
  // In the order the settings list them (docs/design/tags.md#分组和顺序).
  const marking = new Set(styles?.filter((s) => s.mark).map((s) => s.name));
  if (!marking.size) return new Map();
  const marked = grouped(tags, styles ?? []).flatMap(([, list]) => list.map((u) => u.name).filter((name) => marking.has(name)));
  const days = markedBetween(board, from, to, marked, shows);
  return new Map([...days].map(([day, { tag }]) => [day, { tag, hex: color(tag) }]));
}

/** A task's tags, last in its row's details: each a small block in its colour. */
export function TagsMeta({ tags }: { tags: Tag[] }) {
  const color = useTagColor();
  return (
    <span className="m-tags">
      {tags.map((name) => (
        <span key={name} {...tint("m-tag", color(name))}>
          {name}
        </span>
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

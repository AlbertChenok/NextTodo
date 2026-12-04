// What “接下来” lists, picked on this device for each user (docs/ui/next.md#接下来的筛选): the tasks in
// some folders, the root being all of them, and of those the ones with any of some tags, none being
// any. The calendar, the menu bar panel and the widgets go by it too; the panel hears it change in the
// main window by `storage`.

import { useMemo, useSyncExternalStore } from "react";
import type { Filter } from "./api/types/Filter";
import type { FolderId } from "./api/types/FolderId";
import type { Tag } from "./api/types/Tag";
import type { Task } from "./api/types/Task";
import type { Board } from "./domain/board";
import { keep, onKept } from "./kept";
import { tr } from "./i18n";

export interface NextFilter {
  /** `[null]`, the root, for all of them. */
  folders: (FolderId | null)[];
  /** None for any. */
  tags: Tag[];
}

const FOLDERS = "next-folders:";
const TAGS = "next-tags:";
/** Calls `l` whenever the filter changes, in this window or another. */
export const onNextFilter = (l: () => void) => onKept((key) => (key === null || key.startsWith(FOLDERS) || key.startsWith(TAGS)) && l());

type Kept = [string | null, string | null];
const stored = (user: string): Kept => [localStorage.getItem(FOLDERS + user), localStorage.getItem(TAGS + user)];

/** The filter as kept, without the folders deleted or no longer shared with the user, all of them when
 * none is left; tags no task has any more stay (docs/design/tags.md#筛选). */
function live(board: Board, [folders, tags]: Kept): NextFilter {
  const picked = (JSON.parse(folders ?? "[null]") as (FolderId | null)[]).filter((f) => board.hasFolder(f));
  return { folders: picked.length ? picked : [null], tags: JSON.parse(tags ?? "[]") as Tag[] };
}

export const nextFilter = (board: Board) => live(board, stored(board.me));

export function useNextFilter(board: Board): NextFilter {
  const kept = useSyncExternalStore(onNextFilter, () => JSON.stringify(stored(board.me)));
  return useMemo(() => live(board, JSON.parse(kept) as Kept), [board, kept]);
}

export function setNextFilter(user: string, { folders, tags }: Partial<NextFilter>) {
  if (folders) keep(FOLDERS + user, folders.includes(null) ? null : JSON.stringify(folders));
  if (tags) keep(TAGS + user, tags.length ? JSON.stringify(tags) : null);
}

/** On this device, a tag renamed keeps its place in the filter under its new name `to`; one deleted stays,
 * with no tasks (docs/design/tags.md#筛选). Returns how to put the filter back as it was, as the renaming
 * is undone, unless it has been changed since. */
export function retagFilter(user: string, from: Tag, to: Tag): () => void {
  const was = stored(user)[1];
  const tags = JSON.parse(was ?? "[]") as Tag[];
  if (!tags.includes(from)) return () => {};
  setNextFilter(user, { tags: [...new Set(tags.map((g) => (g === from ? to : g)))] });
  const renamed = JSON.stringify(stored(user));
  return () => {
    if (JSON.stringify(stored(user)) === renamed) keep(TAGS + user, was);
  };
}

export const narrows = (f: NextFilter) => !f.folders.includes(null) || f.tags.length > 0;

/** Whether `filter` lets task `t` through. */
export const passes = (board: Board, { folders, tags }: NextFilter, t: Task) =>
  folders.some((f) => board.inSubtree(t.folder_id, f)) && (!tags.length || tags.some((g) => t.tags?.includes(g)));

/** Which tasks the calendars show: those on the user's calendar the filter lets through. */
export function useCalendarShows(board: Board): (t: Task) => boolean {
  const filter = useNextFilter(board);
  return (t) => board.onCalendar(t) && passes(board, filter, t);
}

/** The ready tasks `filter` lets through. */
export const readyIn = (board: Board, filter: NextFilter): Task[] => board.next().filter((t) => passes(board, filter, t));

/** A saved filter as one to go by, its folders deleted or no longer shared left out. */
export const savedFilter = (board: Board, f: Filter): NextFilter => live(board, [f.folders?.length ? JSON.stringify(f.folders) : null, JSON.stringify(f.tags ?? [])]);

export const MAX_FILTERS = 20;

const same = <T>(a: T[], b: T[]) => a.length === b.length && a.every((x) => b.includes(x));

/** Whether two filters let the same through. */
export const sameFilter = (a: NextFilter, b: NextFilter) => same(a.folders, b.folders) && same(a.tags, b.tags);

/** What `filter` picks: the folders' names, then the tags as `#早上`. */
export const filterParts = (board: Board, filter: NextFilter) => [
  ...(filter.folders.includes(null) ? [] : filter.folders.map((f) => board.folderName(f))),
  ...filter.tags.map((g) => `#${g}`),
];

/** What `filter` picks, in a few words: a saved one's name when it is the same, else its parts, or how
 * many when more than two (docs/design/tags.md#筛选). */
export function filterName(board: Board, filter: NextFilter, saved: readonly Filter[]): string {
  const named = saved.find((f) => sameFilter(savedFilter(board, f), filter));
  if (named) return named.name;
  const parts = filterParts(board, filter);
  return parts.length > 2 ? tr("{{count}} 项筛选", { count: parts.length }) : parts.join(tr("、"));
}

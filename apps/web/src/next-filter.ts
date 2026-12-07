// What “接下来” lists, and apart from it what the calendar shows, picked on this device for each user
// (docs/ui/next.md#接下来的筛选): the tasks in some folders, the root being all of them, and of those the
// ones with any of some tags, none being any. The menu bar panel goes by the page it shows, the widgets by
// “接下来”'s; the panel hears them change in the main window by `storage`.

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

/** Whose filter: “接下来”'s or the calendar's. */
export type FilterPage = "next" | "calendar";

const PAGES: FilterPage[] = ["next", "calendar"];
// The calendar's not `calendar-folders:`, which is what Android writes into the phone's calendar (`mobile.ts`).
const PREFIX: Record<FilterPage, string> = { next: "next", calendar: "calendar-filter" };
const folders = (page: FilterPage, user: string) => `${PREFIX[page]}-folders:${user}`;
const tags = (page: FilterPage, user: string) => `${PREFIX[page]}-tags:${user}`;

/** Calls `l` whenever a filter changes, in this window or another. */
export const onFilters = (l: () => void) => onKept((key) => (key === null || /^(next|calendar-filter)-(folders|tags):/.test(key)) && l());

type Kept = [string | null, string | null];
const stored = (page: FilterPage, user: string): Kept => [localStorage.getItem(folders(page, user)), localStorage.getItem(tags(page, user))];

/** The filter as kept, without the folders deleted or no longer shared with the user, all of them when
 * none is left; tags no task has any more stay (docs/design/tags.md#筛选). */
function live(board: Board, [picked, tagged]: Kept): NextFilter {
  const kept = (JSON.parse(picked ?? "[null]") as (FolderId | null)[]).filter((f) => board.hasFolder(f));
  return { folders: kept.length ? kept : [null], tags: JSON.parse(tagged ?? "[]") as Tag[] };
}

export const nextFilter = (board: Board) => live(board, stored("next", board.me));

export function useFilter(board: Board, page: FilterPage): NextFilter {
  const kept = useSyncExternalStore(onFilters, () => JSON.stringify(stored(page, board.me)));
  return useMemo(() => live(board, JSON.parse(kept) as Kept), [board, kept]);
}

export function setFilter(user: string, page: FilterPage, to: Partial<NextFilter>) {
  if (to.folders) keep(folders(page, user), to.folders.includes(null) ? null : JSON.stringify(to.folders));
  if (to.tags) keep(tags(page, user), to.tags.length ? JSON.stringify(to.tags) : null);
}

/** On this device, a tag renamed keeps its place in the filters under its new name `to`; one deleted
 * stays, with no tasks (docs/design/tags.md#筛选). Returns how to put the filters back as they were, as the
 * renaming is undone, each unless it has been changed since. */
export function retagFilter(user: string, from: Tag, to: Tag): () => void {
  const undos = PAGES.map((page) => {
    const was = stored(page, user)[1];
    const had = JSON.parse(was ?? "[]") as Tag[];
    if (!had.includes(from)) return () => {};
    setFilter(user, page, { tags: [...new Set(had.map((g) => (g === from ? to : g)))] });
    const renamed = JSON.stringify(stored(page, user));
    return () => {
      if (JSON.stringify(stored(page, user)) === renamed) keep(tags(page, user), was);
    };
  });
  return () => undos.forEach((undo) => undo());
}

export const narrows = (f: NextFilter) => !f.folders.includes(null) || f.tags.length > 0;

const tagged = (tags: Tag[], t: Task) => !tags.length || tags.some((g) => t.tags?.includes(g));

/** Whether `filter` lets task `t` through. */
export const passes = (board: Board, { folders, tags }: NextFilter, t: Task) => folders.some((f) => board.inSubtree(t.folder_id, f)) && tagged(tags, t);

/** Which tasks the calendars show: those on the user's calendar the calendar's filter lets through. */
export function useCalendarShows(board: Board): (t: Task) => boolean {
  const filter = useFilter(board, "calendar");
  return (t) => board.onCalendar(t) && passes(board, filter, t);
}

/** The ready tasks `filter` lets through to “接下来”: none from within a folder hidden from it, unless
 * picked there. */
export const readyIn = (board: Board, { folders, tags }: NextFilter): Task[] =>
  board.next().filter((t) => folders.some((f) => board.inNext(t, f)) && tagged(tags, t));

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

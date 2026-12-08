// What “接下来” lists, and apart from it what the calendar shows, picked on this device for each user
// (docs/ui/next.md#接下来的筛选): the tasks in some folders, the root being all of them, and of those the
// ones with any of some tags, none being any. The menu bar panel goes by the page it shows; the panel hears
// them change in the main window by `storage`. Each widget lists by its own: a desktop one by its window's,
// an Android one by the filter it keeps (`widgetFilter`).

import { useMemo, useSyncExternalStore } from "react";
import type { Filter } from "./api/types/Filter";
import type { FolderId } from "./api/types/FolderId";
import type { Tag } from "./api/types/Tag";
import type { Task } from "./api/types/Task";
import type { Board } from "./domain/board";
import { widgetLabel } from "./desktop";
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

/** Where the folders or the tags of a filter are kept, by user: each page's; the desktop widget `label`'s
 * own, whatever it shows (docs/desktop.md#桌面小组件). */
const key = (part: "folders" | "tags", page: FilterPage, user: string, label: string | null) =>
  label ? `widget-${part}:${label}:${user}` : `${PREFIX[page]}-${part}:${user}`;

/** Calls `l` whenever a filter changes, in this window or another. */
export const onFilters = (l: () => void) => onKept((key) => (key === null || /^(next|calendar-filter|widget)-(folders|tags):/.test(key)) && l());

type Kept = [string | null, string | null];
const stored = (page: FilterPage, user: string, label = widgetLabel): Kept => [localStorage.getItem(key("folders", page, user, label)), localStorage.getItem(key("tags", page, user, label))];

/** The filter as kept, without the folders deleted or no longer shared with the user, all of them when
 * none is left; tags no task has any more stay (docs/design/tags.md#筛选). */
function live(board: Board, { folders, tags }: NextFilter): NextFilter {
  const kept = folders.filter((f) => board.hasFolder(f));
  return { folders: kept.length ? kept : [null], tags };
}

const parsed = ([picked, tagged]: Kept): NextFilter => ({ folders: JSON.parse(picked ?? "[null]") as (FolderId | null)[], tags: JSON.parse(tagged ?? "[]") as Tag[] });

export const nextFilter = (board: Board) => live(board, parsed(stored("next", board.me)));

/** What an Android widget lists, `chosen` as `chosenFilter` gives it; all of them without
 * (docs/android/widgets.md#小组件的设置). */
export const widgetFilter = (board: Board, chosen?: string) => live(board, chosen ? (JSON.parse(chosen) as NextFilter) : { folders: [null], tags: [] });

/** `filter` as a widget keeps it, none for all: as the app picked it, to be handed the lists of. */
export const chosenFilter = (filter: NextFilter) => (narrows(filter) ? JSON.stringify(filter) : undefined);

/** `page`'s filter; in the desktop widget `label`, the widget's. */
export function useFilter(board: Board, page: FilterPage, label = widgetLabel): NextFilter {
  const kept = useSyncExternalStore(onFilters, () => JSON.stringify(stored(page, board.me, label)));
  return useMemo(() => live(board, parsed(JSON.parse(kept) as Kept)), [board, kept]);
}

export function setFilter(user: string, page: FilterPage, to: Partial<NextFilter>, label = widgetLabel) {
  if (to.folders) keep(key("folders", page, user, label), to.folders.includes(null) ? null : JSON.stringify(to.folders));
  if (to.tags) keep(key("tags", page, user, label), to.tags.length ? JSON.stringify(to.tags) : null);
}

/** The desktop widgets `labels` put there before each had its own filter take “接下来”'s, each user's;
 * once. */
export function splitWidgetFilters(labels: string[]) {
  if (localStorage.getItem(SPLIT) !== null) return;
  for (const k of Object.keys(localStorage)) {
    const next = /^next-(folders|tags):(.+)$/.exec(k);
    if (next) for (const label of labels) keep(key(next[1] as "folders" | "tags", "next", next[2], label), localStorage.getItem(k));
  }
  localStorage.setItem(SPLIT, "1");
}

const SPLIT = "widget-filters";

/** The desktop widget `label` is taken off: its filters go, each user's. */
export const forgetWidgetFilter = (label: string) =>
  Object.keys(localStorage)
    .filter((k) => k.startsWith(`widget-folders:${label}:`) || k.startsWith(`widget-tags:${label}:`))
    .forEach((k) => keep(k, null));

/** On this device, a tag renamed keeps its place in the filters under its new name `to`, the desktop
 * widgets' too; one deleted stays, with no tasks (docs/design/tags.md#筛选). Returns how to put the filters
 * back as they were, as the renaming is undone, each unless its tags have been changed since. */
export function retagFilter(user: string, from: Tag, to: Tag): () => void {
  const widgets = Object.keys(localStorage).filter((k) => k.startsWith("widget-tags:") && k.endsWith(`:${user}`));
  const undos = [...PAGES.map((page) => key("tags", page, user, null)), ...widgets].map((k) => {
    const was = localStorage.getItem(k);
    const had = JSON.parse(was ?? "[]") as Tag[];
    if (!had.includes(from)) return () => {};
    const renamed = JSON.stringify([...new Set(had.map((g) => (g === from ? to : g)))]);
    keep(k, renamed);
    return () => {
      if (localStorage.getItem(k) === renamed) keep(k, was);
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
export const savedFilter = (board: Board, f: Filter): NextFilter => live(board, { folders: f.folders?.length ? f.folders : [null], tags: f.tags ?? [] });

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

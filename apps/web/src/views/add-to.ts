// Where the quick add bars that have a folder to pick put a task (docs/ui.md#其他): the folder last
// picked, kept on this device for each user, apart for “接下来” and for the calendar; or, fixed in the
// settings, going with the account (`prefs.ts`), that one, which picking another overrides until the next
// add.

import { useSyncExternalStore } from "react";
import type { FolderId } from "../api/types/FolderId";
import type { Board } from "../domain/board";
import type { FilterPage } from "../next-filter";
import { keep, onKept } from "../kept";
import { prefsOf } from "../prefs";

const picked = (page: FilterPage, user: string) => `${page === "next" ? "nexttodo.addTo" : "nexttodo.calendarAddTo"}:${user}`;

const parse = (saved: string | null): FolderId | null | undefined => (saved === null ? undefined : JSON.parse(saved));

/** The folder fixed in the settings, still there or not; undefined when the bars go on from the one
 * last picked. */
export function fixedAddTo(board: Board): FolderId | null | undefined {
  const to = prefsOf(board).add_to;
  return to ? to.folder : undefined;
}

/** The folder picked on `page`, or else the one fixed, if it is still there and the user can add to it;
 * undefined for the bar's own default. */
export function useAddTo(board: Board, page: FilterPage): FolderId | null | undefined {
  const last = parse(useSyncExternalStore(onKept, () => localStorage.getItem(picked(page, board.me))));
  return [last, fixedAddTo(board)].find((f) => f !== undefined && board.hasFolder(f) && board.editable(f));
}

export const pickAddTo = (user: string, page: FilterPage, f: FolderId | null) => keep(picked(page, user), JSON.stringify(f));

/** As a folder is fixed: the bars go on from it, not from the ones last picked. */
export function unpickAddTo(user: string) {
  keep(picked("next", user), null);
  keep(picked("calendar", user), null);
}

/** After a bar on `page` has added to `used`: a folder picked over the fixed one was for that once. Not
 * one another window has picked since. */
export function addedTo(board: Board, page: FilterPage, used: FolderId | null) {
  if (fixedAddTo(board) !== undefined && localStorage.getItem(picked(page, board.me)) === JSON.stringify(used)) keep(picked(page, board.me), null);
}

// Which groups are folded away, of “接下来” (docs/design.md#接下来), of the panel its filter is picked
// in (docs/ui/next.md#接下来的筛选), of the change log and of the tags in the settings, kept on this
// device for each user. The menu bar panel and other tabs hear changes by `storage`.

import { useSyncExternalStore } from "react";
import type { DueKind } from "../domain/dates";
import { keep, onKept } from "../kept";

/** A group of “接下来”: by when its tasks are due, or with none. */
export type DueGroup = DueKind | "none";

/** A group of the filter's panel. */
export type FilterGroup = "tags" | "folders" | "shared";

/** A group of the change log, by when (docs/ui/history.md). */
export type LogGroup = "log-today" | "log-yesterday" | "log-earlier";

/** A group of the user's tags in the settings, by its name; none for those in none. */
export type TagsGroup = `tag:${string}`;

type Group = DueGroup | FilterGroup | LogGroup | TagsGroup;

const PREFIX = "nexttodo.closedGroups:";

const stored = (user: string) => localStorage.getItem(PREFIX + user);
const parse = (saved: string | null) => new Set<Group>(saved ? JSON.parse(saved) : []);

export const useClosedGroups = (user: string) => parse(useSyncExternalStore(onKept, () => stored(user)));

export function setGroupClosed(user: string, group: Group, closed: boolean) {
  const all = parse(stored(user));
  if (closed) all.add(group);
  else all.delete(group);
  keep(PREFIX + user, all.size ? JSON.stringify([...all]) : null);
}

// Which groups are folded away, of “接下来” (docs/design.md#接下来) and of the panel its filter is picked
// in (docs/ui/next.md#接下来的筛选), kept on this device for each user. The menu bar panel and other tabs
// hear changes by `storage`.

import { useSyncExternalStore } from "react";
import type { DueKind } from "../domain/dates";
import { keep, onKept } from "../kept";

/** A group of “接下来”: by when its tasks are due, or with none. */
export type DueGroup = DueKind | "none";

/** A group of the filter's panel. */
export type FilterGroup = "tags" | "folders" | "shared";

type Group = DueGroup | FilterGroup;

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

// Which of “接下来”'s groups are folded away, kept on this device for each user
// (docs/design.md#接下来). The menu bar panel and other tabs hear changes by `storage`.

import { useSyncExternalStore } from "react";
import type { DueKind } from "../domain/dates";
import { keep, onKept } from "../kept";

/** A group of “接下来”: by when its tasks are due, or with none. */
export type DueGroup = DueKind | "none";

const PREFIX = "nexttodo.closedGroups:";

const stored = (user: string) => localStorage.getItem(PREFIX + user);
const parse = (saved: string | null) => new Set<DueGroup>(saved ? JSON.parse(saved) : []);

export const useClosedGroups = (user: string) => parse(useSyncExternalStore(onKept, () => stored(user)));

export function setGroupClosed(user: string, group: DueGroup, closed: boolean) {
  const all = parse(stored(user));
  if (closed) all.add(group);
  else all.delete(group);
  keep(PREFIX + user, all.size ? JSON.stringify([...all]) : null);
}

// Which folders the desktop sidebar's tree has folded away, kept on this device for each user
// (docs/ui.md#布局): locking, or opening the app again, leaves the tree as it was. Tabs hear each
// other's changes by `storage`.

import { useSyncExternalStore } from "react";
import type { FolderId } from "../api/types/FolderId";
import { keep, onKept } from "../kept";

const PREFIX = "nexttodo.closedFolders:";

const stored = (user: string) => localStorage.getItem(PREFIX + user);
const parse = (saved: string | null) => new Set<FolderId | null>(saved ? JSON.parse(saved) : []);

export const useClosedFolders = (user: string) => parse(useSyncExternalStore(onKept, () => stored(user)));

/** Folds `folder` away, or unfolds it. Only it: another tab may know of folders this one doesn't yet. */
export function setFolderClosed(user: string, folder: FolderId | null, closed: boolean) {
  const all = parse(stored(user));
  if (closed) all.add(folder);
  else all.delete(folder);
  setClosedFolders(user, [...all]);
}

/** Folds away just `folders`, unfolding the rest. */
export const setClosedFolders = (user: string, folders: (FolderId | null)[]) =>
  keep(PREFIX + user, folders.length ? JSON.stringify(folders) : null);

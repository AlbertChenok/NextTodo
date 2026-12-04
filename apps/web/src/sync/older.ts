// Data from before a field was added, as it is now: an older server's, which an app newer than it gets
// (docs/design/updates.md), and a copy an earlier version saved.

import type { Effect } from "../api/types/Effect";
import type { Share } from "../api/types/Share";

/** A share from before members could only view: none could. */
export type OlderShare = Omit<Share, "viewers"> & Partial<Pick<Share, "viewers">>;

export const share = (s: OlderShare): Share => ({ ...s, viewers: s.viewers ?? [] });

/** Changes as an older server sends them. */
export const effects = (list: Effect[]): Effect[] =>
  list.map((e) => (e.kind === "share" ? { ...e, before: e.before && share(e.before), after: e.after && share(e.after) } : e));

// What was typed into an add box and not added yet, per user and per place, so that it outlasts
// leaving the page and closing the app; with the files pasted or dropped there, whose bytes are kept
// in IndexedDB (`files.ts`). In localStorage, to be there as the box appears; deleted with the user's
// other data on the device (persist.ts).
//
// A change turned down for a file (docs/web.md#附件) is noted here by its id before it leaves the
// outbox: the outbox drops it on opening should it still be there, and the tab that uploads takes it
// out of the other tabs too, after which the id goes. An AI job's text and files come back here with
// it, in the same write.

import type { MutationId } from "../api/types/MutationId";
import type { Due } from "../api/types/Due";
import type { FolderId } from "../api/types/FolderId";
import type { Op } from "../api/types/Op";
import type { TaskId } from "../api/types/TaskId";

const PREFIX = "drafts:";

/** Tells this page's add boxes that a draft changed; other tabs hear of it from `storage` events. */
const changes = new EventTarget();

/** Calls `f` when the user's drafts change, here or in another tab. */
export function onDrafts(f: () => void): () => void {
  const other = (e: StorageEvent) => e.key?.startsWith(PREFIX) && f();
  changes.addEventListener("change", f);
  addEventListener("storage", other);
  return () => {
    changes.removeEventListener("change", f);
    removeEventListener("storage", other);
  };
}

/** A file waiting in an add box to go with what is added there. */
export interface Staged {
  id: string;
  name: string;
  type: string;
  size: number;
  /** Why it could not go, after the server turned it down. */
  error?: string;
}

type Create = Extract<Op, { op: "task.create" }>;

/** What is set in an add box for the task to add, besides its title (docs/ui.md#其他): as it is added
 * with; the tasks to come `before` it, of which those `made` there are added with it; and the times
 * written in the text to be `plain` words. */
export type Setting = Partial<Pick<Create, "start" | "start_time" | "start_reminders" | "remind_at" | "tags" | "description" | "assignees">> & {
  /** None, `null`, once cleared in the due date's panel. */
  due?: Due | null;
  before?: TaskId[];
  made?: { id: TaskId; title: string; folder: FolderId | null }[];
  plain?: string[];
};

interface Drafts {
  text: Record<string, string>;
  files: Record<string, Staged[]>;
  set: Record<string, Setting>;
  /** Changes turned down for a file, until they are out of the outbox and the other tabs. */
  withdrawn: MutationId[];
}

function read(userId: string): Drafts {
  const raw = JSON.parse(localStorage.getItem(PREFIX + userId) ?? "{}");
  // Before files, the drafts were just the text by place; before settings, without them.
  return "text" in raw ? { set: {}, ...raw } : { text: raw, files: {}, set: {}, withdrawn: [] };
}

function write(userId: string, d: Drafts) {
  const empty = !Object.keys(d.text).length && !Object.keys(d.files).length && !Object.keys(d.set).length && !d.withdrawn.length;
  if (empty) localStorage.removeItem(PREFIX + userId);
  else localStorage.setItem(PREFIX + userId, JSON.stringify(d));
}

export const draft = (userId: string, place: string) => read(userId).text[place] ?? "";

export function keepDraft(userId: string, place: string, text: string) {
  const d = read(userId);
  if (text) d.text[place] = text;
  else delete d.text[place];
  write(userId, d);
}

export const stagedFiles = (userId: string, place: string): Staged[] => read(userId).files[place] ?? [];

export function keepStaged(userId: string, place: string, files: Staged[]) {
  const d = read(userId);
  if (files.length) d.files[place] = files;
  else delete d.files[place];
  write(userId, d);
}

export const setting = (userId: string, place: string): Setting => read(userId).set[place] ?? {};

/** Keeps `s` without what is unset or empty in it, and returns that. */
export function keepSetting(userId: string, place: string, s: Setting): Setting {
  const d = read(userId);
  const kept: Setting = Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined && !(Array.isArray(v) && !v.length) && v !== ""));
  if (Object.keys(kept).length) d.set[place] = kept;
  else delete d.set[place];
  write(userId, d);
  return kept;
}

/** The files staged anywhere: their bytes stay on the device. */
export const allStaged = (userId: string): Staged[] => Object.values(read(userId).files).flat();

/** Notes change `id` as withdrawn, turned down for a file; an AI job's text and files go `back` to the
 * box at `place`, after what is there, in the same write. */
export function withdraw(userId: string, id: MutationId, back?: { place: string; text: string; files: Staged[] }) {
  const d = read(userId);
  if (d.withdrawn.includes(id)) return;
  if (back) {
    const { place, text, files } = back;
    d.text[place] = d.text[place] ? `${d.text[place]}\n${text}` : text;
    d.files[place] = [...(d.files[place] ?? []), ...files];
  }
  d.withdrawn.push(id);
  write(userId, d);
  changes.dispatchEvent(new Event("change"));
}

export const withdrawn = (userId: string): MutationId[] => read(userId).withdrawn;

/** Those changes are out of the outbox now. */
export function withdrawnGone(userId: string, ids: MutationId[]) {
  if (!ids.length) return;
  const d = read(userId);
  d.withdrawn = d.withdrawn.filter((id) => !ids.includes(id));
  write(userId, d);
}

export const forgetDrafts = (userId: string) => localStorage.removeItem(PREFIX + userId);

export function forgetOtherDrafts(userId: string) {
  const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!);
  for (const key of keys) if (key.startsWith(PREFIX) && key !== PREFIX + userId) localStorage.removeItem(key);
}

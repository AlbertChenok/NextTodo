// A folder written in the quick add bar as `@装修` (docs/ui.md#其他): where the task goes.

import type { FolderId } from "../api/types/FolderId";
import type { Board } from "./board";
import { type Span, endsTag, starts, without } from "./text";

const blank = (c: string | undefined) => c !== undefined && /\p{White_Space}/u.test(c);

/** Whether `c`, after a folder written in text, ends it: the end, a blank or a stop, but not a `/`, which
 * goes on to a folder inside. */
const ends = (c: string | undefined) => c === undefined || (c !== "/" && endsTag(c));

/** How folder `f` may be written after `@`, shortest first: its name, then with the folders above it up
 * to the top one, `工作/周报`; last its path as the command line has it but the `@`, `/工作/周报`, or
 * `alice/装修/水电` in one Alice shares. */
function writings(board: Board, f: FolderId): string[] {
  const path = board.folderPath(f);
  // Past the `/` of the root, or the `@alice` of a share.
  const names = path.split("/").slice(1);
  return [...names.map((_, i) => names.slice(-1 - i).join("/")), path.replace(/^@/, "")];
}

/** Each way of writing a folder the user can add to, in lower case, and the folders it may be. */
function written(board: Board): Map<string, FolderId[]> {
  const ways = new Map<string, FolderId[]>();
  for (const f of board.folderTree()) {
    if (f === null || !board.editable(f)) continue;
    for (const w of writings(board, f)) {
      const key = w.toLowerCase();
      ways.set(key, [...(ways.get(key) ?? []), f]);
    }
  }
  return ways;
}

/** `text` without the first folder written in it, trimmed, and that folder. Of the ways of writing a
 * folder that follow an `@` after a blank or at the start, the longest counts; one that may be several
 * folders, like none, stays in the text. It goes with the blanks before it, or at the start those after
 * it, as tags do. */
export function takeFolder(text: string, board: Board): [string, FolderId | undefined] {
  const f = folderIn(text, board);
  return f ? [without(text, f).trim(), f.folder] : [text.trim(), undefined];
}

/** Where the first folder written in `text` is, and which, as `takeFolder` takes it. */
export function folderIn(text: string, board: Board): (Span & { folder: FolderId }) | undefined {
  const ways = written(board);
  // What is written for a way is no longer than the way: in lower case it may be longer, as `İ` is.
  const most = Math.max(0, ...[...ways.keys()].map((w) => [...w].length));
  const chars = [...text];
  const at = starts(chars);
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] !== "@" || (i > 0 && !blank(chars[i - 1]))) continue;
    // And one more, to tell whether it ends there.
    const after = chars.slice(i + 1, i + 2 + most);
    // By where what is written may end, not by the length of a way, for `İ`.
    let longest: { length: number; folders: FolderId[] } | undefined;
    for (let length = 1; length <= Math.min(after.length, most); length++) {
      const folders = ends(after[length]) ? ways.get(after.slice(0, length).join("").toLowerCase()) : undefined;
      if (folders) longest = { length, folders };
    }
    if (longest?.folders.length !== 1) continue;
    return { from: at[i], to: at[i + 1 + longest.length], folder: longest.folders[0] };
  }
}

/** The folder being written in `text` where the caret is, at `caret`, to complete: where its `@` is and
 * what follows it, which has no blank or stop but `/` and ends there. */
export function folderAt(text: string, caret: number): { at: number; typed: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at < 0 || (at > 0 && !blank(before[at - 1]))) return null;
  const typed = before.slice(at + 1);
  return [...typed].some((c) => c !== "/" && endsTag(c)) || !ends(text[caret]) ? null : { at, typed };
}

/** A folder to complete one being written with, the shortest way of writing it that is only its, and
 * whether what is typed is a way of writing it already. */
export type FolderOption = { id: FolderId; written: string; full: boolean };

/** The folders the user can add to whose name has `typed` in it, any case, or with a `/` in it, a way of
 * writing them; those whose name starts with it first, then in the order of the folder list. Those that
 * have no way of writing only theirs are left out. */
export function foldersFor(board: Board, typed: string): FolderOption[] {
  const ways = written(board);
  const t = typed.toLowerCase();
  const all = board.folderTree().flatMap((f): (FolderOption & { first: boolean })[] => {
    if (f === null || !board.editable(f)) return [];
    const forms = writings(board, f);
    const name = board.folderName(f).toLowerCase();
    const own = forms.find((w) => ways.get(w.toLowerCase())!.length === 1);
    const has = t.includes("/") ? forms.some((w) => w.toLowerCase().includes(t)) : name.includes(t);
    const full = forms.some((w) => w.toLowerCase() === t);
    return own && has ? [{ id: f, written: own, full, first: name.startsWith(t) }] : [];
  });
  return [...all.filter((o) => o.first), ...all.filter((o) => !o.first)].map(({ id, written, full }) => ({ id, written, full }));
}

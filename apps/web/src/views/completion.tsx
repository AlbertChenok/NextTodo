// Completing a tag written as `#早` or a folder as `@装` in a field (docs/design/tags.md#加标签,
// docs/ui.md#其他).

import { Popover } from "radix-ui";
import { type ReactNode, type RefObject, useContext, useId, useState } from "react";
import { flushSync } from "react-dom";
import { folderAt, foldersFor } from "../domain/at-folder";
import { tagAt } from "../domain/tags";
import { useView } from "../session";
import { SafeAreaContext } from "../ui/feedback";
import { composing } from "../ui/keys";
import { FolderGlyph } from "./folder-look";
import { TagDot, useTagColor, useTags } from "./tags";

/** The most listed to complete one being written. */
const COMPLETIONS = 6;

/** What is listed: how it shows, what is written for it, and whether what is typed is it in full. */
type Option = { key: string; shows: ReactNode; put: string; full: boolean };

/** Those `#早` in `field` may be, over the field, the user's tags with it in their name, the most used
 * first; or for `@装`, the folders. Picked with a tap, or the arrow keys and Enter or Tab, it is written in
 * full and a blank after it. `text` is the field's, `onText` writes it. */
export function useCompletion(field: RefObject<HTMLTextAreaElement | null>, text: string, onText: (text: string) => void) {
  const tags = useTags();
  const color = useTagColor();
  const { board } = useView();
  const safe = useContext(SafeAreaContext);
  const id = useId();
  // What is written where the caret is, as of the text it was in: Esc, or the text being changed
  // otherwise, as by adding it, puts it away.
  const [writing, setWriting] = useState<{ text: string; mark: "#" | "@"; at: number; end: number; typed: string } | null>(null);
  const [active, setActive] = useState(-1);
  /** Looks again at what is written where the caret is: as it moves, and as the text changes, which
   * inserting text, as input methods do, may not count as a move. */
  const look = () => {
    const el = field.current!;
    const [value, caret] = [el.value, el.selectionStart];
    const tag = el.selectionStart === el.selectionEnd ? tagAt(value, caret) : null;
    const folder = el.selectionStart === el.selectionEnd && !tag ? folderAt(value, caret) : null;
    const w = tag ? { mark: "#" as const, ...tag } : folder && { mark: "@" as const, ...folder };
    setWriting(w ? { text: value, ...w, end: caret } : null);
    setActive(-1);
  };
  const typed = writing?.text === text ? writing.typed.toLowerCase() : null;
  const found: Option[] =
    typed === null
      ? []
      : writing!.mark === "#"
        ? tags
            .filter((u) => u.name.toLowerCase().includes(typed))
            .slice(0, COMPLETIONS)
            .map((u) => ({
              key: u.name,
              put: `#${u.name}`,
              full: u.name.toLowerCase() === typed,
              shows: (
                <>
                  <TagDot hex={color(u.name)} />
                  <span>#{u.name}</span>
                </>
              ),
            }))
        : foldersFor(board, typed)
            .slice(0, COMPLETIONS)
            .map((o) => ({
              key: o.id,
              put: `@${o.written}`,
              full: o.full,
              shows: (
                <>
                  <FolderGlyph board={board} id={o.id} size={16} />
                  <span>{board.place(o.id)}</span>
                </>
              ),
            }));
  // Written in full already, it needs no help.
  const options = found.length === 1 && found[0].full ? [] : found;
  const open = options.length > 0;
  const pick = (put: string) => {
    const { at, end } = writing!;
    const rest = text.slice(end);
    const written = `${put}${/^\s/u.test(rest) ? "" : " "}`;
    // In the field at once, for the caret to be after it before a key typed next goes in.
    flushSync(() => {
      onText(text.slice(0, at) + written + rest);
      setWriting(null);
    });
    const caret = at + written.length + (/^\s/u.test(rest) ? 1 : 0);
    field.current!.setSelectionRange(caret, caret);
  };
  /** Whether key `e` went to the list. */
  const key = (e: React.KeyboardEvent) => {
    if (!open || composing(e)) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const n = options.length;
      setActive(e.key === "ArrowDown" ? (active + 1) % n : active <= 0 ? n - 1 : active - 1);
    } else if ((e.key === "Enter" && active >= 0) || e.key === "Tab") pick(options[Math.max(active, 0)].put);
    else return false;
    e.preventDefault();
    return true;
  };
  const props = {
    role: "combobox",
    "aria-autocomplete": "list",
    "aria-expanded": open,
    "aria-controls": id,
    "aria-activedescendant": open && active >= 0 ? `${id}-${active}` : undefined,
    onSelect: look,
    onBlur: () => setWriting(null),
  } as const;
  /** The list, over `anchor`, the field. In a portal: the bar it is in may clip it. */
  const around = (anchor: ReactNode) => (
    <Popover.Root open={open} onOpenChange={(o) => !o && setWriting(null)}>
      <Popover.Anchor asChild>{anchor}</Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          id={id}
          role="listbox"
          className="menu suggest tag-suggest"
          side="top"
          align="start"
          collisionBoundary={safe}
          sideOffset={8}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.target === field.current && e.preventDefault()}
        >
          {options.map((o, i) => (
            <div
              key={o.key}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              className="menu-item"
              data-highlighted={i === active ? "" : undefined}
              onMouseMove={() => setActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(o.put)}
            >
              {o.shows}
            </div>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
  return { props, look, key, around };
}

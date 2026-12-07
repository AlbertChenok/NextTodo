// A task's title and description edited in its detail, and what to keep when changed elsewhere meanwhile.

import { Suspense, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Attachment } from "../api/types/Attachment";
import type { MutationId } from "../api/types/MutationId";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import type { Board } from "../domain/board";
import { filesIn, filesPasted, reference } from "../attach";
import { checkDescription, checkTitle } from "../domain/text";
import { useSession, useUndo } from "../session";
import { Seg } from "../ui/controls";
import { forUser, useFeedback } from "../ui/feedback";
import { app } from "../api/http";
import { reveal } from "../desktop";
import { composing } from "../ui/keys";
import { Description } from "../ui/lazy-markdown";
import { caretAt, sourceAt } from "../ui/md-caret";
import { ListButtons } from "../ui/md-lists";
import { OpenFully } from "../ui/Sheet";
import type { Adding } from "./attachments";
import { tr } from "../i18n";

/** Who the server's changes for AI jobs are by, as kept (`ACTOR` in crates/server/src/ai/mod.rs). */
export const AI_ACTOR = "AI 整理";

/** What a change was made through, as said: a token's name, or AI organizing's in the interface's
 * language. */
export const actorName = (via: string) => (via === AI_ACTOR ? tr("AI 整理") : via);

/** Who made a change: the user's own token, or someone else, by name or by their token, `Bob 的
 * Claude Code`; nobody named for the user themselves. */
export function source(board: Board, user: string, via: string | null): string | null {
  if (user === board.me) return via && actorName(via);
  return via ? tr("{{v1}} 的 {{via}}", { v1: board.name(user), via: actorName(via) }) : board.name(user);
}

/** Saves a text field; what `useCommit` gives back. */
type Save = (value: string) => { id: MutationId } | null;

/** An edit in progress and the text it started from. */
type Draft = { text: string; base: string };

/** What an edit left in its field, and whether that is the edit. */
type Kept = { value: string; mine: boolean };

/** Saves `mine`, edited from `base`, into a field of a task. When the field has changed elsewhere
 * meanwhile, asks whether to keep that or overwrite it. Overwriting can be undone, while giving up the
 * edit cannot, so closing the dialog overwrites; it overwrites whatever is there by the answer, which
 * undoing brings back. Gives what the field holds afterwards; nothing when the task is gone. */
function useKeepEdit(field: "title" | "description", what: string) {
  const { store } = useSession();
  const { confirm, snack } = useFeedback();
  const undo = useUndo();
  return async (id: TaskId, base: string, mine: string, save: Save): Promise<Kept | null> => {
    const current = () => store.getView().board.task(id);
    let t = current();
    if (!t) return null;
    // Nothing edited: what is there stays, whoever wrote it.
    if (mine === base) return { value: t[field], mine: false };
    if (t[field] !== base && t[field] !== mine) {
      const by = source(store.getView().board, t.updated_by, t.updated_via);
      const theirs = await confirm({
        title: tr("{{what}}在编辑期间已{{v1}}改过", { what, v1: by ? tr("被“{{by}}”", { by }) : tr("在别处") }),
        body: tr("对方现在的版本如下。保留对方的版本，本次修改将丢弃。"),
        detail: t[field],
        ok: tr("保留对方的"),
        cancel: tr("用我的覆盖"),
        danger: true,
      });
      t = current();
      if (!t) return null;
      if (theirs) return { value: t[field], mine: false };
      if (t[field] !== mine) {
        const r = save(mine);
        if (r) snack({ text: tr("已用本次修改覆盖{{what}}", { what }), action: tr("撤销"), onAction: () => undo(r.id) });
      }
      return { value: mine, mine: true };
    }
    if (t[field] !== mine) save(mine);
    return { value: mine, mine: true };
  };
}

/** The title, edited in place. */
export function Title({ task, onSave }: { task: Task; onSave: Save }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const { snack } = useFeedback();
  const keep = useKeepEdit("title", tr("标题"));
  // Where the cursor starts in the box: where the title was clicked.
  const caret = useRef(0);
  const placeCaret = useCallback((box: HTMLTextAreaElement | null) => box?.setSelectionRange(caret.current, caret.current), []);
  // Kept as soon as it is rendered: the details can close right after a blur, in the same go.
  const pending = useRef({ draft, task, onSave });
  useLayoutEffect(() => {
    pending.current = { draft, task, onSave };
  });
  /** Saves the edit, taking it out, so that leaving right after a blur does not save it again. */
  const finish = () => {
    const { draft: d, task: t, onSave: done } = pending.current;
    if (!d) return;
    pending.current.draft = null;
    const c = checkTitle(d.text);
    if (!c.ok) snack(c.error);
    else void keep(t.id, d.base, c.value, done);
  };
  // Closing the details by a swipe or the back button takes the box away without it losing focus.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- saves once, when leaving
  useEffect(() => finish, []);
  if (draft === null) {
    return (
      <h2 className="d-title">
        <button
          type="button"
          onClick={(e) => {
            // From the keyboard (no `detail`), at the end.
            const at = e.detail ? caretAt(e.clientX, e.clientY) : null;
            caret.current = at && at[0] === e.currentTarget.firstChild ? at[1] : task.title.length;
            setDraft({ text: task.title, base: task.title });
          }}
        >
          {task.title}
        </button>
      </h2>
    );
  }
  return (
    <textarea
      ref={placeCaret}
      className="title-edit"
      autoFocus
      rows={1}
      value={draft.text}
      aria-label={tr("标题")}
      onChange={(e) => setDraft({ ...draft, text: e.target.value.replace(/\n/g, "") })}
      onBlur={() => {
        finish();
        setDraft(null);
      }}
      onKeyDown={(e) => {
        if (composing(e)) return;
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          pending.current.draft = null;
          setDraft(null);
        }
      }}
    />
  );
}

/** The description: shown as Markdown with tickable checklists and the task's attachments referred to,
 * and edited as text where it is clicked, where pasting or dropping files adds them and refers to them.
 * An edit is saved when leaving the editor, also by switching to another task. While it is edited,
 * `onEditing` is given what puts text where the cursor is. */
/** A path on a computer written in a description: shown in the file manager by the desktop app, which
 * alone can (docs/desktop.md). */
function useShowPath() {
  const { snack } = useFeedback();
  return (written: string) =>
    app === "desktop" ? void reveal(written).catch((e: unknown) => snack(forUser(tr("在文件管理器中显示"), e))) : snack(tr("这是电脑上的路径，请在桌面 App 里点开"));
}

/** The description where the task can only be viewed: no editing, its checklist doesn't tick. */
export function DescriptionView({ task, attachments, onAttachment }: { task: Task; attachments: Attachment[]; onAttachment(a: Attachment): void }) {
  const showPath = useShowPath();
  return (
    <>
      <div className="d-sec">
        <h3>{tr("描述")}</h3>
      </div>
      <div className="group">
        <div className="md">
          <Suspense>
            <Description source={task.description} attachments={attachments} onAttachment={onAttachment} onPath={showPath} />
          </Suspense>
        </div>
      </div>
    </>
  );
}

export function DescriptionSection({
  task,
  attachments,
  onEditing,
  onSave,
  onFiles,
  onAttachment,
}: {
  task: Task;
  attachments: Attachment[];
  onEditing(insert: ((text: string) => void) | null): void;
  onSave: Save;
  onFiles(files: File[]): Adding;
  onAttachment(a: Attachment): void;
}) {
  // An empty one opens for writing: there is nothing to preview.
  const [draft, setDraft] = useState<Draft | null>(() => (task.description === "" ? { text: "", base: "" } : null));
  const showPath = useShowPath();
  // How many times another's description was taken instead of the draft: undo starts again from it.
  const [taken, setTaken] = useState(0);
  // Untouched, it follows the description as written elsewhere meanwhile.
  if (draft && draft.text === draft.base && task.description !== draft.base) {
    setDraft({ text: task.description, base: task.description });
    setTaken(taken + 1);
  }
  const area = useRef<HTMLTextAreaElement>(null);
  /** Where the cursor goes as the box opens, until it has. */
  const caret = useRef<number | null>(null);
  /** How tall the box's group was last, kept while the box is measured (below). */
  const held = useRef(0);
  const edit = (at: number) => {
    caret.current = at;
    held.current = group.current!.offsetHeight;
    setDraft({ text: task.description, base: task.description });
  };
  // As tall as what is written, as the preview: the text stays where it was clicked. The group keeps
  // its height while the box is measured, or the page, cut short, would scroll.
  useLayoutEffect(() => {
    const box = area.current;
    if (!box) return;
    const around = group.current!;
    around.style.minHeight = `${held.current}px`;
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight}px`;
    around.style.minHeight = "";
    held.current = around.offsetHeight;
    if (caret.current === null) return;
    box.focus({ preventScroll: true });
    box.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  });
  const openFully = useContext(OpenFully);
  const { snack } = useFeedback();
  const keep = useKeepEdit("description", tr("描述"));
  const pending = useRef({ draft, task, onSave });
  useEffect(() => {
    pending.current = { draft, task, onSave };
  });
  /** The save waiting for an answer, if any: leaving meanwhile does not save, or ask, a second time. */
  const saving = useRef<Promise<Kept | null>>(undefined);
  /** Saves the draft; gives what the description holds afterwards, or nothing when it was not saved. */
  const save = (d: Draft | null, t: Task, done: Save) => {
    if (d === null || saving.current) return saving.current;
    const c = checkDescription(d.text);
    if (!c.ok) return void snack(c.error);
    saving.current = keep(t.id, d.base, c.value, done).finally(() => (saving.current = undefined));
    return saving.current;
  };
  useEffect(
    () => () => {
      const { draft, task, onSave } = pending.current;
      void save(draft, task, onSave);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- saves once, when leaving
    [],
  );
  /** Puts `text` in place of what is from `from` to `to` in the editor, the cursor after it. */
  const insert = (text: string, [from, to]: [number, number]) => {
    // In the editor at once, for the cursor to be after it before a key typed next goes in.
    flushSync(() => setDraft((d) => d && { ...d, text: d.text.slice(0, from) + text + d.text.slice(to) }));
    area.current!.setSelectionRange(from + text.length, from + text.length);
  };
  useEffect(() => {
    if (draft === null) return;
    onEditing((text) => insert(text, [area.current!.selectionStart, area.current!.selectionEnd]));
    return () => onEditing(null);
  });
  /** Adds `files` and refers to them in place of what is selected; takes back the references to those
   * that could not be added, while still editing and as put. */
  const addHere = (files: File[], at: [number, number]) => {
    const { planned, added } = onFiles(files);
    if (!planned.length) return;
    insert(planned.map(reference).join(" "), at);
    void added.then((ids) => {
      const failed = planned.filter((p) => !ids.includes(p.id));
      if (failed.length) setDraft((d) => d && { ...d, text: failed.reduce((text, p) => text.replace(reference(p), ""), d.text) });
    });
  };
  /** Saves `d` and shows it as written, but for one too long to save; one left empty stays a box,
   * unless the preview was asked for. */
  const leave = (d: Draft, preview: boolean) => {
    void save(d, task, onSave);
    if (!checkDescription(d.text).ok) return;
    if (d.text !== "" || preview) setDraft(null);
    else if (d.base !== "") setDraft({ text: "", base: "" });
  };
  // Clicks on the heading and in the group are not elsewhere.
  const heading = useRef<HTMLDivElement>(null);
  const group = useRef<HTMLDivElement>(null);
  /** Where the click being made was pressed: one pressed in the box, as a selection made in it that
   * ends outside, is not elsewhere either. */
  const pressed = useRef<EventTarget | null>(null);
  /** A click on `to`, while editing: elsewhere, it saves the box and shows it as written. Not elsewhere
   * either, where it was pressed or where it ended: the attachments, and what opens over the details
   * (their menus, viewer and dialogs, a list to choose from), which can refer to one here; the phone's
   * sheet the details are in does not. A menu opens as it is pressed, and the click ends on the page. */
  const clicked = useRef<(to: Element) => void>(() => {});
  useLayoutEffect(() => {
    const keeps = (e: EventTarget | null) => {
      if (!(e instanceof Element)) return false;
      const over = e.closest("[role=dialog], [role=alertdialog], [role=menu], [role=listbox]");
      return !!e.closest(".attachments") || (!!over && !over.contains(area.current));
    };
    clicked.current = (to) => {
      const from = pressed.current;
      pressed.current = null;
      if (draft === null || from === area.current || heading.current?.contains(to) || group.current?.contains(to)) return;
      if (!keeps(from) && !keeps(to)) leave(draft, false);
    };
  });
  // Clicks, not presses: a finger scrolling the page leaves the box open.
  const editing = draft !== null;
  useEffect(() => {
    if (!editing) return;
    const press = (e: PointerEvent) => void (pressed.current = e.target);
    const click = (e: MouseEvent) => void (e.target instanceof Element && clicked.current(e.target));
    document.addEventListener("pointerdown", press, true);
    document.addEventListener("click", click, true);
    return () => {
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("click", click, true);
    };
  }, [editing]);
  const mode = (v: "view" | "edit") => {
    if (v === "edit") edit(task.description.length);
    else if (draft !== null) leave(draft, true);
  };
  /** Saves on leaving the box while still editing: what is saved, or kept instead, is the base from then on. */
  const blur = async () => {
    const kept = await save(draft, task, onSave);
    if (!kept) return;
    if (kept.mine) setDraft((d) => d && { ...d, base: kept.value });
    else {
      if (kept.value !== area.current?.value) setTaken((n) => n + 1);
      setDraft((d) => d && { text: kept.value, base: kept.value });
    }
  };
  return (
    <>
      <div ref={heading} className="d-sec">
        <h3>{tr("描述")}</h3>
        <Seg
          label={tr("描述")}
          small
          items={[
            ["view", tr("预览")],
            ["edit", tr("编辑")],
          ]}
          value={draft === null ? "view" : "edit"}
          onChange={mode}
        />
      </div>
      <div ref={group} className={draft === null ? "group" : "group writing"}>
        {draft === null ? (
          <div
            className="md"
            onClick={(e) => {
              // Links and references open, and text being selected stays so.
              if ((e.target instanceof Element && e.target.closest("a, .ref-chip")) || !getSelection()?.isCollapsed) return;
              // Between the blocks, at the end.
              const at = e.target === e.currentTarget ? null : caretAt(e.clientX, e.clientY);
              const text = at && at[0].nodeType === Node.TEXT_NODE && e.currentTarget.contains(at[0]);
              edit(text ? sourceAt(task.description, e.currentTarget, ...at) : task.description.length);
            }}
          >
            <Suspense>
              <Description source={task.description} attachments={attachments} onChange={onSave} onAttachment={onAttachment} onPath={showPath} />
            </Suspense>
          </div>
        ) : (
          <textarea
            ref={area}
            className="md-edit"
            value={draft.text}
            placeholder={tr("支持 Markdown，以 - [ ] 开头为清单项")}
            onChange={(e) => setDraft({ ...draft, text: e.target.value })}
            onFocus={openFully}
            onBlur={() => void blur()}
            onPaste={(e) => {
              const files = filesPasted(e.clipboardData);
              if (!files.length) return;
              e.preventDefault();
              addHere(files, [e.currentTarget.selectionStart, e.currentTarget.selectionEnd]);
            }}
            onDrop={(e) => {
              const files = filesIn(e.dataTransfer);
              if (!files.length) return;
              e.preventDefault();
              addHere(files, [e.currentTarget.selectionStart, e.currentTarget.selectionStart]);
            }}
          />
        )}
        {draft !== null && <ListButtons key={taken} area={area} />}
      </div>
    </>
  );
}

// The quick-add bar: adds tasks to a folder or hands content to AI organizing, with attachments if
// any. In the calendar, new tasks are due on the day picked, at its time if it has one.

import { ArrowUp, CalendarDays, ChevronDown, ChevronUp, Folder as FolderIcon, Paperclip, Sparkles } from "lucide-react";
import { Dialog } from "radix-ui";
import { useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { v7 as uuidv7 } from "uuid";
import { useLocation, useSearchParams } from "wouter";
import { NextTodo, inCard } from "../mobile";
import { app } from "../api/http";
import type { AiJobId } from "../api/types/AiJobId";
import type { FolderId } from "../api/types/FolderId";
import type { MutationId } from "../api/types/MutationId";
import type { Op } from "../api/types/Op";
import type { TaskId } from "../api/types/TaskId";
import { type TaskFields, newTaskKeys } from "../domain/apply";
import { aiReady, setAiMode, useAiMode, useAiVision } from "../ai";
import { day, formatDay, localTime } from "../domain/dates";
import { folderIn, takeFolder } from "../domain/at-folder";
import { tagsIn, takeTags } from "../domain/tags";
import { type Span, blank, checkJobText, checkTitle, without } from "../domain/text";
import { findDue } from "../domain/when";
import { nowOf } from "../domain/board";
import { useCommit, useConnection, useSession, useView, useWeekStart } from "../session";
import { type FilterPage, useFilter } from "../next-filter";
import { dueWithDefaults, jobReminders } from "../remind-settings";
import { addOps, draggingFiles, filesIn, filesPasted, isPicture, plan, seesAny, unseen } from "../attach";
import { type Setting, type Staged, draft, keepDraft, keepSetting, keepStaged, onDrafts, setting, stagedFiles } from "../sync/drafts";
import { dropFiles } from "../sync/files";
import { useBack } from "../ui/back";
import { RootContext, Tip, useFeedback, useFloor } from "../ui/feedback";
import { useNow } from "../ui/hooks";
import { Icon } from "../ui/icons";
import { composing, isSendKey, useEnterSends } from "../ui/keys";
import { useLeave } from "../ui/leave";
import { addedTo, pickAddTo, useAddTo } from "./add-to";
import { ChooseFiles, StagedFiles, useKeepFiles } from "./attachments";
import { type AddedDue, DueEditor } from "./due";
import { useMarking } from "./marks";
import { assignable } from "./share";
import { type Chip, NewTaskPage, SetChips } from "./new-task";
import { settingsUrl } from "./nav";
import { FolderPicker } from "./pickers";
import { useCompletion } from "./completion";
import { tr } from "../i18n";

/** What a quick add sent: its changes, and the task it added or the AI job it asked for. */
/** What was sent: a task, into a folder, or an AI job. */
export type Sent = { changes: MutationId[] } & ({ task: TaskId; into: FolderId | null; job?: never } | { job: AiJobId; task?: never });

/** Where the quick add bar keeps its draft and files: one in the calendar, one in each folder, and one
 * for what is next, which adds to a folder picked beside it. */
export const quickAddPlace = (folder?: FolderId | null, on?: string) => (on !== undefined ? "calendar" : folder === undefined ? "next" : (folder ?? "root"));

/** Task `id`'s row or block, out of sight on the page, above the list's top or `under` the bar floating
 * over it: scrolled into the middle and flashed. */
function bringIn(id: TaskId, under: HTMLElement | null, flash: (ids: TaskId[]) => void) {
  const el = document.querySelector(`[data-task="${id}"]`);
  if (!el) return;
  const box = el.getBoundingClientRect();
  let [top, bottom] = [0, innerHeight];
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (!/auto|scroll/.test(getComputedStyle(p).overflowY)) continue;
    const seen = p.getBoundingClientRect();
    [top, bottom] = [Math.max(top, seen.top), Math.min(bottom, seen.bottom)];
    break;
  }
  if (under) bottom = Math.min(bottom, under.getBoundingClientRect().top);
  if (box.top >= top && box.bottom <= bottom) return;
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  flash([id]);
}

/** `text` with what is written at `spans` marked, behind the field showing it. */
function Marked({ text, spans, scroller }: { text: string; spans: Span[]; scroller: React.Ref<HTMLDivElement> }) {
  const pieces: React.ReactNode[] = [];
  let at = 0;
  for (const s of [...spans].sort((a, b) => a.from - b.from)) {
    if (s.from < at) continue;
    pieces.push(text.slice(at, s.from), <mark key={s.from}>{text.slice(s.from, s.to)}</mark>);
    at = s.to;
  }
  pieces.push(text.slice(at));
  return (
    <div ref={scroller} className="qa-marks" aria-hidden>
      {pieces}
    </div>
  );
}

/** Files dragged in anywhere on the page but on the details, which take them for their task, for `add`
 * as they are dropped; while they are dragged there, `on`. None while `off`. */
function useDropAnywhere(add: (files: File[]) => unknown, off: boolean) {
  const [on, setOn] = useState(false);
  const latest = useRef(add);
  useEffect(() => {
    latest.current = add;
  });
  useEffect(() => {
    if (off) return;
    const ours = (e: DragEvent) => draggingFiles(e) && !(e.target instanceof Element && e.target.closest(".detail"));
    // Entering an element leaves the one before; out of the page once as many as went in are left.
    let depth = 0;
    const enter = (e: DragEvent) => draggingFiles(e) && depth++;
    const leave = (e: DragEvent) => draggingFiles(e) && --depth === 0 && setOn(false);
    const over = (e: DragEvent) => {
      setOn(ours(e));
      if (ours(e)) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      depth = 0;
      setOn(false);
      if (!ours(e)) return;
      e.preventDefault();
      void latest.current(filesIn(e.dataTransfer));
    };
    document.addEventListener("dragenter", enter);
    document.addEventListener("dragleave", leave);
    document.addEventListener("dragover", over);
    document.addEventListener("drop", drop);
    return () => {
      document.removeEventListener("dragenter", enter);
      document.removeEventListener("dragleave", leave);
      document.removeEventListener("dragover", over);
      document.removeEventListener("drop", drop);
      setOn(false);
    };
  }, [off]);
  return on;
}

/** Adds tasks by typing, or, switched to AI organizing with ✦, has AI organize what is written into
 * tasks; that text can be expanded to write at length. Files pasted or dropped in go with what is
 * added. In a folder (`null` for the root) it adds there; elsewhere to a folder picked beside it, as
 * `add-to.ts` keeps it. In the calendar, `on` the day picked there, a task is due that day, with the
 * defaults for a due date; AI organizing there also receives the day and time if picked. Hidden by
 * `hide`, it keeps what it has, the folder picked and the files still being saved. `onSent` hears of
 * what each add sent. `at` a time picked on the day, it is due then; the field takes the focus each time `writing`
 * counts up while it is shown. A task added due on another day than `on` turns the calendar to it, by
 * `onDay`. */
export function QuickAdd({
  folder,
  on,
  at = null,
  writing = 0,
  hide = false,
  floats = false,
  onSent,
  onDay,
}: {
  folder?: FolderId | null;
  on?: string;
  onDay?: (date: string) => void;
  /** On a phone's page, over its bottom: the snackbar keeps above it. */
  floats?: boolean;
  at?: string | null;
  writing?: number;
  hide?: boolean;
  onSent?: (sent: Sent) => void;
}) {
  const { board } = useView();
  const commit = useCommit();
  const { snack } = useFeedback();
  const { user } = useSession();
  const place = quickAddPlace(folder, on);
  const [title, setTitle] = useState(() => draft(user.id, place));
  const edit = (text: string) => {
    setTitle(text);
    keepDraft(user.id, place, text);
  };
  // What is set for the task besides its title (docs/ui.md#其他), kept with the text.
  const [set, setSet] = useState(() => setting(user.id, place));
  const keepSet = (s: Setting) => setSet(keepSetting(user.id, place, s));
  const [staged, setStaged] = useState(() => stagedFiles(user.id, place));
  const stage = (files: Staged[]) => {
    setStaged(files);
    keepStaged(user.id, place, files);
  };
  // An AI job turned down comes back here, also from another tab; the box of another tab is kept too.
  useEffect(
    () =>
      onDrafts(() => {
        setTitle(draft(user.id, place));
        setStaged(stagedFiles(user.id, place));
        setSet(setting(user.id, place));
      }),
    [user.id, place],
  );
  const keepFiles = useKeepFiles();
  const addFiles = async (files: File[]) => {
    if (!files.length) return;
    const kept = await keepFiles(plan(files, staged.map((f) => f.name), snack));
    // As they are now: more may have come meanwhile. None once signed out, when the drafts are gone.
    if (kept.length) stage([...stagedFiles(user.id, place), ...kept]);
  };
  const unstage = (f: Staged) => {
    stage(staged.filter((s) => s.id !== f.id));
    void dropFiles(user.id, [f.id]);
  };
  /** What pasting files does in the box's text. */
  const files = {
    onPaste: (e: React.ClipboardEvent) => {
      const list = filesPasted(e.clipboardData);
      if (!list.length) return;
      e.preventDefault();
      void addFiles(list);
    },
  };
  const dropping = useDropAnywhere(addFiles, hide);
  /** Whether the files staged can go; one the server turned down has to be taken out first. */
  const canSend = () => {
    const refused = staged.find((f) => f.error);
    if (refused) snack(tr("“{{name}}”上传失败，去掉后再提交", { name: refused.name }));
    return !refused;
  };
  // The device remembers the mode last used.
  const canOrganize = !inCard || on === undefined;
  const ai = useAiMode() && canOrganize;
  const now = useNow();
  const weekStart = useWeekStart();
  // AI organizing reads the time itself (docs/design/dates.md#写在标题里的时间).
  const named = ai ? undefined : folderIn(title, board);
  const taken: Span[] = ai ? [] : [...tagsIn(title), ...(named ? [named] : [])];
  // Not once the due is set or cleared in its panel, which it then goes by.
  const written = ai || set.due !== undefined ? null : findDue(title, nowOf(now), weekStart, set.plain, taken);
  const due = written ? dueWithDefaults(board, written.date, written.time) : (set.due ?? undefined);
  const marks: Span[] = [...(written ? [written] : []), ...taken];
  const [dating, setDating] = useState(false);
  const [full, setFull] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const { flash } = useMarking();
  const [enterSends] = useEnterSends();
  const online = useConnection() === "online";
  const vision = useAiVision(user.id, online && ai && staged.some((f) => isPicture(f.type)));
  const hidden = ai && vision !== undefined ? unseen(staged, vision) : undefined;
  const toVision = ai && vision === false ? () => navigate(settingsUrl("ai")) : undefined;
  // Pictures the model sees say it all: AI organizing needs no text with them (docs/ai.md#附件).
  const empty = blank(title) && !(ai && vision !== undefined && seesAny(staged, vision));
  // The calendar's, the panel's agenda too, apart from “接下来”'s.
  const page: FilterPage = on === undefined ? "next" : "calendar";
  const target = useAddTo(board, page);
  const filter = useFilter(board, page);
  // Under a filter by tags, written in to start with, for a task added to show (docs/design/tags.md#加标签).
  const prefill = folder === undefined && !inCard ? filter.tags.map((g) => `#${g} `).join("") : "";
  const [picking, setPicking] = useState(false);
  const [tall, setTall] = useState(false);
  const [expanded, setExpanded] = useState(false);
  // Until one is picked or fixed, the first folder the page's filter lists, so that a new task shows there.
  const into =
    folder !== undefined ? folder : target !== undefined ? target : (board.folderTree().find((f) => filter.folders.includes(f) && board.editable(f)) ?? null);
  // Where it goes: the folder written in it, unless that is all there is.
  const goes = named && !blank(without(title, named)) ? named.folder : into;
  const when = on && `${formatDay(day(on).getTime(), new Date())}${at ? ` ${at}` : ""}`;
  const area = useRef<HTMLTextAreaElement>(null);
  const focus = () => area.current?.focus();
  // Not for taps before it was shown, as when the panel comes back to the calendar.
  const wrote = useRef(writing);
  useEffect(() => {
    if (writing === wrote.current) return;
    wrote.current = writing;
    area.current?.focus();
  }, [writing]);
  const form = useRef<HTMLFormElement>(null);
  useFloor(form, floats);
  const completion = useCompletion(area, title, edit);
  // Narrower than this, the buttons beside the field would leave it a few characters: they go below
  // it, and only while it is in use.
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = form.current!;
    const measure = () => setNarrow(el.clientWidth < 480);
    // Before the first paint too: the observer's first word comes a frame late, and the buttons would
    // flash as each page opens.
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(el);
    return () => resized.disconnect();
  }, []);
  // In use from when the focus comes in. With nothing in it, until a tap, or the focus, goes elsewhere in
  // the page (not to a menu or a dialog the bar opened; away from the page, to choose a file say, does
  // not count), or the keyboard goes down: then the field loses the focus too, so that on a phone the
  // keyboard and the buttons come and go together. With something in it, the buttons stay anyway. Not
  // in use on the tap itself: the buttons coming in would move the field from under the finger, and
  // the tap, landing beside it, send the keyboard down.
  const [active, setActive] = useState(false);
  const idle = (title === "" || title === prefill) && !staged.length && Object.entries(set).every(([k, v]) => k === "plain" || v === null);
  // The quick add card is in use whenever it is up.
  const layered = narrow || inCard;
  const folds = narrow && !inCard;
  const shut = folds && !active && idle;
  const leave = useEffectEvent(() => {
    if (!idle) return;
    if (title) edit("");
    setActive(false);
    area.current!.blur();
  });
  useEffect(() => {
    if (!active) return;
    const away = (e: Event) =>
      e.target instanceof Element && !form.current!.contains(e.target) && !e.target.closest('[role="menu"], [role="dialog"]') && leave();
    addEventListener("pointerdown", away, true);
    addEventListener("focusin", away, true);
    return () => {
      removeEventListener("pointerdown", away, true);
      removeEventListener("focusin", away, true);
    };
  }, [active]);
  // The keyboard gone down, where the buttons fold: the page has back the height it had as the field
  // took the focus, after the keyboard took some of it. Turned meanwhile, it can't tell, and leaves it.
  useEffect(() => {
    if (!active || !folds) return;
    const view = visualViewport!;
    const { width, height } = view;
    let up = false;
    const resized = () => {
      if (view.width !== width) return view.removeEventListener("resize", resized);
      if (view.height < height - 100) up = true;
      else if (up && document.activeElement === area.current) leave();
    };
    view.addEventListener("resize", resized);
    return () => view.removeEventListener("resize", resized);
  }, [active, folds]);
  // Android's quick add card opens with `?add` to type a new task straight away, and so does the
  // desktop app's panel each time it opens: on Android with the keyboard up, which focusing alone does
  // not bring.
  const [params] = useSearchParams();
  const [location, navigate] = useLocation();
  const asked = params.has("add");
  useEffect(() => {
    if (!asked) return;
    focus();
    if (app === "android") void NextTodo.showKeyboard();
    navigate(location, { replace: true });
  }, [asked, location, navigate]);
  // As tall as the text, up to the height the style allows, and then it scrolls; past three lines
  // AI organizing's can be expanded. Again when its width changes, as on turning the phone, which
  // moves where the lines break.
  useLayoutEffect(() => {
    const el = area.current!;
    const fit = () => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
      const style = getComputedStyle(el);
      setTall((el.scrollHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)) / parseFloat(style.lineHeight) > 3);
    };
    fit();
    let width = el.clientWidth;
    const resized = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    resized.observe(el);
    return () => resized.disconnect();
  }, [title]);

  const switchMode = async () => {
    if (!ai && !(await aiReady(user.id))) {
      snack(tr("先选好 AI 整理用的模型"));
      return navigate(settingsUrl("ai"));
    }
    await setAiMode(!ai);
    requestAnimationFrame(focus);
  };

  /** Hands the text to AI organizing, with the files staged, in one change: the job starts once they
   * are uploaded. Whether it went. */
  const organize = () => {
    // To the folder written in it, unless that is all there is.
    const [rest, named] = takeFolder(title, board);
    const taken = rest !== "" && named !== undefined;
    const to = taken ? named : into;
    const c = checkJobText(taken ? rest : title);
    if (!c.ok) {
      snack(c.error);
      return false;
    }
    if (!canSend()) return false;
    const id = uuidv7();
    const reminders = jobReminders(board);
    const op: Op = {
      op: "ai_job.create",
      id,
      text: c.value,
      local_time: localTime(new Date()),
      ...(to && { folder_id: to }),
      ...(reminders && { reminders }),
      ...(on && { day: on, ...(at && { time: at }) }),
    };
    const made = commit([op, ...addOps(staged, { job_id: id })]);
    if (!made) return false;
    edit(prefill);
    stage([]);
    keepSet({});
    if (folder === undefined) addedTo(board, page, into);
    snack(tr("已交给 AI 添加"));
    onSent?.({ changes: [made.id], job: id });
    return true;
  };

  /** The due and reminders as the panel set them: the due written in the text goes from it. */
  const fixDue = (s: AddedDue) => {
    if (written) edit(without(title, written));
    keepSet({ ...set, due: s.due, start_reminders: s.start_reminders, remind_at: s.remind_at });
  };
  /** The reminders as the new task page's row of them sets them: the due written in the text goes from
   * it too, should they be the due's. */
  const remind = (f: TaskFields) => {
    if (f.due !== undefined && written) edit(without(title, written));
    keepSet({
      ...set,
      ...(f.due !== undefined && { due: f.due }),
      ...(f.start_reminders && { start_reminders: f.start_reminders }),
      ...(f.remind_at && { remind_at: f.remind_at }),
    });
  };
  const openChip = (c: Chip) => (c === "due" || c === "reminders" ? setDating(true) : setFull(true));
  const clearChip = (c: Chip) => {
    if (c === "due") {
      // Written in the text, it stays there, as words; set in the panel, the task has none.
      return keepSet(written ? { ...set, plain: [...(set.plain ?? []), title.slice(written.from, written.to)] } : { ...set, due: null });
    }
    if (c === "reminders") {
      if (written) edit(without(title, written));
      const bare = due && { date: due.date, ...(due.time && { time: due.time }), ...(due.repeat && { repeat: due.repeat }) };
      return keepSet({ ...set, due: bare ?? set.due, start_reminders: undefined, remind_at: undefined });
    }
    keepSet({ ...set, [c]: undefined, ...(c === "start" && { start_time: undefined, start_reminders: undefined }), ...(c === "before" && { made: undefined }) });
  };
  // A tap into the time recognized leaves it as words, in this draft.
  const tapped = (e: React.MouseEvent<HTMLTextAreaElement>) => {
    const { selectionStart: a, selectionEnd: b } = e.currentTarget;
    if (written && a === b && a > written.from && a < written.to) keepSet({ ...set, plain: [...(set.plain ?? []), title.slice(written.from, written.to)] });
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (empty) return;
    if (ai) return void organize();
    add();
  };

  /** Adds the task as written and set. Whether it was. */
  const add = () => {
    // The due, the folder and the tags written in it, unless it would be left without a title.
    const text = written && !blank(without(title, written)) ? without(title, written) : title;
    const [rest, named] = takeFolder(text, board);
    const taken = rest !== "" && named !== undefined;
    const to = taken ? named : into;
    const unfiled = taken ? rest : text;
    const [left, tags] = takeTags(unfiled);
    const c = checkTitle(left || unfiled);
    if (!c.ok) {
      snack([...title.trim()].length > 200 && canOrganize ? tr("{{error}}；长段文字可点 ✦ 交给 AI 添加", { error: c.error }) : c.error);
      return false;
    }
    if (!canSend()) return false;
    const id = uuidv7();
    // None when cleared in the panel; the calendar's day when not set.
    const given = text === title ? set.due : due;
    const root = board.sharedRoot(to);
    const tagged = [...new Set([...(set.tags ?? []), ...(left ? tags : [])])];
    // In order among the tasks new in its folder: those made on the new task page, then this one.
    const fresh = [...(set.made ?? []), { id, folder: to }];
    const key = (n: TaskId, folder: FolderId | null) => {
      const same = fresh.filter((f) => f.folder === folder);
      return newTaskKeys(board, folder, same.length)[same.findIndex((f) => f.id === n)];
    };
    const made = (set.made ?? []).map((m): Op => ({ op: "task.create", id: m.id, title: m.title, sort_key: key(m.id, m.folder), ...(m.folder && { folder_id: m.folder }) }));
    const op: Op = {
      op: "task.create",
      id,
      title: c.value,
      sort_key: key(id, to),
      ...(to && { folder_id: to }),
      ...(given ? { due: given } : given === undefined && on && { due: dueWithDefaults(board, on, at ?? undefined) }),
      ...(tagged.length > 0 && { tags: tagged }),
      ...(set.description && { description: set.description }),
      ...(set.start && { start: set.start, ...(set.start_time && { start_time: set.start_time }) }),
      ...(set.start && set.start_reminders?.length && { start_reminders: set.start_reminders }),
      ...(set.remind_at?.length && { remind_at: set.remind_at }),
      // As a task moved there: those who can be assigned it there, and after those it can be linked to.
      ...(root && set.assignees?.length && { assignees: set.assignees.filter((u) => assignable(board, root).includes(u)) }),
    };
    // After those still there: one deleted meanwhile, elsewhere say, is not waited for.
    const after = (set.before ?? []).flatMap((b): Op[] => {
      const there = board.task(b);
      const at = there ? there.folder_id : set.made?.find((m) => m.id === b)?.folder;
      return at !== undefined && board.sharedRoot(at) === root ? [{ op: "dep.add", before: b, after: id }] : [];
    });
    const sent = commit([...made, op, ...after]);
    if (!sent) return false;
    const changes = [sent.id];
    // Each file in a change of its own: one the server turns down leaves the task and the others.
    for (const f of staged) {
      const added = commit(addOps([f], { task_id: id }));
      if (added) changes.push(added.id);
    }
    edit(prefill);
    stage([]);
    keepSet({});
    if (folder === undefined) addedTo(board, page, into);
    snack(to === into ? tr("已添加“{{value}}”", { value: c.value }) : tr("已添加到“{{folder}}”", { folder: board.folderName(to) }));
    onSent?.({ changes, task: id, into: to });
    if (on !== undefined && given && given.date !== on) onDay?.(given.date);
    // Once the page shows it.
    requestAnimationFrame(() => bringIn(id, floats ? form.current : null, flash));
    return true;
  };

  // A title is one line, so Enter adds it; AI organizing's text has many, sent by the keys set on the
  // device. Not while an input method is still composing.
  const enter = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (ai ? isSendKey(e, enterSends) : e.key === "Enter" && !composing(e)) {
      e.preventDefault();
      e.currentTarget.form!.requestSubmit();
    }
  };
  const pick = folder === undefined && (
    <button type="button" className="qa-btn folder" onClick={() => setPicking(true)}>
      <Icon of={FolderIcon} size={16} />
      <span>{board.folderName(into)}</span>
    </button>
  );
  const send = (
    <Tip label={ai ? tr("交给 AI 添加") : tr("添加")}>
      <button type="submit" className="qa-btn icon send" disabled={empty}>
        <Icon of={ArrowUp} size={18} width={2.2} />
      </button>
    </Tip>
  );
  const clip = (
    <ChooseFiles className="qa-btn icon" label={tr("添加附件")} onAdd={(list) => void addFiles(list)}>
      <Icon of={Paperclip} size={16} />
    </ChooseFiles>
  );
  // Not taking the focus from the text: on a phone the keyboard would go down and come up again.
  const spark = canOrganize && (
    <Tip label={tr("AI 添加")}>
      <button type="button" className={`qa-btn icon${ai ? " on" : ""}`} aria-pressed={ai} onMouseDown={(e) => e.preventDefault()} onClick={() => void switchMode()}>
        <Icon of={Sparkles} size={16} />
      </button>
    </Tip>
  );
  // Set, it has the fill of a chip.
  const dated = !ai && (
    <Tip label={tr("截止时间")}>
      <button type="button" className={`qa-btn icon${due ? " set" : ""}`} onClick={() => setDating(true)}>
        <Icon of={CalendarDays} size={16} />
      </button>
    </Tip>
  );
  const unfold = !ai && (
    <Tip label={tr("展开")}>
      <button type="button" className="qa-btn icon" onClick={() => setFull(true)}>
        <Icon of={ChevronUp} size={18} />
      </button>
    </Tip>
  );
  const expand = ai && tall && (
    <Tip label={tr("展开编辑")}>
      <button type="button" className="qa-btn icon expand" onClick={() => setExpanded(true)}>
        <Icon of={ChevronUp} size={18} />
      </button>
    </Tip>
  );

  return (
    <>
      <form
        ref={form}
        className={`quick-add${layered ? " layered" : ""}${shut ? " shut" : ""}`}
        hidden={hide}
        onSubmit={submit}
        onFocus={() => setActive(true)}
      >
        {dropping && <div className="drop-cover">{tr("松开添加附件")}</div>}
        <div className="qa-field">
          <StagedFiles files={staged} unseen={hidden} toVision={toVision} onRemove={unstage} />
          {!ai && <SetChips set={set} due={due} board={board} now={now} onOpen={openChip} onClear={clearChip} />}
          {/* A title pasted on many lines is joined into one. */}
          {completion.around(
            <div className="qa-input">
              {marks.length > 0 && <Marked text={title} spans={marks} scroller={scroller} />}
              <textarea
              {...completion.props}
              onPaste={files.onPaste}
              onClick={tapped}
              onScroll={(e) => scroller.current && (scroller.current.scrollTop = e.currentTarget.scrollTop)}
              ref={area}
              rows={1}
              value={title}
              onFocus={() => title === "" && prefill && edit(prefill)}
              onChange={(e) => (edit(ai ? e.target.value : e.target.value.replace(/[\r\n]/g, "")), completion.look())}
              onKeyDown={(e) => completion.key(e) || enter(e)}
              placeholder={when ? /^\d/.test(when) ? tr("添加到 {{when}}", { when }) : tr("添加到{{when}}", { when }) : ai ? tr("交给 AI 添加事项") : tr("添加事项")}
              autoComplete="off"
              enterKeyHint={ai ? undefined : "done"}
              aria-label={ai ? tr("交给 AI 添加的内容") : when ? tr("新事项标题，截止{{when}}", { when }) : tr("新事项标题")}
            />
            </div>,
          )}
        </div>
        {layered ? (
          <div className="qa-row" inert={shut}>
            <div className="qa-row-in">
              <div className="qa-btns">
                {clip}
                {spark}
                {dated}
                {unfold}
                {expand}
              </div>
              <div className="qa-btns">
                {pick}
                {send}
              </div>
            </div>
          </div>
        ) : (
          <div className="qa-side">
            {expand}
            <div className="qa-btns">
              {clip}
              {spark}
              {dated}
              {unfold}
              {pick}
              {send}
            </div>
          </div>
        )}
      </form>
      {expanded && (
        <Editor
          text={title}
          staged={staged}
          unseen={hidden}
          toVision={toVision}
          files={files}
          onEdit={edit}
          onUnstage={unstage}
          onEnter={enter}
          onSubmit={() => !empty && organize() && setExpanded(false)}
          onClose={() => setExpanded(false)}
          clip={clip}
        >
          {pick}
          {send}
        </Editor>
      )}
      {full && (
        <NewTaskPage
          title={title}
          onTitle={edit}
          set={set}
          onSet={keepSet}
          due={set.due === null ? undefined : (due ?? (on !== undefined ? dueWithDefaults(board, on, at ?? undefined) : undefined))}
          onReminders={remind}
          into={goes}
          onFolder={folder === undefined ? () => setPicking(true) : undefined}
          onDue={() => setDating(true)}
          staged={staged}
          onUnstage={unstage}
          clip={clip}
          canAdd={!blank(title)}
          onAdd={() => add() && setFull(false)}
          onClose={() => setFull(false)}
        />
      )}
      {dating && (
        <DueEditor
          due={due ?? null}
          start={set.start ?? null}
          startTime={set.start_time}
          endedAs={null}
          others={0}
          adding={{ day: on, time: at ?? undefined, start_reminders: set.start_reminders ?? [], remind_at: set.remind_at ?? [] }}
          onSave={fixDue}
          onClose={() => setDating(false)}
        />
      )}
      {picking && <FolderPicker mode="add" current={into} onPick={(f) => pickAddTo(user.id, page, f)} onClose={() => setPicking(false)} />}
    </>
  );
}

/** AI organizing's text on a page of its own, to write at length: full screen on a phone, a large
 * window on a computer. Kept outside the bar's form, which would otherwise get its submits too. */
function Editor(props: {
  text: string;
  staged: Staged[];
  unseen?: Map<string, string>;
  toVision?: () => void;
  /** What pasting files does. */
  files: { onPaste(e: React.ClipboardEvent): void };
  onEdit(text: string): void;
  onUnstage(f: Staged): void;
  onEnter(e: React.KeyboardEvent<HTMLTextAreaElement>): void;
  onSubmit(): void;
  onClose(): void;
  /** The button to add files, at the start of the foot. */
  clip: React.ReactNode;
  children: React.ReactNode;
}) {
  const root = useContext(RootContext);
  const area = useRef<HTMLTextAreaElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  useLeave([scrim, page]);
  useBack("dialog", props.onClose);
  return (
    <Dialog.Root open onOpenChange={(o) => !o && props.onClose()}>
      <Dialog.Portal container={root}>
        <Dialog.Overlay ref={scrim} className="modal-scrim enter" />
        <Dialog.Content
          ref={page}
          className="editor enter"
          aria-describedby={undefined}
          // Goes on writing where the text ends. Without scrolling: the page is still sliding in, and
          // the app would scroll to where it is now.
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            const el = area.current!;
            el.focus({ preventScroll: true });
            el.setSelectionRange(el.value.length, el.value.length);
          }}
          asChild
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              props.onSubmit();
            }}
          >
            <div className="modal-head">
              <Dialog.Title asChild>
                <h3>{tr("AI 添加")}</h3>
              </Dialog.Title>
              <Tip label={tr("收起")}>
                <Dialog.Close className="icon-btn">
                  <Icon of={ChevronDown} />
                </Dialog.Close>
              </Tip>
            </div>
            <StagedFiles files={props.staged} unseen={props.unseen} toVision={props.toVision} onRemove={props.onUnstage} />
            <textarea
              ref={area}
              value={props.text}
              onChange={(e) => props.onEdit(e.target.value)}
              onKeyDown={props.onEnter}
              onPaste={props.files.onPaste}
              placeholder={tr("交给 AI 添加事项")}
              aria-label={tr("交给 AI 添加的内容")}
            />
            <div className="editor-foot">
              {props.clip}
              {props.children}
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

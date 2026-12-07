// Rows in lists: tasks, folders, and the folder view's tasks with the dependency rail on the left.

import { ArrowUpRight, Ban, CalendarClock, CheckCheck, ChevronDown, ChevronRight, Clock, Copy, FolderInput, Check as CheckIcon, PanelRightOpen, Paperclip, Repeat, RotateCcw, SkipForward, Trash2 } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FolderId } from "../api/types/FolderId";
import type { Op } from "../api/types/Op";
import type { Folder } from "../api/types/Folder";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import type { Board, Dated } from "../domain/board";
import { dueAfterLabel, dueKind, dueLabel, isoDate, startLabel, upperFirst } from "../domain/dates";
import { plainRail, railLayout } from "../domain/rail";
import { doneToday, skippable } from "../domain/repeat";
import { moves } from "../domain/reorder";
import { inPanel } from "../desktop";
import { useCommit, useCountdown, useView } from "../session";
import { Tip, useFeedback } from "../ui/feedback";
import { useWide } from "../ui/hooks";
import { Box, Check } from "../ui/controls";
import { Icon, Inbound, Outbound } from "../ui/icons";
import { ContextMenu, type MenuItem } from "../ui/menu";
import { useKept } from "../kept";
import { useChoice } from "./batch";
import { nearest, useRowDrag } from "./drag";
import { FolderContextMenu } from "./FolderMenu";
import { useFolderView } from "./nav";
import { useMarks } from "./marks";
import { FolderPicker } from "./pickers";
import { FolderGlyph, styled, useTaskColor } from "./folder-look";
import { tint } from "../ui/tint";
import { Avatars, FolderName } from "./share";
import { TagsMeta } from "./tags";
import { useFolderPaths } from "../widget";
import { tr } from "../i18n";

export interface RowActions {
  open(t: Task): void;
  /** Opens the task's folder and shows it there. */
  reveal(t: Task): void;
  toggle(t: Task): void;
  /** Stops a repeating task so that it is done. */
  endRepeat(t: Task): void;
  /** Moves a repeating task on to its next time without counting it done. */
  skip(t: Task): void;
  /** Gives it up (docs/design.md#放弃). */
  drop(t: Task): void;
  move(t: Task, folder: FolderId | null): void;
  /** Copies it right after it, open again (docs/design.md#事项). */
  copy(t: Task): void;
  remove(t: Task): void;
}

/** `overdue` or `today` for a pending task due then, which is when the date is coloured. */
export function dueClass(t: Task, now: Date): string {
  if (t.done_at !== null || !t.due) return "";
  const kind = dueKind(t.due, now);
  return kind === "overdue" || kind === "today" ? kind : "";
}

export function TaskRow({
  task: t,
  board,
  now,
  path,
  step,
  dueBy,
  dueTimeOnly,
  railX,
  leaving,
  batchable,
  selected,
  chain,
  theirs,
  actions,
}: {
  task: Task;
  board: Board;
  now: Date;
  /** Show the folder, in lists that mix folders. */
  path?: boolean;
  /** Show which step it is, in “接下来”, which has no rail to show it (docs/design.md#关联进度). */
  step?: boolean;
  /** In “接下来”, the deadline of a task after it that it is to make (docs/design/dates.md#后续的截止). */
  dueBy?: Dated;
  dueTimeOnly?: boolean;
  /** Where the check sits on the rail. */
  railX?: number;
  /** Folding away out of its list, completed (docs/ui.md#交互细节). */
  leaving?: boolean;
  /** On a page where tasks can be chosen for [batch operations](docs/ui/batch.md). */
  batchable?: boolean;
  selected: boolean;
  /** In “接下来”, for an open task with open ones after it: whether they are unfolded under the row
   * (docs/ui/next.md#接下来里的后续). */
  chain?: { open: boolean; toggle(): void };
  /** In the calendar's lists, one not the user's to do, drawn fainter (docs/ui/sharing.md). */
  theirs?: boolean;
  actions: RowActions;
}) {
  const marks = useMarks();
  const status = board.status(t);
  const counts = useCountdown();
  const countdown = counts(t) && status !== "done" && status !== "dropped";
  const paths = useFolderPaths();
  const unlocks = status === "ready" ? board.unlocks(t).length : 0;
  const meta: ReactNode[] = [];
  if (status === "dropped") meta.push(<span key="dropped">{tr("已放弃")}</span>);
  if (path && paths && t.folder_id) meta.push(<PathMeta key="path" board={board} folder={t.folder_id} />);
  if (t.done_at === null && doneToday(t, isoDate(now))) {
    meta.push(
      <span key="today" className="m-done-today">
        <Icon of={CheckIcon} size={14} />
        {tr("今天已完成")}
      </span>,
    );
  }
  if (!dueTimeOnly && t.due) {
    meta.push(
      <span key="due" className={dueClass(t, now)}>
        <Icon of={t.due.repeat ? Repeat : Clock} size={14} />
        {upperFirst(dueLabel(t.due, now, countdown))}
      </span>,
    );
    if (dueBy)
      meta.push(
        <span key="by" className="m-warn">
          {tr("晚于后续")}
        </span>,
      );
  } else if (!dueTimeOnly && dueBy) {
    meta.push(
      <span key="due" className={dueClass(dueBy, now)}>
        <Icon of={Clock} size={14} />
        {tr("后续 {{v1}}", { v1: dueLabel(dueBy.due, now, counts(dueBy)) })}
      </span>,
    );
  } else if (!dueTimeOnly && t.due_after) {
    meta.push(
      <span key="due">
        <Icon of={Clock} size={14} />
        {dueAfterLabel(t.due_after)}
      </span>,
    );
  }
  if (status === "waiting" && board.waitingOn(t) > 0) {
    meta.push(
      <span key="wait">
        <Icon of={Inbound} size={14} />{tr("等 {{count}} 项", { count: board.waitingOn(t) })}
      </span>,
    );
  }
  if (t.done_at === null && board.notStarted(t)) {
    meta.push(
      <span key="start">
        <Icon of={CalendarClock} size={14} />
        {upperFirst(startLabel(t.start!, t.start_time, now))}
      </span>,
    );
  }
  const at = step ? board.step(t) : undefined;
  if (unlocks) {
    meta.push(
      <span key="unlock" className="m-unlock">
        <Icon of={Outbound} size={14} />
        {tr("解锁 {{count}} 项", { count: unlocks })}
      </span>,
    );
  }
  const files = board.attachments(t.id).length;
  if (files) {
    meta.push(
      <span key="files" aria-label={tr("{{count}} 个附件", { count: files })}>
        <Icon of={Paperclip} size={14} />
        {files}
      </span>,
    );
  }
  if (t.tags?.length) meta.push(<TagsMeta key="tags" tags={t.tags} />);
  const row = useRef<HTMLDivElement>(null);
  // Folding from the height it has.
  useLayoutEffect(() => {
    if (leaving) row.current!.style.setProperty("--h", `${row.current!.offsetHeight}px`);
  }, [leaving]);
  const choice = useChoice();
  const color = useTaskColor();
  // In a folder shared with the user only to view: opened, nothing more.
  const viewing = !board.editable(t.folder_id);
  const choosing = !!batchable && !viewing && choice.on;
  const chosen = choosing && choice.has(t.id);
  const inner = useRef<HTMLDivElement>(null);
  const [left] = useSwipeAction("left");
  const [right] = useSwipeAction("right");
  const act = (a: SwipeAction | null) => a && (() => (a === "done" ? actions.toggle(t) : actions.remove(t)));
  const swiped = useSwipe(inner, choosing || viewing ? null : { left: act(left), right: act(right) });
  const { menu, picker } = useTaskMenu(t, now, actions, { selected, path });
  const cls = ["row", "task", status, theirs && "theirs", marks.flash.has(t.id) && "unlocked", leaving && "leaving", selected && "selected", chosen && "chosen", chain?.open && "chain-open"].filter(Boolean).join(" ");
  const tap = (e: React.MouseEvent) => {
    if (swiped.current) return;
    if (choosing) choice.tap(t.id, e.shiftKey);
    // Ctrl, or ⌘ on a Mac, where Control with a click is a right click.
    else if (batchable && !viewing && (e.ctrlKey || e.metaKey)) choice.start(t.id);
    else actions.open(t);
  };
  // The picker is not inside the row, where its clicks would also open the task.
  return (
    <>
      <ContextMenu items={menu} off={choosing}>
        <div ref={row} className={cls} data-task={t.id} onClick={tap}>
          <div className="swipe-bg">
            <span className={right ?? undefined}>{right && <SwipeLabel action={right} />}</span>
            <span className={left ?? undefined}>{left && <SwipeLabel action={left} />}</span>
          </div>
          <div className="row-inner" ref={inner}>
            <Check
              status={status}
              color={color(t)}
              pop={marks.pop === t.id}
              left={railX === undefined ? undefined : railX - 12}
              onToggle={viewing ? undefined : () => (choosing ? choice.tap(t.id, false) : actions.toggle(t))}
            />
            {/* The whole row opens the task; this button is how keyboards and screen readers get there. */}
            <button type="button" className="task-main">
              <span className="task-head">
                <span className="task-title">{t.title}</span>
                {at && (
                  <span className="task-step">
                    {at[0]}/{at[1]}
                  </span>
                )}
              </span>
              {meta.length > 0 && <span className="task-meta">{meta}</span>}
            </button>
            {choosing ? <Box checked={chosen} /> : t.assignees.length > 0 && <Avatars board={board} ids={t.assignees} size={22} max={3} />}
            {/* After the avatars, for the times of a day to line up. */}
            {dueTimeOnly && t.due?.time && <span className={`agenda-time ${dueClass(t, now)}`}>{t.due.time}</span>}
            {chain && (
              <Tip label={chain.open ? tr("收起后续") : tr("展开后续")}>
                <button
                  type="button"
                  className={`icon-btn sm chain-btn${chain.open ? " open" : ""}`}
                  aria-expanded={chain.open}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!swiped.current) chain.toggle();
                  }}
                >
                  <Icon of={ChevronDown} size={18} />
                </button>
              </Tip>
            )}
          </div>
        </div>
      </ContextMenu>
      {picker}
    </>
  );
}

/** A time a repeating task is due later, or was `done`: not a task to tick, but one to open. */
export function Occurrence({
  task,
  meta,
  done,
  time,
  onOpen,
}: {
  task: Task;
  meta: string;
  done?: boolean;
  time?: string | null;
  onOpen(): void;
}) {
  const { board } = useView();
  const color = useTaskColor();
  const paths = useFolderPaths();
  return (
    <div className={board.mine(task) ? "row task occurrence" : "row task occurrence theirs"} onClick={onOpen}>
      <div className="row-inner">
        <span {...tint(`check ${done ? "done" : "waiting"}`, color(task))} aria-hidden>
          <Icon of={CheckIcon} size={15} width={2.6} />
        </span>
        <button type="button" className="task-main">
          <span className="task-head">
            <span className="task-title">{task.title}</span>
          </span>
          <span className="task-meta">
            {paths && task.folder_id && <PathMeta board={board} folder={task.folder_id} />}
            <span>{meta}</span>
            {!!task.tags?.length && <TagsMeta tags={task.tags} />}
          </span>
        </button>
        {task.assignees.length > 0 && <Avatars board={board} ids={task.assignees} size={22} max={3} />}
        {time && <span className="agenda-time">{time}</span>}
      </div>
    </div>
  );
}

/** A task's right-click menu, and the folder picker its 移动到… opens: “打开” unless it is `selected`,
 * “在文件夹中显示” in lists that show the `path`; only those where the user can only view it. */
export function useTaskMenu(t: Task, now: Date, actions: RowActions, { selected, path }: { selected?: boolean; path?: boolean }) {
  const { board } = useView();
  const [moving, setMoving] = useState(false);
  const seeing: MenuItem[] = [
    ...(selected ? [] : [{ icon: PanelRightOpen, label: tr("打开"), onSelect: () => actions.open(t) }]),
    // In the lists of tasks from many folders; not in the menu bar panel, which shows them elsewhere.
    ...(path && !inPanel ? [{ icon: ArrowUpRight, label: tr("在文件夹中显示"), onSelect: () => actions.reveal(t) }] : []),
  ];
  if (!board.editable(t.folder_id)) return { menu: seeing, picker: null };
  const menu: MenuItem[] = [
    ...seeing,
    t.done_at === null ? { icon: CheckIcon, label: tr("标为完成"), onSelect: () => actions.toggle(t) } : { icon: RotateCcw, label: tr("重新打开"), onSelect: () => actions.toggle(t) },
    ...(skippable(t, isoDate(now)) ? [{ icon: SkipForward, label: tr("跳过这一次"), onSelect: () => actions.skip(t) }] : []),
    ...(t.due?.repeat ? [{ icon: CheckCheck, label: tr("结束重复并完成"), onSelect: () => actions.endRepeat(t) }] : []),
    ...(t.done_at === null ? [{ icon: Ban, label: tr("放弃"), onSelect: () => actions.drop(t) }] : []),
    { icon: FolderInput, label: tr("移动到…"), onSelect: () => setMoving(true) },
    { icon: Copy, label: tr("复制一份"), onSelect: () => actions.copy(t) },
    { icon: Trash2, label: tr("删除"), danger: true, onSelect: () => actions.remove(t) },
  ];
  const picker = moving && <FolderPicker mode="move" current={t.folder_id} onPick={(f: FolderId | null) => actions.move(t, f)} onClose={() => setMoving(false)} />;
  return { menu, picker };
}

/** What swiping a task row each way does, as set on this device: nothing until set, as a row is easily
 * swiped by mistake (docs/ui.md#交互细节). */
export type SwipeAction = "done" | "delete";
export function useSwipeAction(side: "left" | "right"): [SwipeAction | null, (a: SwipeAction | null) => void] {
  const [kept, keep] = useKept(side === "left" ? "nexttodo.swipeLeft" : "nexttodo.swipeRight");
  return [kept === "done" || kept === "delete" ? kept : null, (a) => keep(a ?? "none")];
}

function SwipeLabel({ action }: { action: SwipeAction }) {
  return action === "done" ? (
    <>
      <Icon of={CheckIcon} size={18} />
      {tr("完成")}
    </>
  ) : (
    <>
      <Icon of={Trash2} size={18} />
      {tr("删除")}
    </>
  );
}

/** A swipe past 90px to the left or the right does what is given for that side; none on a side without.
 * Returns whether a swipe just ended, which is then not also a tap. Taken, a swipe goes no further: not
 * also the calendar's page turning under it (`useSwipeTurn`), which goes by the same moves and so finds
 * it sideways at the same one, after the row. */
function useSwipe(inner: React.RefObject<HTMLDivElement | null>, sides: { left: (() => void) | null; right: (() => void) | null } | null) {
  const swiped = useRef(false);
  const latest = useRef(sides);
  useEffect(() => {
    latest.current = sides;
  });
  useEffect(() => {
    const el = inner.current!;
    const row = el.parentElement!;
    let s: { id: number; x: number; y: number; dx: number; active: boolean } | null = null;
    const start = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" && e.isPrimary) s = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, active: false };
    };
    const move = (e: PointerEvent) => {
      // A row picked up to be dragged elsewhere doesn't swipe.
      const sides = latest.current;
      if (s?.id !== e.pointerId || !sides || "lifted" in row.dataset) return;
      let dx = e.clientX - s.x;
      if (!s.active) {
        const dy = e.clientY - s.y;
        if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
          s = null;
          return;
        }
        if (Math.abs(dx) < 10 || Math.abs(dx) <= Math.abs(dy)) return;
        // Nothing that way: a swipe there is no swipe.
        if (!(dx > 0 ? sides.right : sides.left)) {
          s = null;
          return;
        }
        s.active = true;
        row.setPointerCapture(e.pointerId);
        row.classList.add("swiping");
      }
      e.stopPropagation();
      // Not over to the side that does nothing.
      if (!(dx > 0 ? sides.right : sides.left)) dx = 0;
      s.dx = dx;
      el.style.transform = `translateX(${dx}px)`;
    };
    const end = (e: PointerEvent) => {
      const ended = s;
      if (ended?.id !== e.pointerId) return;
      s = null;
      if (!ended.active) return;
      e.stopPropagation();
      swiped.current = true;
      setTimeout(() => (swiped.current = false), 50);
      row.classList.remove("swiping");
      el.style.transform = "";
      if (e.type === "pointerup" && Math.abs(ended.dx) > 90) (ended.dx > 0 ? latest.current?.right : latest.current?.left)?.();
    };
    row.addEventListener("pointerdown", start);
    row.addEventListener("pointermove", move);
    row.addEventListener("pointerup", end);
    row.addEventListener("pointercancel", end);
    return () => {
      row.removeEventListener("pointerdown", start);
      row.removeEventListener("pointermove", move);
      row.removeEventListener("pointerup", end);
      row.removeEventListener("pointercancel", end);
    };
  }, [inner]);
  return swiped;
}

export function FolderRow({ folder, board, onOpen }: { folder: Folder; board: Board; onOpen(): void }) {
  const pending = board.within(folder.id).filter((t) => t.done_at === null);
  const ready = pending.filter((t) => board.status(t) === "ready").length;
  const sub = pending.length ? tr("{{ready}} 项可做，共 {{length}} 项待办", { ready, length: pending.length }) : tr("{{count}} 个文件夹", { count: board.subfolders(folder.id).length });
  return (
    <FolderContextMenu folder={folder.id}>
      <button className="row folder-row" data-into={folder.id} onClick={onOpen}>
        <div className="row-inner">
          <FolderGlyph board={board} id={folder.id} size={22} />
          <span className="folder-main">
            <span>
              <FolderName board={board} id={folder.id} />
            </span>
            <span className="folder-sub">{sub}</span>
          </span>
          <span className="chev">
            <Icon of={ChevronRight} size={18} />
          </span>
        </div>
      </button>
    </FolderContextMenu>
  );
}

/** How many lanes the rail may take before the list goes without it: on a phone, on a computer. */
export const MAX_LANES = { narrow: 3, wide: 5 };

export function RailList({
  tasks,
  folding,
  board,
  now,
  selected,
  actions,
}: {
  tasks: Task[];
  /** Those folding away, completed. */
  folding: Set<TaskId>;
  board: Board;
  now: Date;
  selected: TaskId | null;
  actions: RowActions;
}) {
  // With more lanes the titles get squeezed: the graph view shows them better.
  const layout = railLayout(tasks, board, MAX_LANES[useWide() ? "wide" : "narrow"]);
  const rail = layout ?? { ...plainRail, x: () => plainRail.x };
  const [, setView] = useFolderView();
  const commit = useCommit();
  const { snack } = useFeedback();
  const list = useRef<HTMLDivElement>(null);
  const choice = useChoice();
  useRowDrag(list, ".row.task", {
    off: choice.on || tasks.some((t) => !board.editable(t.folder_id)),
    places: (from) => moves(board, tasks, from).to,
    drop(from, target) {
      const t = tasks[from];
      const { to, follows } = moves(board, tasks, from);
      // The one it follows may be done already, kept in the list.
      if (target < to[0].at) snack(tr("{{v1}}，只能排在其后", { v1: follows!.done_at === null ? tr("“{{title}}”需等待“{{title2}}”完成", { title: t.title, title2: follows!.title }) : tr("“{{title}}”在“{{title2}}”之后", { title: t.title, title2: follows!.title }) }));
      else if (target > to.at(-1)!.at) snack(tr("“{{title}}”跟在“{{title2}}”后面，只能在这一串里移动", { title: t.title, title2: follows!.title }));
      else {
        const place = nearest(to, target);
        if (place.rows().some((r, i) => r !== i)) commit(place.keys().map((k): Op => ({ op: "task.update", ...k })));
      }
    },
    canInto: (from, folder) => folder !== tasks[from].folder_id && board.editable(folder),
    into: (from, folder) => actions.move(tasks[from], folder),
  });
  return (
    <>
      {!layout && (
        <button className="row rail-note" onClick={() => setView("graph")}>
          <div className="row-inner">
            {tr("依赖较多，列表里不画连线")}
            <span className="text-primary">{tr("看关系图")}</span>
          </div>
        </button>
      )}
      <div className="rail-list reorderable" ref={list} style={{ "--gutter": `${rail.gutter}px`, "--sep-left": `${rail.gutter}px` }}>
        {layout && (
          <svg className="rail" width={layout.gutter} height={layout.height}>
            {layout.paths.map((p) => (
              <path key={p.key} d={p.d} className={p.live ? "live" : undefined} />
            ))}
          </svg>
        )}
        {tasks.map((t) => (
          <TaskRow key={t.id} task={t} board={board} now={now} railX={rail.x(t)} leaving={folding.has(t.id)} batchable selected={selected === t.id} actions={actions} />
        ))}
      </div>
    </>
  );
}

/** Where a task is, in its row: the folder's path, after its glyph when the folder has a look. */
function PathMeta({ board, folder }: { board: Board; folder: FolderId }) {
  const place = board.place(folder);
  return styled(board, folder) ? (
    <span className="m-folder">
      <FolderGlyph board={board} id={folder} size={14} />
      <span className="m-path">{place}</span>
    </span>
  ) : (
    <span className="m-path">{place}</span>
  );
}

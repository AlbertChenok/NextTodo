// Batch operations (docs/ui/batch.md): tasks chosen on a folder's page or on what is done, then
// completed, reopened, chained, moved, assigned or deleted together, as one change that one undo takes
// back.

import { Check as CheckIcon, FolderInput, Link, type LucideIcon, RotateCcw, Tag as TagIcon, Trash2, Users, X } from "lucide-react";
import { type Dispatch, type ReactNode, type SetStateAction, createContext, useContext, useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { useLocation } from "wouter";
import type { FolderId } from "../api/types/FolderId";
import type { MutationId } from "../api/types/MutationId";
import type { Op } from "../api/types/Op";
import type { Tag } from "../api/types/Tag";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import { MAX_OPS, lastKeys } from "../domain/apply";
import { isoDate } from "../domain/dates";
import { lastTime, occurrence } from "../domain/repeat";
import { useCommit, useSession, useUndo, useView } from "../session";
import { useBack } from "../ui/back";
import { Tip, useFeedback } from "../ui/feedback";
import { Icon } from "../ui/icons";
import { useMarking } from "./marks";
import { useFolderView, useSelection } from "./nav";
import { FolderPicker } from "./pickers";
import { AssigneePicker, lost, sharers } from "./share";
import { TagPicker } from "./tags";
import { tr } from "../i18n";
import { playDone } from "../ui/sounds";

const them = (n: number) => (n === 1 ? tr("它") : tr("它们"));


/** A page batch operations are on: a folder's (`null` for the root), or what is done. */
type Place = FolderId | null | "done";

function placeAt(location: string): Place {
  if (location === "/done") return "done";
  return location.match(/^\/folders\/([^/]+)$/)?.[1] ?? null;
}

interface Chosen {
  /** The page's address: leaving it ends the batch. */
  at: string;
  ids: ReadonlySet<TaskId>;
  /** The task tapped last, from which Shift + click chooses those in between. */
  anchor: TaskId | null;
}

interface BatchState {
  chosen: Chosen | null;
  setChosen: Dispatch<SetStateAction<Chosen | null>>;
  /** The tasks the page lists while choosing, in order, as the page says. */
  listed: TaskId[];
  setListed: Dispatch<SetStateAction<TaskId[]>>;
  /** Starts choosing on this page, with `first` chosen. */
  start(first?: TaskId): void;
}

const BatchContext = createContext<BatchState>(null!);

export function BatchProvider({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const [view, setView] = useFolderView();
  const { selected, close } = useSelection();
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [listed, setListed] = useState<TaskId[]>([]);
  // Leaving the page ends it, and so does the folder's being shared with the user only to view from now on.
  const { store } = useSession();
  const place = chosen && placeAt(chosen.at);
  const viewing = useSyncExternalStore(store.subscribe, () => place !== "done" && !store.getView().board.editable(place));
  if (chosen && (chosen.at !== location || viewing)) setChosen(null);
  useBack("panel", chosen ? () => setChosen(null) : null);
  const start = (first?: TaskId) => {
    // Chosen in the list, with no task open.
    if (view === "graph") setView("list");
    if (selected) close();
    setChosen({ at: location, ids: new Set(first ? [first] : []), anchor: first ?? null });
  };
  return <BatchContext value={{ chosen, setChosen, listed, setListed, start }}>{children}</BatchContext>;
}

/** Says which tasks a page lists, in order, for choosing them all or a run of them. */
export function useListed(tasks: Task[]) {
  const { chosen, setListed } = useContext(BatchContext);
  const on = chosen !== null;
  useLayoutEffect(() => {
    if (!on) return;
    const ids = tasks.map((t) => t.id);
    setListed((was) => (was.length === ids.length && was.every((id, i) => id === ids[i]) ? was : ids));
  });
}

/** What a row needs: whether tasks are being chosen, whether it is, and choosing it. */
export function useChoice() {
  const { chosen, setChosen, listed, start } = useContext(BatchContext);
  return {
    on: chosen !== null,
    has: (id: TaskId) => chosen?.ids.has(id) ?? false,
    start,
    /** Chooses `id` or lets it go; with `run`, chooses every task from the one tapped last. */
    tap(id: TaskId, run: boolean) {
      setChosen((c) => {
        if (!c) return c;
        const ids = new Set(c.ids);
        const [from, to] = [listed.indexOf(c.anchor!), listed.indexOf(id)];
        if (run && from >= 0 && to >= 0) for (const x of listed.slice(Math.min(from, to), Math.max(from, to) + 1)) ids.add(x);
        else if (!ids.delete(id)) ids.add(id);
        return { ...c, ids, anchor: id };
      });
    },
  };
}

/** The batch as the bars show it: the tasks chosen, as listed, and choosing all or none. */
export function useBatch() {
  const { chosen, setChosen, listed, start } = useContext(BatchContext);
  const { board } = useView();
  const tasks = chosen ? listed.filter((id) => chosen.ids.has(id)).flatMap((id) => board.task(id) ?? []) : [];
  const all = listed.length > 0 && tasks.length === listed.length;
  return {
    on: chosen !== null,
    place: chosen && placeAt(chosen.at),
    tasks,
    all,
    start,
    end: () => setChosen(null),
    toggleAll: () => setChosen((c) => c && { ...c, ids: new Set(all ? [] : listed), anchor: null }),
  };
}

interface BatchAction {
  icon: LucideIcon;
  label: string;
  danger?: boolean;
  /** How many have to be chosen for it, one if not said. */
  least?: number;
  run(): void;
}

/** What can be done to the tasks chosen on `place`, each asked first; and the panel to pick a folder
 * or people in. Done, the batch ends. */
function useBatchActions(place: Place, chosen: Task[], end: () => void): { actions: BatchAction[]; panel: ReactNode } {
  const { store } = useSession();
  const commit = useCommit();
  const undo = useUndo();
  const { confirm, snack } = useFeedback();
  const marking = useMarking();
  const [moving, setMoving] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [tagging, setTagging] = useState(false);
  const [tagged, setTagged] = useState(false);
  const board = () => store.getView().board;
  const fits = (n: number) => n <= MAX_OPS || (snack(tr("每次最多处理 {{MAX_OPS}} 项", { MAX_OPS })), false);
  /** `tasks` as they are now that the dialog is answered, those still on the page: another device may
   * have changed them meanwhile. */
  const still = (tasks: Task[]) => tasks.flatMap((t) => board().task(t.id) ?? []).filter((t) => (place === "done" ? t.done_at !== null : t.folder_id === place));
  /** Says what was done, with the undo, and ends the batch. */
  const done = (r: { id: MutationId }, text: string) => {
    snack({ text, action: tr("撤销"), onAction: () => undo(r.id) });
    end();
  };

  const complete = async () => {
    const todo = chosen.filter((t) => t.done_at === null);
    if (!fits(todo.length)) return;
    const waiting = todo.filter((t) => board().status(t) === "waiting").length;
    // Done the last time, a repeating task is done for good instead.
    const moving = todo.filter((t) => t.due?.repeat && !lastTime(t.due, isoDate(new Date()))).length;
    const notes = [waiting && tr("其中 {{count}} 项还在等待", { count: waiting }), moving && tr("重复的 {{count}} 项将顺延到下一次", { count: moving })].filter(Boolean);
    const body = notes.length ? tr("{{v1}}。", { v1: notes.join(tr("，")) }) : tr("可撤销。");
    // The times seen: one done elsewhere while the dialog is open is not done again, nor the next.
    const seen = new Map(todo.map((t) => [t.id, occurrence(t)]));
    if (!(await confirm({ title: tr("将 {{count}} 项标为完成？", { count: todo.length }), body, ok: tr("标为完成") }))) return;
    const going = still(todo).filter((t) => t.done_at === null);
    if (!going.length) return end();
    const readyBefore = new Set(board().next().map((t) => t.id));
    const by = new Map(going.map((t) => [t.id, board().dueBy().get(t.id)]));
    const counts = new Map(going.map((t) => [t.id, t.completions?.count]));
    // The day here: a repeating task's next due date counts from it, as does a due date some days after
    // these are done.
    const today = isoDate(new Date());
    const r = commit(going.map((t): Op => ({ op: "task.update", id: t.id, done: true, today, ...(t.due?.repeat && { occurrence: seen.get(t.id) }) })));
    if (!r) return;
    const took = going.filter((t) => {
      const now = board().task(t.id)!;
      return now.done_at !== null || now.completions?.count !== counts.get(t.id);
    });
    if (!took.length) {
      snack(tr("事项已在别处更改，未标为完成"));
      return end();
    }
    playDone();
    const unlocked = board()
      .next()
      .filter((t) => !readyBefore.has(t.id))
      .map((t) => t.id);
    // As one completed alone: each stays a moment before folding away, and what they unlocked flashes.
    took.filter((t) => board().task(t.id)?.done_at !== null).forEach((t) => marking.completed(t.id, [], by.get(t.id)));
    marking.flash(unlocked);
    done(r, unlocked.length ? tr("已完成 {{count}} 项，解锁了 {{length2}} 项", { count: took.length, length2: unlocked.length }) : tr("已完成 {{count}} 项", { count: took.length }));
  };

  const reopen = async () => {
    const todo = chosen.filter((t) => t.done_at !== null);
    if (!fits(todo.length)) return;
    if (!(await confirm({ title: tr("重新打开 {{count}} 项？", { count: todo.length }), body: tr("{{v1}}的后续可能因此变回等待中。", { v1: them(todo.length) }), ok: tr("重新打开") }))) return;
    const going = still(todo).filter((t) => t.done_at !== null);
    if (!going.length) return end();
    const r = commit(going.map((t): Op => ({ op: "task.update", id: t.id, done: false })));
    if (r) done(r, tr("已恢复 {{count}} 项", { count: going.length }));
  };

  /** The links `tasks` lack to be one after another, in the order given. */
  const links = (tasks: Task[]) => tasks.slice(1).flatMap((t, i): Op[] => (board().before(t).some((p) => p.id === tasks[i].id) ? [] : [{ op: "dep.add", before: tasks[i].id, after: t.id }]));

  const chain = async () => {
    const lacking = links(chosen).length;
    if (!lacking) return snack(tr("它们已经按这个顺序连着了"));
    if (!fits(lacking)) return;
    if (!(await confirm({ title: tr("将 {{count}} 项按顺序串起来？", { count: chosen.length }), body: tr("从上到下，每一项都要等上一项完成。"), ok: tr("串起来") }))) return;
    const going = still(chosen);
    const ops = links(going);
    if (!ops.length) return end();
    if (!fits(ops.length)) return;
    const r = commit(ops);
    if (r) done(r, tr("已将 {{count}} 项串起来", { count: going.length }));
  };

  const move = (folder: FolderId | null) => {
    if (!chosen.length || !fits(chosen.length)) return;
    // Last there, in the order they were listed.
    const keys = lastKeys(
      board()
        .contents(folder)
        .map((t) => t.sort_key),
      chosen.length,
    );
    const r = commit(chosen.map((t, i): Op => ({ op: "task.update", id: t.id, folder_id: folder, sort_key: keys[i] })));
    if (r) done(r, tr("已将 {{count}} 项移至“{{v1}}”{{v2}}", { count: chosen.length, v1: board().folderName(folder), v2: lost(r.effects) }));
  };

  /** Makes `users` the assignees of each, in place of those it had. */
  const assign = (users: string[]) => {
    if (!fits(chosen.length)) return;
    const going = still(chosen);
    const ops = going.flatMap((t): Op[] => {
      const assign = users.filter((u) => !t.assignees.includes(u));
      const unassign = t.assignees.filter((u) => !users.includes(u));
      return assign.length || unassign.length ? [{ op: "task.update", id: t.id, ...(assign.length > 0 && { assign }), ...(unassign.length > 0 && { unassign }) }] : [];
    });
    if (!ops.length) return end();
    const r = commit(ops);
    if (r) done(r, tr("已设置 {{count}} 项的负责人", { count: going.length }));
  };

  /** Puts tag `name` on each, or takes it off each, at once: the panel stays open for more. */
  const tag = (name: Tag, on: boolean) => {
    const going = still(chosen).filter((t) => !!t.tags?.includes(name) !== on);
    if (!fits(going.length)) return false;
    const r = going.length > 0 && commit(going.map((t): Op => ({ op: "task.update", id: t.id, ...(on ? { tag: [name] } : { untag: [name] }) })));
    if (!r) return false;
    setTagged(true);
    snack({ text: on ? tr("已给 {{count}} 项加上“#{{name}}”", { count: going.length, name }) : tr("已从 {{count}} 项去掉“#{{name}}”", { count: going.length, name }), action: tr("撤销"), onAction: () => undo(r.id) });
    return true;
  };

  const remove = async () => {
    if (!fits(chosen.length)) return;
    const body = tr("连着{{v1}}的依赖一并删除，可撤销。", { v1: them(chosen.length) });
    if (!(await confirm({ title: tr("删除 {{count}} 项？", { count: chosen.length }), body, ok: tr("删除"), danger: true }))) return;
    const going = still(chosen);
    if (!going.length) return end();
    const r = commit(going.map((t): Op => ({ op: "task.delete", id: t.id })));
    if (r) done(r, tr("已删除 {{count}} 项", { count: going.length }));
  };

  const reopening: BatchAction = { icon: RotateCcw, label: tr("重新打开"), run: reopen };
  const deleting: BatchAction = { icon: Trash2, label: tr("删除"), danger: true, run: remove };
  if (place === "done") return { actions: [reopening, deleting], panel: null };
  const allDone = chosen.length > 0 && chosen.every((t) => t.done_at !== null);
  const shared = board().sharedRoot(place);
  return {
    actions: [
      allDone ? reopening : { icon: CheckIcon, label: tr("完成"), run: complete },
      { icon: Link, label: tr("串起来"), least: 2, run: chain },
      { icon: FolderInput, label: tr("移动到"), run: () => setMoving(true) },
      { icon: TagIcon, label: tr("标签"), run: () => setTagging(true) },
      ...(shared ? [{ icon: Users, label: tr("负责人"), run: () => setAssigning(true) }] : []),
      deleting,
    ],
    panel: (
      <>
        {moving && <FolderPicker mode="move" current={place} onPick={move} onClose={() => setMoving(false)} />}
        {tagging && <TagPicker tasks={chosen} onTag={tag} onClose={() => (setTagging(false), tagged && end())} />}
        {assigning && shared && (
          <AssigneePicker
            folder={shared}
            // Those each of them has.
            chosen={sharers(board(), shared).filter((u) => chosen.every((t) => t.assignees.includes(u)))}
            onDone={assign}
            onClose={() => setAssigning(false)}
          />
        )}
      </>
    ),
  };
}

/** The title while choosing. */
export const batchTitle = (n: number) => (n ? tr("已选 {{count}} 项", { count: n }) : tr("选择事项"));

/** The phone's top bar while choosing: leave, how many are chosen, all or none. */
export function BatchHead() {
  const batch = useBatch();
  return (
    <>
      <Tip label={tr("退出批量操作")}>
        <button className="icon-btn" onClick={batch.end}>
          <Icon of={X} />
        </button>
      </Tip>
      <span className="batch-title">{batchTitle(batch.tasks.length)}</span>
      <button className="text-btn batch-all" onClick={batch.toggleAll}>
        {batch.all ? tr("全不选") : tr("全选")}
      </button>
    </>
  );
}

/** The phone's bottom bar while choosing, in place of the tabs and quick add: what can be done. */
export function BatchBar() {
  const batch = useBatch();
  const { actions, panel } = useBatchActions(batch.place!, batch.tasks, batch.end);
  return (
    <>
      <nav className="tabbar batch-bar" style={{ gridTemplateColumns: `repeat(${actions.length}, 1fr)` }}>
        {actions.map((a) => (
          <button key={a.label} className={`tab${a.danger ? " danger" : ""}`} disabled={batch.tasks.length < (a.least ?? 1)} onClick={a.run}>
            <span className="tab-ic">
              <Icon of={a.icon} size={22} />
            </span>
            {a.label}
          </button>
        ))}
      </nav>
      {panel}
    </>
  );
}

/** The middle column's head on a computer while choosing: all or none, what can be done, leave; and
 * the keys for them. */
export function BatchTools() {
  const batch = useBatch();
  const { actions, panel } = useBatchActions(batch.place!, batch.tasks, batch.end);
  const remove = actions.find((a) => a.danger)!.run;
  const { toggleAll, end, all, tasks } = batch;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // Not what a field, a dialog or a menu takes, nor a drag cut short.
      if (e.defaultPrevented || (e.target as Element).closest("input, textarea, [role=dialog], [role=alertdialog], [role=menu]")) return;
      if (e.key === "Escape") end();
      else if ((e.key === "Delete" || e.key === "Backspace") && tasks.length) remove();
      else if (e.key === "a" && (e.ctrlKey || e.metaKey)) {
        if (!all) toggleAll();
      }
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });
  return (
    <div className="head-actions">
      <button className="text-btn" onClick={toggleAll}>
        {all ? tr("全不选") : tr("全选")}
      </button>
      {actions.map((a) => (
        <button key={a.label} className={`tonal-btn${a.danger ? " danger-text" : ""}`} disabled={tasks.length < (a.least ?? 1)} onClick={a.run}>
          <Icon of={a.icon} size={18} />
          {a.label}
        </button>
      ))}
      <button className="text-btn" onClick={end}>
        {tr("退出", { context: "batch" })}
      </button>
      {panel}
    </div>
  );
}

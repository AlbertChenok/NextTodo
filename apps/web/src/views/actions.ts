// What can be done to tasks from anywhere: complete or reopen, move, copy, delete, open or close, link.

import type { Due } from "../api/types/Due";
import type { FolderId } from "../api/types/FolderId";
import type { Op } from "../api/types/Op";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import { v7 as uuidv7 } from "uuid";
import { useLocation } from "wouter";
import { inPanel } from "../desktop";
import { lastKey, newTaskKeys } from "../domain/apply";
import { copyTask } from "../domain/copy";
import { day, formatDue, inOrder, isoDate, isoTime, minutesOf, monthDay, took, weekdayName } from "../domain/dates";
import { rekey } from "../domain/reorder";
import { movedOn, nextStart, occurrence, shifted, skipTo, usual } from "../domain/repeat";
import { useCommit, useCommitCopy, useSession, useUndo } from "../session";
import { useFeedback } from "../ui/feedback";
import { useWide } from "../ui/hooks";
import { useMarking } from "./marks";
import { folderUrl, useSelection } from "./nav";
import type { RowActions } from "./rows";
import { lost } from "./share";
import { tr } from "../i18n";
import { playDone } from "../ui/sounds";

/** “解锁了“写周报””, “解锁了 3 项”, or nothing. */
const unlocking = (unlocked: Task[]) => (unlocked.length === 1 ? tr("解锁了“{{title}}”", { title: unlocked[0].title }) : unlocked.length ? tr("解锁了 {{count}} 项", { count: unlocked.length }) : "");

export function useTaskActions(): RowActions & {
  link(before: TaskId, after: TaskId): void;
  linkNew(task: Task, dir: "pred" | "succ", title: string, folder: FolderId | null): void;
  unlink(before: TaskId, after: TaskId): void;
  reschedule(t: Task, date: string, time?: string | null): void;
} {
  const { store } = useSession();
  const commit = useCommit();
  const commitCopy = useCommitCopy();
  const undo = useUndo();
  const { snack, confirm, choose } = useFeedback();
  const marking = useMarking();
  const { selected, select, close } = useSelection();
  const [location, navigate] = useLocation();
  const wide = useWide();
  const board = () => store.getView().board;

  /** Completes the task or reopens it; `endRepeat` stops a repeating one so that it is done, rather
   * than due next time. */
  const setDone = async (task: Task, endRepeat: boolean) => {
    const t = board().task(task.id);
    if (!t) return;
    const completing = t.done_at === null;
    if (completing && board().status(t) === "waiting") {
      const on = board().waitingOn(t);
      const waits = [on > 0 && tr("还有 {{count}} 项前置未完成", { count: on }), board().notStarted(t) && (t.start_time ? tr("要到{{when}} 才开始", { when: formatDue({ date: t.start!, time: t.start_time }, new Date()) }) : tr("要到{{when}}才开始", { when: formatDue({ date: t.start! }, new Date()) })),
      ];
      const ok = await confirm({
        title: on > 0 ? tr("前置尚未完成") : tr("未到开始时间"),
        body: tr("“{{title}}”{{v1}}，仍要标为完成吗？", { title: t.title, v1: waits.filter(Boolean).join(tr("，")) }),
        ok: tr("标为完成"),
      });
      if (!ok) return;
    }
    const readyBefore = new Set(board().next().map((x) => x.id));
    const by = board().dueBy().get(t.id);
    // Ending the repeat keeps the rest of the due date.
    let ended: Due | null = null;
    if (endRepeat && t.due?.repeat) {
      const { repeat, ...rest } = t.due;
      ended = rest;
    }
    const repeating = completing && !ended && t.due?.repeat !== undefined;
    const r = commit([
      {
        op: "task.update",
        id: t.id,
        done: completing,
        ...(ended && { due: ended }),
        // The day here: a repeating task's next due date counts from it, as does a due date some days
        // after this is done, also once sent later. The time done is the one seen, not one after it
        // done meanwhile elsewhere.
        ...(completing && { today: isoDate(new Date()) }),
        ...(repeating && { occurrence: occurrence(t) }),
      },
    ]);
    if (!r) return;
    if (!completing) {
      marking.pop(t.id);
      snack({ text: tr("已恢复“{{title}}”", { title: t.title }), action: tr("撤销"), onAction: () => undo(r.id) });
      return;
    }
    // Done meanwhile elsewhere, or that time of it, it changed nothing.
    if (r.effects.length) playDone();
    const unlocked = board()
      .next()
      .filter((x) => !readyBefore.has(x.id));
    // Done the last time, a repeating task is done for good (docs/design/repeat.md#重复).
    const last = repeating && board().task(t.id)?.done_at !== null;
    if (repeating && !last) {
      marking.pop(t.id);
      marking.flash(unlocked.map((x) => x.id));
      const text = [tr("下一次：{{v1}}", { v1: formatDue(board().task(t.id)!.due!, new Date()) }), unlocking(unlocked)].filter(Boolean).join(tr("，"));
      snack({ text, action: tr("撤销"), onAction: () => undo(r.id) });
      return;
    }
    marking.completed(
      t.id,
      unlocked.map((x) => x.id),
      by,
    );
    const unlocks = unlocking(unlocked);
    const duration = took(board().task(t.id)!);
    const spent = duration && tr("用时 {{duration}}", { duration });
    const text = last
      ? (unlocks ? tr("已完成最后一次，{{unlocks}}", { unlocks }) : tr("“{{title}}”已完成最后一次", { title: t.title }))
      : (unlocks ? [spent, unlocks] : [tr("已完成“{{title}}”", { title: t.title }), spent]).filter(Boolean).join("\n");
    snack({ text, action: tr("撤销"), onAction: () => undo(r.id) });
  };

  return {
    // Opening the open task again closes it.
    open: (t) => (selected === t.id ? close() : select(t.id)),

    /** On a computer the middle column turns to the folder, with the details as they are; on a phone
     * the folder's page takes the place of the details. The same page again is no step back. */
    reveal(t) {
      const to = folderUrl(t.folder_id);
      const url = wide && selected ? `${to}?t=${selected}` : to;
      if (location === to) navigate(url, { replace: true, state: { ...history.state, reveal: t.id } });
      else navigate(url, { replace: !wide && history.state?.sheet === true, state: { reveal: t.id } });
    },

    toggle: (t) => setDone(t, false),
    endRepeat: (t) => setDone(t, true),

    /** Gives the task up, asking first whether those after it still open go too: one change
     * (docs/design.md#放弃). */
    async drop(task) {
      const t = board().task(task.id);
      if (!t || t.done_at !== null) return;
      const after = board().openAfter(t);
      let along = false;
      if (after.length) {
        const chosen = await choose({
          title: tr("放弃“{{title}}”？", { title: t.title }),
          body: tr("它还有 {{count}} 项后续没结束。", { count: after.length }),
          options: [tr("只放弃这一项"), tr("连同 {{count}} 项后续一起放弃", { count: after.length })],
        });
        if (chosen === null) return;
        along = chosen === 1;
      }
      // As things are once answered: done meanwhile elsewhere, it or one after it is left as it is.
      const now = board().task(t.id);
      if (!now || now.done_at !== null) return;
      const going = along ? [now, ...board().openAfter(now)] : [now];
      const readyBefore = new Set(board().next().map((x) => x.id));
      const by = board().dueBy().get(t.id);
      const r = commit(going.map((x) => ({ op: "task.drop", id: x.id })));
      if (!r) return;
      const unlocked = board()
        .next()
        .filter((x) => !readyBefore.has(x.id));
      marking.completed(
        t.id,
        unlocked.map((x) => x.id),
        by,
      );
      const text = [going.length > 1 ? tr("已放弃 {{count}} 项", { count: going.length }) : tr("已放弃“{{title}}”", { title: t.title }), unlocking(unlocked)].filter(Boolean).join(tr("，"));
      snack({ text, action: tr("撤销"), onAction: () => undo(r.id) });
    },

    /** Moves `t`'s due date to `date`, at `time`, with none for `null` or as it is for none given; its start
     * as far, a repeating one's this time only (docs/ui/drag.md). */
    reschedule(task: Task, date: string, time?: string | null) {
      const t = board().task(task.id);
      const due = t?.due;
      if (!t || !due) return;
      const at = time === undefined ? due.time : (time ?? undefined);
      if (date === due.date && at === due.time) return;
      if (due.repeat?.until && due.repeat.until < date) return snack(tr("重复到不能早于截止"));
      let repeat = due.repeat;
      if (repeat?.from === "due") {
        const { moved_from: _, ...rest } = repeat;
        repeat = date === usual(due) ? rest : { ...rest, moved_from: usual(due) };
      }
      const reminders = inOrder(due.reminders ?? [], at);
      const moved: Due = { date, ...(at && { time: at }), ...(reminders.length && { reminders }), ...(repeat && { repeat }) };
      // By the days, and by the minutes where both had a time and keep one. Repeating by its due date, it
      // goes along only where the later times still start where they would (docs/design/repeat.md#重复).
      let start = {};
      if (t.start) {
        const s = new Date(`${shifted(t.start, due.date, date)}T${t.start_time ?? "00:00"}`);
        if (t.start_time && due.time && at) s.setMinutes(s.getMinutes() + minutesOf(at) - minutesOf(due.time));
        const along = { start: isoDate(s), ...(t.start_time && { start_time: isoTime(s) }) };
        if (repeat?.from !== "due" || nextStart(moved, along.start, along.start_time, date) === nextStart(due, t.start, t.start_time, date)) start = along;
      }
      const r = commit([{ op: "task.update", id: t.id, due: moved, ...start }]);
      if (!r) return;
      const d = day(date);
      const when = [tr("{{date}} {{weekday}}", { date: monthDay(d), weekday: weekdayName(d) }), at].filter(Boolean).join(" ");
      snack({ text: tr("已改到 {{when}}", { when }), action: tr("撤销"), onAction: () => undo(r.id) });
    },

    skip(task) {
      const t = board().task(task.id);
      const due = t?.due;
      const next = due && skipTo(due, isoDate(new Date()));
      if (!t || !due || !next) return;
      const moved = movedOn(due, next);
      const readyBefore = new Set(board().next().map((x) => x.id));
      const r = commit([{ op: "task.update", id: t.id, due: moved, ...(t.start && { start: nextStart(due, t.start, t.start_time, next) }) }]);
      if (!r) return;
      // Skipped while its time had begun, the tasks after it can start, as when it is done.
      const unlocked = board()
        .next()
        .filter((x) => !readyBefore.has(x.id));
      marking.flash(unlocked.map((x) => x.id));
      const text = [tr("已跳过，下一次：{{v1}}", { v1: formatDue(moved, new Date()) }), unlocking(unlocked)].filter(Boolean).join(tr("，"));
      snack({ text, action: tr("撤销"), onAction: () => undo(r.id) });
    },

    /** Moves `t` to the end of `folder`. */
    move(t: Task, folder: FolderId | null) {
      const sort_key = lastKey(
        board()
          .contents(folder)
          .map((x) => x.sort_key),
      );
      const r = commit([{ op: "task.update", id: t.id, folder_id: folder, sort_key }]);
      if (r) snack({ text: tr("已移至“{{v1}}”{{v2}}", { v1: board().folderName(folder), v2: lost(r.effects) }), action: tr("撤销"), onAction: () => undo(r.id) });
    },

    /** Copies `t` right after it in manual order, open again, and opens the copy (docs/design.md#事项):
     * not from the panel, which would open it in the main window, yet to have it, and the snack there. */
    async copy(t) {
      const b = board();
      const id = uuidv7();
      const wanted: { id: string; sort_key: string }[] = b.sort([...b.contents(t.folder_id)]);
      wanted.splice(wanted.findIndex((x) => x.id === t.id) + 1, 0, { id, sort_key: "" });
      const keys = rekey(wanted, id);
      const copied = copyTask(b, t, id, keys.find((k) => k.id === id)!.sort_key);
      const ops: Op[] = [...keys.filter((k) => k.id !== id).map((k): Op => ({ op: "task.update", ...k })), ...copied.ops];
      const r = await commitCopy(ops, copied.files, tr("复制事项"));
      if (!r) return;
      if (!inPanel) select(id);
      snack({ text: tr("已复制“{{title}}”", { title: t.title }), action: tr("撤销"), onAction: () => undo(r.id) });
    },

    remove(t) {
      const r = commit([{ op: "task.delete", id: t.id }]);
      if (!r) return;
      if (selected === t.id) close();
      snack({ text: tr("已删除“{{title}}”", { title: t.title }), action: tr("撤销"), onAction: () => undo(r.id) });
    },

    link(before, after) {
      const r = commit([{ op: "dep.add", before, after }]);
      if (!r) return;
      const [a, b] = [board().task(before)!, board().task(after)!];
      snack({ text: tr("已将“{{title}}”排在“{{title2}}”之后", { title: b.title, title2: a.title }), action: tr("撤销"), onAction: () => undo(r.id) });
    },

    /** Creates a task in `folder`, where new tasks go there, before (`pred`) or after (`succ`) `task`: one change. */
    linkNew(task, dir, title, folder) {
      const id = uuidv7();
      const [before, after] = dir === "pred" ? [id, task.id] : [task.id, id];
      const r = commit([
        { op: "task.create", id, title, sort_key: newTaskKeys(board(), folder, 1)[0], ...(folder && { folder_id: folder }) },
        { op: "dep.add", before, after },
      ]);
      if (r) snack({ text: (dir === "pred" ? tr("已新建前置“{{title}}”", { title }) : tr("已新建后续“{{title}}”", { title })), action: tr("撤销"), onAction: () => undo(r.id) });
    },

    unlink(before, after) {
      const r = commit([{ op: "dep.remove", before, after }]);
      if (r) snack({ text: tr("已移除依赖"), action: tr("撤销"), onAction: () => undo(r.id) });
    },
  };
}

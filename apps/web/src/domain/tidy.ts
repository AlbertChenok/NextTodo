// What a tidying's suggestions would still do, part by part, and the change taking some of them makes.
// See docs/ai.md#整理文件夹.

import type { AiJob } from "../api/types/AiJob";
import type { Due } from "../api/types/Due";
import type { DueAfter } from "../api/types/DueAfter";
import type { FolderColor } from "../api/types/FolderColor";
import type { FolderIcon } from "../api/types/FolderIcon";
import type { FolderId } from "../api/types/FolderId";
import type { NewTask } from "../api/types/NewTask";
import type { Occurrence } from "../api/types/Occurrence";
import type { Op } from "../api/types/Op";
import type { Remind } from "../api/types/Remind";
import type { RemindAt } from "../api/types/RemindAt";
import type { Suggestion } from "../api/types/Suggestion";
import type { Tag } from "../api/types/Tag";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import { dueAfter, newKeys, type TaskFields } from "./apply";
import { Board } from "./board";
import { dueAfterLabel, formatDue, formatMoment, isoDate, remindAtLabel, remindLabel, startRemindLabel } from "./dates";
import { arrange } from "./reorder";
import { daysBefore, lastTime, occurrence, repeatText, usual } from "./repeat";
import { tr } from "../i18n";

/** The most unfinished tasks a tidying shows the model, as `SHOWN` in crates/server/src/ai/tidy.rs. */
export const TIDY_SHOWN = 200;

/** How many unfinished tasks there are for tidying `folder` (docs/ai.md#整理文件夹): its own, and those
 * in the folders inside it in the same place, as the server takes them. */
export function tidyOpen(board: Board, folder: FolderId | null): number {
  const place = board.sharedRoot(folder);
  const todo = [folder];
  let open = 0;
  for (let f = todo.pop(); f !== undefined; f = todo.pop()) {
    open += board.contents(f).filter((t) => t.done_at === null).length;
    todo.push(...board.subfolders(f).filter((s) => board.sharedRoot(s.id) === place).map((s) => s.id));
  }
  return open;
}

/** What taking a part does. */
type Act =
  | { update: TaskId; fields: TaskFields }
  | { link: [before: TaskId, after: TaskId] }
  | { unlink: [before: TaskId, after: TaskId] }
  | { remove: TaskId }
  | { create: NewTask }
  | { order: TaskId[] }
  | { restyle: FolderId; color?: FolderColor | null; icon?: FolderIcon | null };

/** A folder's colour or icon as it was and is to be, by its code, `null` the default. */
export type LookChange = { field: "color" | "icon"; was: string | null; to: string | null };

/** One change a suggestion makes, `text` in words or a folder's look. When what it changes has changed
 * since the model saw it, `now` says so, and `current` holds what is there now. */
export type Part = { key: string; label: string; text: string | LookChange; now?: string; current?: string; act: Act };

/** What is suggested for a task, a new task, the order, or a folder's look; `place`, the folder a task
 * was in, when one inside the folder tidied. */
export type Group = { key: string; heading: string; place?: string; reason: string; parts: Part[] };

const sameDue = (a: Due | null, b: Due | null) =>
  a?.date === b?.date &&
  a?.time === b?.time &&
  JSON.stringify(a?.reminders) === JSON.stringify(b?.reminders) &&
  a?.repeat?.every === b?.repeat?.every &&
  a?.repeat?.unit === b?.repeat?.unit &&
  a?.repeat?.from === b?.repeat?.from &&
  a?.repeat?.days?.join() === b?.repeat?.days?.join() &&
  !a?.repeat?.lunar === !b?.repeat?.lunar &&
  !a?.repeat?.legal === !b?.repeat?.legal &&
  a?.repeat?.region === b?.repeat?.region &&
  a?.repeat?.until === b?.repeat?.until;

/** The same start date and time, none being as many as unset. */
type Starting = { start?: string | null; start_time?: string | null };
/** Due the time of its repeat it was, done no more times since; as if so when not told, as by
 * suggestions from before that was kept. */
const sameTime = (t: Task, was: Occurrence | undefined) => {
  const now = occurrence(t);
  return !was || (now?.due === was.due && now?.completions === was.completions);
};
const sameStart = (a: Starting, b: Starting) => (a.start ?? null) === (b.start ?? null) && (a.start_time ?? null) === (b.start_time ?? null);

const sameAfter = (a: DueAfter | undefined, b: DueAfter | undefined) =>
  a?.days === b?.days && a?.time === b?.time && JSON.stringify(a?.reminders) === JSON.stringify(b?.reminders);

/** A task's due date, its reminders of all three kinds and its repeat, as a part shows them: `11月20日 18:00 ·
 * 前一天 20:00、开始前 30 分钟 · 每周`; a due date its prerequisites give with them, `前置完成后 3 天内`,
 * once they are done `11月20日 18:00（前置完成后 3 天内 18:00）`; `无` for none of it. With `start`, the
 * start date first (`starting`), and which is which: `开始 11月13日 · 截止 11月20日 18:00`. */
type Timing = { starting?: { date: string | null; time?: string | null }; due: Due | null; due_after?: DueAfter; start_reminders?: Remind[]; remind_at?: RemindAt[] };
function timingText({ starting, due, due_after: after, start_reminders, remind_at }: Timing, now: Date): string {
  const when = !after ? due && formatDue(due, now) : due ? tr("{{v1}}（{{v2}}）", { v1: formatDue(due, now), v2: dueAfterLabel(after) }) : dueAfterLabel(after);
  const reminders = [
    ...((after ?? due)?.reminders ?? []).map(remindLabel),
    ...(start_reminders ?? []).map(startRemindLabel),
    ...(remind_at ?? []).map((r) => remindAtLabel(r, now)),
  ];
  const dates = starting
    ? [tr("开始 {{v1}}", { v1: starting.date ? formatDue({ date: starting.date, time: starting.time ?? undefined }, now) : tr("无") }), when && tr("截止 {{when}}", { when })]
    : [when];
  return [...dates, reminders.join(tr("、")), due?.repeat && repeatText(due.repeat, usual(due), now)].filter(Boolean).join(" · ") || tr("无");
}

/** Lists the same, none being as many as empty. */
const sameList = (a: unknown[] | undefined, b: unknown[] | undefined) => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);

/** `#早上 #电话`, `无` for none. */
const tagsText = (tags: Tag[] | undefined) => tags?.map((g) => `#${g}`).join(" ") || tr("无");

/** What `s` would still do: to tasks and folders there and in the state it found them, and links not
 * made yet. */
function completionAt(job: AiJob, date: string): number {
  const asked = job.local_time.trim().split(/\s+/, 1)[0];
  const today = /^\d{4}-\d{2}-\d{2}$/.test(asked) && Number.isFinite(Date.parse(asked)) ? asked : new Date(job.created_at).toISOString().slice(0, 10);
  return job.created_at + daysBefore(today, date) * 864e5;
}

function group(s: Suggestion, j: AiJob, board: Board, created: Map<TaskId, string>): Group | null {
  const now = new Date();
  const name = (id: TaskId) => {
    const t = board.task(id);
    return t ? `#${t.number} ${t.title}` : `“${created.get(id)}”`;
  };
  if ("style" in s) {
    const f = board.folder(s.style);
    if (!f) return null;
    const part = (field: "color" | "icon", label: string, to: string | null | undefined, act: Act): Part[] => {
      const is = f[field] ?? null;
      if (to === undefined || to === is) return [];
      const changed = is !== s.was[field] && { now: tr("整理后改过{{label}}", { label }), current: is ?? "" };
      return [{ key: field, label, text: { field, was: s.was[field], to }, act, ...changed }];
    };
    const parts = [...part("color", tr("颜色"), s.color, { restyle: f.id, color: s.color }), ...part("icon", tr("图标"), s.icon, { restyle: f.id, icon: s.icon })];
    return parts.length ? { key: s.style, heading: tr("文件夹“{{v1}}”", { v1: board.place(f.id) }), reason: s.reason, parts } : null;
  }
  if ("order" in s) {
    const open = board.tasksIn(j.folder_id).filter((t) => t.done_at === null);
    const then = arrange(board, open, s.order).list;
    if (then.every((t, i) => t === open[i])) return null;
    const text = then
      .filter((t) => s.order.includes(t.id))
      .map((t, i) => `${i + 1}. #${t.number} ${t.title}`)
      .join("\n");
    return { key: "order", heading: tr("调整顺序"), reason: s.reason, parts: [{ key: "order", label: tr("新的顺序"), text, act: { order: s.order } }] };
  }
  if ("create" in s) {
    const text = [
      s.title,
      s.description,
      s.done && (s.done === true ? tr("已完成") : tr("完成于 {{v1}}", { v1: formatDue({ date: s.done }, now) })),
      s.start && tr("开始：{{v1}}", { v1: formatDue({ date: s.start, time: s.start_time }, now) }),
      (s.due || s.start_reminders || s.remind_at) &&
        tr("{{v1}}：{{v2}}", { v1: s.due ? tr("截止") : tr("提醒"), v2: timingText({ due: s.due ?? null, start_reminders: s.start_reminders, remind_at: s.remind_at }, now) }),
      s.tags?.length && tr("标签：{{v1}}", { v1: tagsText(s.tags) }),
      s.after.length && tr("前置：{{v1}}", { v1: s.after.map(name).join(tr("、")) }),
      s.before.length && tr("后续：{{v1}}", { v1: s.before.map(name).join(tr("、")) }),
    ]
      .filter(Boolean)
      .join("\n");
    return { key: s.create, heading: tr("新建事项"), reason: s.reason, parts: [{ key: "create", label: tr("新建"), text, act: { create: s } }] };
  }
  const id = "task" in s ? s.task : s.delete;
  const t = board.task(id);
  const heading = t && `#${t.number} ${t.title}`;
  const was = s.was.folder_id ?? j.folder_id;
  // Not told where a folder deleted since was.
  const wasIn = t && s.was.folder_id && s.was.folder_id !== j.folder_id && board.folder(s.was.folder_id);
  const place = wasIn ? board.place(wasIn.id) : undefined;
  if ("delete" in s) {
    if (!t) return null;
    // Moved, done or given up since, it may be meant to stay.
    const changed =
      t.folder_id !== was ||
      t.done_at !== (s.was.done_at ?? null) ||
      t.dropped !== !!s.was.dropped ||
      !sameTime(t, s.was.occurrence) ||
      t.title !== s.was.title ||
      t.description !== s.was.description ||
      !sameStart(t, s.was) ||
      !sameDue(t.due, s.was.due) ||
      !sameAfter(t.due_after, s.was.due_after) ||
      !sameList(t.start_reminders, s.was.start_reminders) ||
      !sameList(t.remind_at, s.was.remind_at) ||
      !sameList(t.tags, s.was.tags);
    const current = JSON.stringify([t.folder_id, t.done_at, t.dropped, t.completions, t.title, t.description, t.start, t.start_time, t.due, t.due_after, t.start_reminders, t.remind_at, t.tags]);
    const part: Part = { key: "delete", label: tr("删除"), text: tr("删除这个事项"), act: { remove: id }, ...(changed && { now: tr("整理后改过这个事项"), current }) };
    return { key: id, heading: heading!, place, reason: s.reason, parts: [part] };
  }
  if (!t) return null;
  const date = typeof s.done === "string" && (s.was.done_at === undefined) === (t.done_at === null) ? s.done : undefined;
  // Done since, it needs none of it, unless it was to be opened again.
  if (t.done_at !== null && s.done !== false && !date) return null;
  const parts: Part[] = [];
  // A new title and description go together: the title may have left details to the description.
  const text = { ...(s.title !== undefined && { title: s.title }), ...(s.description !== undefined && { description: s.description }) };
  if (text.title !== undefined || text.description !== undefined) {
    const label = text.description === undefined ? tr("标题") : text.title === undefined ? tr("描述") : tr("标题和描述");
    const show = (title: string, description: string) =>
      [text.title !== undefined && title, text.description !== undefined && (description || tr("（空）"))].filter((x) => x !== false).join("\n\n");
    const changed = (text.title !== undefined && t.title !== s.was.title) || (text.description !== undefined && t.description !== s.was.description);
    const current = JSON.stringify([text.title !== undefined && t.title, text.description !== undefined && t.description]);
    const was = changed && { now: tr("整理后已改为：{{v1}}", { v1: show(t.title, t.description) }), current };
    parts.push({ key: "text", label, text: show(text.title ?? "", text.description ?? ""), act: { update: id, fields: text }, ...was });
  }
  // The due date, the reminders and the repeat are one part, as the reminders given take the place of
  // all three kinds (docs/ai.md#整理文件夹); of those by the start, those its start still has what they go by for.
  // A date the prerequisites gave, set as a date of its own, is a change too.
  // A start date is with them too: the reminders by it go by the one it is to have.
  const starts = s.start !== undefined;
  const start = starts ? { start: s.start, start_time: s.start_time } : t;
  const given = s.start_reminders;
  const fits = given && start.start ? given.filter((r) => start.start_time || "days" in r) : undefined;
  // None left of some given is no change, not clearing those it has.
  const byStart = fits && (fits.length || !given?.length) ? fits : undefined;
  // Those by the start it has that its new start leaves nothing to go by for go with it, as the change
  // has it: then they are changed too, and what they were is checked as given ones are.
  const kept = !starts ? t.start_reminders : start.start ? t.start_reminders?.filter((r) => start.start_time || "days" in r) : undefined;
  const reminding = byStart !== undefined || !sameList(kept, t.start_reminders);
  // As it was for what it sets, as it is for the rest.
  const from: Timing = {
    ...(starts && { starting: { date: s.was.start ?? null, time: s.was.start_time } }),
    due: s.due === undefined ? t.due : s.was.due,
    due_after: s.due === undefined ? t.due_after : s.was.due_after,
    start_reminders: reminding ? s.was.start_reminders : t.start_reminders,
    remind_at: s.remind_at ? s.was.remind_at : t.remind_at,
  };
  const to: Timing = {
    ...(starts && { starting: { date: s.start ?? null, time: s.start_time } }),
    // One due some days after its prerequisites counts them from its start, when later.
    due: s.due !== undefined ? s.due : starts ? dueAfter({ ...t, start: s.start ?? null }).due : t.due,
    due_after: s.due === undefined ? t.due_after : undefined,
    start_reminders: byStart ?? kept,
    remind_at: s.remind_at ?? t.remind_at,
  };
  if (
    (starts && !sameStart(t, start)) ||
    (s.due !== undefined && (!sameDue(t.due, s.due) || t.due_after)) ||
    !sameList(to.start_reminders, t.start_reminders) ||
    !sameList(to.remind_at, t.remind_at)
  ) {
    // Of what it sets, what has changed since.
    const changed =
      (starts && !sameStart(t, s.was)) ||
      (s.due !== undefined && (!sameDue(t.due, s.was.due) || !sameAfter(t.due_after, s.was.due_after))) ||
      (reminding && !sameList(t.start_reminders, s.was.start_reminders)) ||
      (s.remind_at !== undefined && !sameList(t.remind_at, s.was.remind_at));
    const current = JSON.stringify([
      starts && [t.start, t.start_time],
      s.due !== undefined && [t.due, t.due_after],
      reminding && t.start_reminders,
      s.remind_at !== undefined && t.remind_at,
    ]);
    const was = changed && { now: tr("整理后已改为：{{v1}}", { v1: timingText({ ...t, ...(starts && { starting: { date: t.start, time: t.start_time } }) }, now) }), current };
    const fields = {
      ...(starts && { start: s.start ?? null, start_time: s.start_time ?? null }),
      ...(s.due !== undefined && { due: s.due }),
      ...(byStart && { start_reminders: byStart }),
      ...(s.remind_at && { remind_at: s.remind_at }),
    };
    const label = starts ? (s.due === undefined ? tr("开始") : tr("开始和截止")) : s.due === undefined ? tr("提醒") : tr("截止");
    parts.push({ key: "due", label, text: `${timingText(from, now)} → ${timingText(to, now)}`, act: { update: id, fields }, ...was });
  }
  const done = typeof s.done === "boolean" ? s.done : date && t.done_at === null ? true : undefined;
  const done_at = date ? completionAt(j, date) : undefined;
  // A repeating one done that time since, or due another, would be done the next.
  if (!(done && !sameTime(t, s.was.occurrence)) && ((done !== undefined && done !== (t.done_at !== null)) || (done_at !== undefined && done_at !== t.done_at))) {
    const due = s.due === undefined ? t.due : s.due;
    const moves = due?.repeat && !lastTime(due, date ?? isoDate(now));
    const at = date && formatDue({ date }, now);
    const action = s.done === false ? tr("重新打开") : t.done_at !== null ? tr("修改完成时间") : moves ? tr("标为完成，截止时间顺延到下一次") : tr("标为完成");
    const text = at ? tr("{{action}}（{{at}}）", { action, at }) : action;
    const current = t.done_at !== null && s.was.done_at !== undefined && s.was.done_at !== t.done_at
      ? { now: tr("整理后已改为：{{v1}}", { v1: formatMoment(t.done_at, now) }), current: String(t.done_at) } : {};
    const fields = { done, done_at, today: date, occurrence: done ? s.was.occurrence : undefined };
    parts.push({ key: "done", label: tr("状态"), text, act: { update: id, fields }, ...current });
  }
  if (s.folder !== undefined && (s.folder === null || board.folder(s.folder)) && t.folder_id !== s.folder) {
    const moved = t.folder_id !== was && { now: tr("整理后已移到“{{v1}}”", { v1: board.place(t.folder_id) }), current: t.folder_id ?? "" };
    parts.push({ key: "folder", label: tr("移动"), text: tr("移到“{{v1}}”", { v1: board.place(s.folder) }), act: { update: id, fields: { folder_id: s.folder } }, ...moved });
  }
  // Those it has, or lacks, already are no change.
  const tag = (s.tag ?? []).filter((g) => !t.tags?.includes(g));
  const untag = (s.untag ?? []).filter((g) => t.tags?.includes(g));
  if (tag.length || untag.length) {
    const changed = !sameList(t.tags, s.was.tags) && { now: tr("整理后已改为：{{v1}}", { v1: tagsText(t.tags) }), current: JSON.stringify(t.tags ?? []) };
    const text = [...tag.map((g) => `+${g}`), ...untag.map((g) => `−${g}`)].join(" ");
    parts.push({ key: "tags", label: tr("标签"), text, act: { update: id, fields: { tag, untag } }, ...changed });
  }
  const before = board.before(t);
  for (const b of s.after) {
    if (before.some((x) => x.id === b) || !(board.task(b) || created.has(b))) continue;
    parts.push({ key: `after ${b}`, label: tr("前置"), text: name(b), act: { link: [b, id] } });
  }
  for (const b of s.unlink ?? []) {
    if (!before.some((x) => x.id === b)) continue;
    parts.push({ key: `unlink ${b}`, label: tr("去掉前置"), text: name(b), act: { unlink: [b, id] } });
  }
  return parts.length ? { key: id, heading: heading!, place, reason: s.reason, parts } : null;
}

/** The operations taking `parts` makes, the job's deletion last. */
export function ops(parts: Part[], j: AiJob, board: Board): Op[] {
  const creates: Extract<Op, { op: "task.create" }>[] = [];
  const made = new Set<TaskId>();
  const removed = new Set<TaskId>();
  const updates = new Map<TaskId, TaskFields>();
  const links: [TaskId, TaskId][] = [];
  const unlinks: [TaskId, TaskId][] = [];
  const looks = new Map<FolderId, { color?: FolderColor | null; icon?: FolderIcon | null }>();
  let order: TaskId[] = [];
  for (const { act: a } of parts) {
    if ("create" in a) {
      const c = a.create;
      made.add(c.create);
      creates.push({ op: "task.create", id: c.create, title: c.title, ...(c.description && { description: c.description }), ...(c.start && { start: c.start, start_time: c.start_time }), ...(c.due && { due: c.due }), ...(c.start_reminders && { start_reminders: c.start_reminders }), ...(c.remind_at && { remind_at: c.remind_at }), ...(c.tags && { tags: c.tags }), ...(c.done && { done: true, ...(typeof c.done === "string" && { done_at: completionAt(j, c.done) }) }), ...(j.folder_id && { folder_id: j.folder_id }) });
      links.push(...c.after.map((b): [TaskId, TaskId] => [b, c.create]), ...c.before.map((x): [TaskId, TaskId] => [c.create, x]));
    } else if ("update" in a) updates.set(a.update, { ...updates.get(a.update), ...a.fields });
    else if ("remove" in a) removed.add(a.remove);
    else if ("link" in a) links.push(a.link);
    else if ("unlink" in a) unlinks.push(a.unlink);
    else if ("restyle" in a) {
      const { restyle, ...look } = a;
      looks.set(restyle, { ...looks.get(restyle), ...look });
    } else order = a.order;
  }
  // A link to a new task left out, or to a task deleted, goes with it; its deletion takes its links.
  const there = (id: TaskId) => made.has(id) || (board.task(id) !== undefined && !removed.has(id));
  const today = isoDate(new Date());
  let arranged: { id: TaskId; sort_key: string }[] = [];
  if (order.length) {
    const then = relinked(board, unlinks, links);
    const list = then.tasksIn(j.folder_id).filter((t) => t.done_at === null && !removed.has(t.id) && updates.get(t.id)?.folder_id === undefined);
    arranged = arrange(then, list, order).keys;
  }
  // The new tasks go before or after the folder's others as they are then, rearranged and moved in.
  const rekeyed = new Map(arranged.map((k) => [k.id, k.sort_key]));
  const staying = board.snapshot.tasks.filter((t) => {
    const to = updates.get(t.id)?.folder_id;
    return !removed.has(t.id) && (to === undefined ? t.folder_id : to) === j.folder_id;
  });
  const keys = newKeys(staying.map((t) => rekeyed.get(t.id) ?? t.sort_key), creates.length, board.snapshot.prefs);
  const out: Op[] = [
    ...creates.map((c, i) => ({ ...c, sort_key: keys[i] })),
    ...[...updates].map(([id, { done_at, today: doneOn, ...f }]): Op => {
      const due = f.due === undefined ? board.task(id)?.due : f.due;
      return { op: "task.update", id, ...f, ...(f.done && due?.repeat ? { today: doneOn ?? today } : { done_at }) };
    }),
    ...[...removed].map((id): Op => ({ op: "task.delete", id })),
    // Taken away before others are added: turned round, a link would otherwise close a cycle.
    ...unlinks.filter(([b, a]) => there(b) && there(a)).map(([before, after]): Op => ({ op: "dep.remove", before, after })),
    ...[...new Map(links.filter(([b, a]) => there(b) && there(a)).map((l) => [`${l[0]}>${l[1]}`, l])).values()].map(
      ([before, after]): Op => ({ op: "dep.add", before, after }),
    ),
    ...[...looks].map(([id, look]): Op => ({ op: "folder.update", id, ...look })),
  ];
  out.push(...arranged.map((k): Op => ({ op: "task.update", ...k })));
  out.push({ op: "ai_job.delete", id: j.id });
  return out;
}

/** What `j`'s suggestions would still do, those with nothing left to do left out; a new order as the
 * parts `taken` of the others leave the dependencies. */
export function groups(j: AiJob, board: Board, taken: (g: Group, p: Part) => boolean): Group[] {
  const suggestions = j.suggestions ?? [];
  const created = new Map(suggestions.flatMap((s) => ("create" in s ? [[s.create, s.title] as const] : [])));
  const rest = suggestions.map((s) => ("order" in s ? null : group(s, j, board, created)));
  const acts = rest.flatMap((g) => (g ? g.parts.filter((p) => taken(g, p)).map((p) => p.act) : []));
  const then = relinked(
    board,
    acts.flatMap((a) => ("unlink" in a ? [a.unlink] : [])),
    acts.flatMap((a) => ("link" in a ? [a.link] : [])),
  );
  return suggestions.map((s, i) => ("order" in s ? group(s, j, then, created) : rest[i])).filter((g) => g !== null);
}

/** `board` with the dependencies `unlinks` taken away and `links` added, those between tasks on it. */
function relinked(board: Board, unlinks: [TaskId, TaskId][], links: [TaskId, TaskId][]): Board {
  const deps = board.snapshot.dependencies.filter((d) => !unlinks.some(([b, a]) => d.before === b && d.after === a));
  for (const [before, after] of links) {
    if (board.task(before) && board.task(after) && !deps.some((d) => d.before === before && d.after === after)) deps.push({ before, after, created_at: 0 });
  }
  return new Board({ ...board.snapshot, dependencies: deps }, board.now, board.me);
}

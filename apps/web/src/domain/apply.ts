// Applies operations to a local copy the way the server does (`crates/server/src/mutate/`), and
// yields the same kind of effects, so the app shows a change at once and can undo it locally.
// What only the server knows stays unknown: a new task's number, or that of one moved to someone
// else's, is 0 until the server's copy arrives. Sharing and leaving a folder go to the server
// directly (`views/share.tsx`), as the people to add are only known there.

import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";
import type { AiJob } from "../api/types/AiJob";
import type { AiJobId } from "../api/types/AiJobId";
import type { Attachment } from "../api/types/Attachment";
import type { AttachmentId } from "../api/types/AttachmentId";
import type { Completion } from "../api/types/Completion";
import type { Dependency } from "../api/types/Dependency";
import type { Device } from "../api/types/Device";
import type { DeviceId } from "../api/types/DeviceId";
import type { Due } from "../api/types/Due";
import type { Effect } from "../api/types/Effect";
import type { Folder } from "../api/types/Folder";
import type { FolderId } from "../api/types/FolderId";
import type { Mutation } from "../api/types/Mutation";
import type { MutationId } from "../api/types/MutationId";
import type { Op } from "../api/types/Op";
import type { Person } from "../api/types/Person";
import type { Prefs } from "../api/types/Prefs";
import type { Remind } from "../api/types/Remind";
import type { Repeat } from "../api/types/Repeat";
import type { Role } from "../api/types/Role";
import type { Share } from "../api/types/Share";
import type { Tag } from "../api/types/Tag";
import type { Snapshot } from "../api/types/Snapshot";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import { type Board, type Now, cmp, compareCompletion, comesRound, holdsUp } from "./board";
import { MAX_TAG_STYLES, MAX_TAGS, renamedStyles } from "./tags";
import { MAX_REMINDERS, startInOrder, timesInOrder } from "./dates";
import { lunarDate } from "./lunar";
import { movedOn, nextDue, nextStart, occurrence, plus, shifted } from "./repeat";
import { UserError, tr } from "../i18n";

/** What a `task.update` changes. */
export type TaskFields = Omit<Extract<Op, { op: "task.update" }>, "op" | "id">;

/** A user's data as a copy has it: without the settings that go with the account until they are known,
 * from a server too old to keep them say (`prefs.ts`); without the devices from a server too old for the
 * privacy lock's. */
export type Base = Omit<Snapshot, "prefs" | "devices"> & Partial<Pick<Snapshot, "prefs" | "devices">>;

/** A user's data, keyed for changes. */
export interface Data {
  folders: Map<FolderId, Folder>;
  tasks: Map<TaskId, Task>;
  deps: Map<string, Dependency>;
  completions: Map<string, Completion>;
  attachments: Map<AttachmentId, Attachment>;
  jobs: Map<AiJobId, AiJob>;
  shares: Map<FolderId, Share>;
  people: Map<string, Person>;
  prefs?: Prefs;
  devices?: Map<DeviceId, Device>;
}

/** What one change may hold, as `MAX_OPS` in crates/core/src/ops.rs has it. */
export const MAX_OPS = 1000;

const depKey = (before: TaskId, after: TaskId) => `${before}>${after}`;
export const completionKey = (c: Pick<Completion, "task_id" | "due" | "again">) => `${c.task_id} ${c.due} ${c.again}`;

function completionReplacement(previous: Effect | undefined, next: Effect): Completion | undefined {
  if (previous?.kind !== "completion" || !previous.before || previous.after || next.kind !== "completion" || next.before || !next.after) return;
  if (completionKey(previous.before) === completionKey(next.after) && previous.before.done !== next.after.done) return previous.before;
}

export function fromSnapshot(s: Base): Data {
  return {
    folders: new Map(s.folders.map((f) => [f.id, f])),
    tasks: new Map(s.tasks.map((t) => [t.id, t])),
    deps: new Map(s.dependencies.map((d) => [depKey(d.before, d.after), d])),
    completions: new Map(s.completions.map((c) => [completionKey(c), c])),
    attachments: new Map(s.attachments.map((a) => [a.id, a])),
    jobs: new Map(s.ai_jobs.map((j) => [j.id, j])),
    shares: new Map(s.shares.map((sh) => [sh.folder_id, sh])),
    people: new Map(s.people.map((p) => [p.id, p])),
    prefs: s.prefs,
    devices: s.devices && new Map(s.devices.map((d) => [d.id, d])),
  };
}

export function toSnapshot(d: Data): Base {
  return {
    folders: [...d.folders.values()],
    tasks: [...d.tasks.values()],
    dependencies: [...d.deps.values()],
    completions: [...d.completions.values()],
    attachments: [...d.attachments.values()],
    ai_jobs: [...d.jobs.values()],
    shares: [...d.shares.values()],
    people: [...d.people.values()],
    prefs: d.prefs,
    devices: d.devices && [...d.devices.values()],
  };
}

export function copy(d: Data): Data {
  return {
    folders: new Map(d.folders),
    tasks: new Map(d.tasks),
    deps: new Map(d.deps),
    completions: new Map(d.completions),
    attachments: new Map(d.attachments),
    jobs: new Map(d.jobs),
    shares: new Map(d.shares),
    people: new Map(d.people),
    prefs: d.prefs,
    devices: d.devices && new Map(d.devices),
  };
}

/** Sets each changed entity to how the effect left it. */
export function replay(d: Data, effects: Effect[]) {
  for (const e of effects) set(d, e, "after");
}

/** Puts each changed entity back to how it was before, newest change first. */
export function revert(d: Data, effects: Effect[]) {
  for (const e of [...effects].reverse()) set(d, e, "before");
}

function set(d: Data, e: Effect, side: "before" | "after") {
  switch (e.kind) {
    case "folder": {
      const [id, v] = [(e.before ?? e.after)!.id, e[side]];
      if (v) d.folders.set(id, v);
      else d.folders.delete(id);
      return;
    }
    case "task": {
      const [id, v] = [(e.before ?? e.after)!.id, e[side]];
      if (v) d.tasks.set(id, v);
      else d.tasks.delete(id);
      return;
    }
    case "dependency": {
      const dep = (e.before ?? e.after)!;
      const [key, v] = [depKey(dep.before, dep.after), e[side]];
      if (v) d.deps.set(key, v);
      else d.deps.delete(key);
      return;
    }
    case "completion": {
      const [key, v] = [completionKey((e.before ?? e.after)!), e[side]];
      if (v) d.completions.set(key, v);
      else d.completions.delete(key);
      return;
    }
    case "attachment": {
      const [id, v] = [(e.before ?? e.after)!.id, e[side]];
      if (v) d.attachments.set(id, v);
      else d.attachments.delete(id);
      return;
    }
    case "ai_job": {
      const [id, v] = [(e.before ?? e.after)!.id, e[side]];
      if (v) d.jobs.set(id, v);
      else d.jobs.delete(id);
      return;
    }
    case "share": {
      const [id, v] = [(e.before ?? e.after)!.folder_id, e[side]];
      if (v) d.shares.set(id, v);
      else d.shares.delete(id);
      return;
    }
    case "person": {
      const [id, v] = [(e.before ?? e.after)!.id, e[side]];
      if (v) d.people.set(id, v);
      else d.people.delete(id);
      return;
    }
    case "prefs":
      d.prefs = e[side];
      return;
    case "device": {
      const [id, v] = [(e.before ?? e.after)!.id, e[side]];
      if (v) (d.devices ??= new Map()).set(id, v);
      else d.devices?.delete(id);
    }
  }
}

/** Why the server would turn the operations down, in its words. */
export class Rejected extends UserError {
  constructor(
    readonly code: string,
    message: string,
    readonly field?: string,
  ) {
    super(message);
  }
}

export interface Context {
  /** The user making the change. */
  me: string;
  now: number;
  /** The day and time on the device that made it. */
  local: Now;
  /** What an earlier mutation changed, for undoing it; `undefined` when this copy does not know. */
  effectsOf(id: MutationId): Effect[] | undefined;
  /** What the changes after mutation `id`, up to the one being made, did, as far as this copy knows. */
  effectsAfter(id: MutationId): Effect[][];
}

/** The day and time on the device that made `m`, as the server takes them (`mutate::local`): as given
 * with it, or with a task done in it, or else UTC's at `at`. */
export function localOf(m: Mutation, at: number): Now {
  if (m.today) return { today: m.today, ...(m.time && { time: m.time }) };
  for (const op of m.ops) if (op.op === "task.update" && op.today) return { today: op.today };
  const utc = new Date(at).toISOString();
  return { today: utc.slice(0, 10), time: utc.slice(11, 16) };
}

/** Applies the operations to `d` and returns what changed. On failure `d` is left as it was. */
export function apply(d: Data, ops: Op[], cx: Context): Effect[] {
  const a = new Applier(d, cx, ops);
  try {
    for (const op of ops) a.op(op);
    a.settle();
  } catch (e) {
    revert(d, a.effects);
    throw e;
  }
  return a.effects;
}

/** Where something is, as far as who can see it: the user's own data, or a folder its owner shares. */
interface Space {
  owner: string;
  /** The shared folder. */
  root: FolderId | null;
  members: string[];
  /** Those of the members who can only view it. */
  viewers: string[];
}

const sees = (space: Space, user: string) => space.owner === user || space.members.includes(user);
const edits = (space: Space, user: string) => sees(space, user) && !space.viewers.includes(user);

/** The people `users` may be assigned to a task in `space`: some of those it is shared with. */
function checkAssignees(space: Space, users: string[]) {
  if (!users.length) return;
  if (!space.root) throw new Rejected("invalid", tr("只有共享的文件夹里的事项能设负责人"));
  if (!users.every((u) => edits(space, u))) throw new Rejected("invalid", tr("负责人须是这个文件夹的共享人或可编辑的成员"));
}

class Applier {
  readonly effects: Effect[] = [];
  /** How many tasks the change makes in each folder with no place given. */
  private readonly unplaced = new Map<FolderId | null, number>();
  /** Where those go before the others, the keys left for them once the first is made. */
  private readonly tops = new Map<FolderId | null, string[]>();

  constructor(
    private readonly d: Data,
    private readonly cx: Context,
    ops: Op[],
  ) {
    for (const op of ops) {
      if (op.op === "task.create" && op.sort_key === undefined) this.unplaced.set(op.folder_id ?? null, (this.unplaced.get(op.folder_id ?? null) ?? 0) + 1);
    }
  }

  /** As mutate/writes.rs has it: where a task made in `folder`, among `keys`, with no place given goes. */
  private newTaskKey(folder: FolderId | null, keys: string[]): string {
    if (this.d.prefs?.new_tasks === "bottom") return lastKey(keys);
    let left = this.tops.get(folder);
    if (!left) this.tops.set(folder, (left = firstKeys(keys, this.unplaced.get(folder)!)));
    return left.shift()!;
  }

  op(op: Op) {
    const now = this.cx.now;
    switch (op.op) {
      case "folder.create": {
        if (this.d.folders.has(op.id)) throw new Rejected("conflict", tr("文件夹 ID 已存在"));
        const parent = op.parent_id ?? null;
        if (parent) this.folder(parent);
        const keys = [...this.d.folders.values()].filter((f) => f.parent_id === parent).map((f) => f.sort_key);
        const sort_key = op.sort_key ?? lastKey(keys);
        this.createFolder({
          id: op.id,
          parent_id: parent,
          name: op.name,
          sort_key,
          color: op.color ?? null,
          icon: op.icon ?? null,
          created_at: now,
          updated_at: now,
        });
        return;
      }
      case "folder.update": {
        const before = this.folder(op.id);
        const f = { ...before };
        if (op.name !== undefined) f.name = op.name;
        if (op.parent_id !== undefined) f.parent_id = op.parent_id;
        if (op.sort_key !== undefined) f.sort_key = op.sort_key;
        if (op.color !== undefined) f.color = op.color;
        if (op.icon !== undefined) f.icon = op.icon;
        this.updateFolder(before, f);
        return;
      }
      case "folder.delete":
        this.folder(op.id);
        this.deleteFolder(op.id);
        return;
      case "task.create": {
        if (this.d.tasks.has(op.id)) throw new Rejected("conflict", tr("事项 ID 已存在"));
        if (op.due && op.due_after) throw bothDue();
        if (op.done_at !== undefined) {
          checkDoneAt(op.done_at, now);
          if (!op.done) throw new Rejected("invalid", tr("新建事项时，只有标为完成才能指定完成时间"), "done_at");
          if (op.due?.repeat) throw new Rejected("invalid", tr("重复的事项要修改完成记录里的日期"), "done_at");
        }
        const folder = op.folder_id ?? null;
        if (folder) this.folder(folder);
        const keys = [...this.d.tasks.values()].filter((t) => t.folder_id === folder).map((t) => t.sort_key);
        const assignees = [...new Set(op.assignees)].sort();
        checkAssignees(this.space(folder), assignees);
        this.createTask({
          id: op.id,
          number: 0,
          folder_id: folder,
          title: op.title,
          description: op.description ?? "",
          done_at: op.done ? (op.done_at ?? now) : null,
          dropped: false,
          start: op.start ?? null,
          start_time: op.start_time,
          start_reminders: byStart(op.start_time, op.start_reminders ?? []),
          remind_at: listed(timesInOrder(op.remind_at ?? [])),
          due_after: op.due_after,
          due: op.due ?? null,
          sort_key: op.sort_key ?? this.newTaskKey(folder, keys),
          assignees,
          tags: listed(retag([], op.tags ?? [], [])),
          created_at: now,
          updated_at: now,
          created_by: this.cx.me,
          updated_by: this.cx.me,
          created_via: null,
          updated_via: null,
        });
        return;
      }
      case "task.update": {
        const before = this.task(op.id);
        const t = { ...before };
        if (op.folder_id !== undefined) t.folder_id = op.folder_id;
        if (op.title !== undefined) t.title = op.title;
        if (op.description !== undefined) t.description = op.description;
        if (op.start !== undefined) {
          // The time goes with the date; a new date keeps it.
          if (op.start === null) t.start_time = undefined;
          t.start = op.start;
        }
        if (op.start_time !== undefined) t.start_time = op.start_time ?? undefined;
        t.start_reminders = op.start_reminders ? byStart(t.start_time, op.start_reminders) : fitStart(t);
        if (op.remind_at) t.remind_at = listed(timesInOrder(op.remind_at));
        if (op.due !== undefined && op.due_after !== undefined) throw bothDue();
        if (op.due !== undefined) {
          // As given, before doing it the last time could take the repeat away.
          checkRepeat(t.title, op.due);
          t.due = op.due;
          t.due_after = undefined;
          t.unlocked_on = undefined;
        }
        if (op.due_after !== undefined) {
          // As in mutate/ops.rs: turned to or from counting after the prerequisites, the due date goes.
          if (!t.due_after !== (op.due_after === null)) {
            t.unlocked_on = undefined;
            t.due = null;
          }
          t.due_after = op.due_after ?? undefined;
        }
        if (op.sort_key !== undefined) t.sort_key = op.sort_key;
        if (op.assign?.length || op.unassign?.length) {
          if (t.folder_id !== before.folder_id && t.folder_id) this.folder(t.folder_id);
          checkAssignees(this.space(t.folder_id), op.assign ?? []);
          t.assignees = [...new Set([...t.assignees, ...(op.assign ?? [])])].filter((u) => !op.unassign?.includes(u)).sort();
        }
        if (op.tag?.length || op.untag?.length) t.tags = listed(retag(t.tags ?? [], op.tag ?? [], op.untag ?? []));
        if (op.done_at !== undefined) {
          checkDoneAt(op.done_at, now);
          if (t.due?.repeat) throw new Rejected("invalid", tr("重复的事项要修改完成记录里的日期"), "done_at");
          if (op.done === false || (op.done !== true && t.done_at === null)) {
            throw new Rejected("invalid", tr("只有已结束或标为完成的事项才能指定完成时间"), "done_at");
          }
        }
        let record: Completion | undefined;
        // Done from a list behind the task: that time of a repeating one is done already, or gone
        // (docs/api.md#改动).
        const time = occurrence(before);
        const behind = !!op.occurrence && !!time && (op.occurrence.due !== time.due || op.occurrence.completions !== time.completions);
        // Done once given up, it was done after all, ending when it did; not a time of a repeating one
        // a list behind showed, which giving it up ended (docs/api.md#改动).
        if (op.done && t.dropped) {
          if (!op.occurrence) t.dropped = false;
        }
        else if (op.done !== undefined && op.done !== (t.done_at !== null) && !(op.done && behind)) {
          t.dropped = false;
          const repeat = t.due?.repeat;
          // Done, a repeating task stays open, due next time; done the last time, it is done
          // (docs/design/repeat.md#重复).
          if (op.done && t.due && repeat) {
            if (!op.today) throw new Rejected("invalid", tr("完成重复的事项需要给出今天的日期"));
            record = { task_id: t.id, due: t.due.date, done: op.today, again: this.nextAgain(t.id, t.due.date) };
            const date = nextDue(repeat, t.due.date, op.today);
            if (date) {
              // The start date keeps as far before it, at the same time (docs/design/dates.md#开始时间).
              if (t.start) t.start = nextStart(t.due, t.start, t.start_time, date);
              t.due = movedOn(t.due, date);
            } else {
              const { repeat: ended, ...rest } = t.due;
              t.due = rest;
              t.done_at = now;
            }
            t.completions = { count: (t.completions?.count ?? 0) + 1, last: op.today };
          } else t.done_at = op.done ? now : null;
        }
        if (op.done_at !== undefined) t.done_at = op.done_at;
        this.updateTask(before, t);
        if (record) this.recordCompletion(record);
        return;
      }
      case "task.drop": {
        const before = this.task(op.id);
        // Done already, it ends given up as it did; for good, with no next time (docs/design.md#放弃).
        const t = { ...before, done_at: before.done_at ?? now, dropped: true };
        if (t.due?.repeat) {
          const { repeat, ...rest } = t.due;
          t.due = rest;
        }
        this.updateTask(before, t);
        return;
      }
      case "task.delete":
        this.task(op.id);
        this.deleteTask(op.id);
        return;
      case "completion.update": {
        const before = this.task(op.task_id);
        const old = this.d.completions.get(completionKey(op));
        if (!old) throw new Rejected("not_found", tr("该完成记录不存在"));
        if (op.done < "1970-01-01") throw new Rejected("invalid", tr("完成日期不能早于 1970-01-01"), "done");
        if (op.done > this.cx.local.today) throw new Rejected("invalid", tr("完成日期不能晚于今天"), "done");
        if (op.done === old.done) return;
        const others = [...this.d.completions.values()].filter((c) => c.task_id === op.task_id && c !== old);
        const latest = !others.some((c) => compareCompletion(c, old) > 0);
        const t = { ...before };
        this.deleteCompletion(old);
        this.recordCompletion({ ...old, done: op.done });
        if (t.completions) t.completions = { ...t.completions, last: others.reduce((last, c) => c.done > last ? c.done : last, op.done) };
        if (latest && t.due?.repeat?.from === "done") {
          const next = nextDue(t.due.repeat, op.due, op.done);
          const date = next ?? op.due;
          if (t.start) t.start = shifted(t.start, t.due.date, date);
          if (next) {
            t.due = { ...t.due, date };
          } else {
            const { repeat, ...due } = t.due;
            t.due = { ...due, date };
            t.done_at = now;
          }
        }
        this.updateTask(before, t);
        return;
      }
      case "dep.add":
        if (op.before === op.after) throw new Rejected("invalid", tr("事项不能依赖自己"));
        if (!this.together(op.before, op.after)) {
          throw new Rejected("invalid", tr("只能连同一处的事项：私人的事项之间，或同一个共享的文件夹里的事项之间"));
        }
        if (this.d.deps.has(depKey(op.before, op.after))) throw new Rejected("conflict", tr("该依赖已存在"));
        this.createDependency({ before: op.before, after: op.after, created_at: now });
        return;
      case "dep.remove": {
        const dep = this.d.deps.get(depKey(op.before, op.after));
        if (!dep) throw new Rejected("not_found", tr("该依赖不存在"));
        this.deleteDependency(dep);
        return;
      }
      case "attachment.add": {
        // Whether its file is there, and is the user's, only the server knows.
        if (this.d.attachments.has(op.id)) throw new Rejected("conflict", tr("附件 ID 已存在"));
        if ((op.task_id === undefined) === (op.job_id === undefined)) {
          throw new Rejected("invalid", tr("附件要属于一个事项或一条 AI 整理请求：task_id 和 job_id 给且只给一个"));
        }
        const a: Attachment = {
          id: op.id,
          task_id: op.task_id ?? null,
          job_id: op.job_id ?? null,
          name: op.name,
          type: op.type,
          size: op.size,
          created_at: now,
        };
        this.createAttachment(a);
        return;
      }
      case "attachment.update": {
        const before = this.attachment(op.id);
        const a = { ...before };
        if (op.name !== undefined) a.name = op.name;
        if (op.task_id !== undefined) [a.task_id, a.job_id] = [op.task_id, null];
        this.updateAttachment(before, a);
        return;
      }
      case "attachment.delete":
        this.deleteAttachment(this.attachment(op.id));
        return;
      case "ai_job.create": {
        if (this.d.jobs.has(op.id)) throw new Rejected("conflict", tr("请求 ID 已存在"));
        const folder = op.folder_id ?? null;
        if (folder) this.folder(folder);
        this.createJob({
          id: op.id,
          folder_id: folder,
          kind: op.kind ?? "organize",
          text: op.text,
          local_time: op.local_time,
          ...(op.day && { day: op.day }),
          ...(op.time && { time: op.time }),
          ...(op.apply && { apply: true }),
          ...(op.reminders && { reminders: op.reminders }),
          state: "waiting",
          error: null,
          suggestions: null,
          created_at: now,
          updated_at: now,
        });
        return;
      }
      case "ai_job.retry": {
        const before = this.job(op.id);
        if (before.state === "running") throw new Rejected("conflict", tr("正在整理，稍后再改"));
        if (before.state === "waiting") throw new Rejected("conflict", tr("这条请求已在等待整理"));
        const { reminders: _, to_tidy: _toTidy, ...kept } = before;
        const j: AiJob = { ...kept, state: "waiting", error: null, suggestions: null, ...(op.reminders && { reminders: op.reminders }) };
        if (op.text !== undefined) j.text = op.text;
        if (op.folder_id !== undefined) {
          if (op.folder_id) this.folder(op.folder_id);
          j.folder_id = op.folder_id;
        }
        this.updateJob(before, j);
        return;
      }
      case "ai_job.delete": {
        const j = this.job(op.id);
        if (op.if_updated_at !== undefined && op.if_updated_at !== j.updated_at) throw new Rejected("conflict", tr("整理结果已更新"));
        this.deleteJob(j);
        return;
      }
      case "share.add":
      case "share.remove":
      case "share.role":
        throw new Rejected("offline", tr("添加、移除成员和改权限需要联网"));
      case "prefs.set": {
        const was = this.d.prefs;
        if (!was) throw new Rejected("invalid", tr("服务器还不能保存这项设置"));
        // In the order the server writes them, for `same`.
        const to = <T,>(was: T | undefined, now: T | null | undefined) => (now === undefined || (op.if_unset && was !== undefined) ? was : (now ?? undefined));
        const prefs = {
          language: to(was.language, op.language),
          reminders: to(was.reminders, op.reminders),
          accent: to(was.accent, op.accent),
          week_start: to(was.week_start, op.week_start),
          time_grid: to(was.time_grid, op.time_grid),
          holidays: to(was.holidays, op.holidays),
          holiday_region: to(was.holiday_region, op.holiday_region),
          lunar: to(was.lunar, op.lunar),
          task_colors: to(was.task_colors, op.task_colors),
          countdown: to(was.countdown, op.countdown),
          keep_done: to(was.keep_done, op.keep_done),
          add_to: to(was.add_to, op.add_to),
          new_tasks: to(was.new_tasks, op.new_tasks),
          hidden_from_next: to(was.hidden_from_next, op.hidden_from_next),
          calendar_only_mine: to(was.calendar_only_mine, op.calendar_only_mine),
          tidy_prompts: to(was.tidy_prompts, op.tidy_prompts),
          ai_pictures: to(was.ai_pictures, op.ai_pictures),
          tag_styles: to(was.tag_styles, op.tag_styles),
          filters: to(was.filters, op.filters),
          time_zone: to(was.time_zone, op.time_zone),
          system_language: to(was.system_language, op.system_language),
        } satisfies Record<keyof Prefs, unknown>;
        checkStyles(prefs, "invalid");
        if (!same(was, prefs)) this.push({ kind: "prefs", before: was, after: prefs });
        return;
      }
      case "tag.rename":
        this.retagAll(op.from, op.to);
        return;
      case "tag.delete":
        this.retagAll(op.name, null);
        return;
      case "device.set": {
        const was = this.devices().get(op.id);
        const request = was?.request?.at === op.answered ? undefined : was?.request;
        this.setDevice(was, { id: op.id, name: op.name, desktop: op.desktop, pin: op.pin !== false, ...(was?.alias && { alias: was.alias }), locked: op.locked, ...(request && { request }) });
        return;
      }
      case "device.request": {
        const was = this.devices().get(op.id);
        if (!was) throw new Rejected("not_found", tr("这台设备已不在列表里"));
        this.setDevice(was, { ...was, request: { lock: op.lock, by: op.by, at: op.at } });
        return;
      }
      case "device.alias": {
        const was = this.devices().get(op.id);
        if (!was) throw new Rejected("not_found", tr("这台设备已不在列表里"));
        const { alias: _, ...own } = was;
        this.setDevice(was, op.alias ? { ...own, alias: op.alias } : own);
        return;
      }
      case "device.remove": {
        const was = this.devices().get(op.id);
        if (was) this.push({ kind: "device", before: was, after: null });
        return;
      }
      case "undo":
        this.undo(op.mutation);
        return;
    }
  }

  private devices() {
    if (!this.d.devices) throw new Rejected("invalid", tr("服务器版本太旧，不能远程锁定"));
    return this.d.devices;
  }

  private setDevice(was: Device | undefined, d: Device) {
    if (!same(was, d)) this.push({ kind: "device", before: was ?? null, after: d });
  }

  /** As in mutate/ops.rs: tag `to` in place of `tag` on the tasks the user may change, or with none
   * taken off; their style follows, and their kept filters when it is renamed. */
  private retagAll(tag: Tag, to: Tag | null) {
    if (to === tag) return;
    for (const t of [...this.d.tasks.values()]) {
      const root = this.root(t.folder_id);
      if (!t.tags?.includes(tag) || (root && this.d.shares.get(root)!.viewers.includes(this.cx.me))) continue;
      this.updateTask(t, { ...t, tags: listed(renamed(t.tags, tag, to)) });
    }
    const was = this.d.prefs;
    if (!was) return;
    const prefs = {
      ...was,
      tag_styles: was.tag_styles && renamedStyles(was.tag_styles, tag, to),
      filters: was.filters && to !== null ? was.filters.map((f) => ({ ...f, tags: f.tags && renamed(f.tags, tag, to) })) : was.filters,
    };
    if (!same(was, prefs)) this.push({ kind: "prefs", before: was, after: prefs });
  }

  /** Whether tasks `a` and `b` are in the same place, where they can be linked: both private, or in
   * the same shared folder. */
  private together(a: TaskId, b: TaskId): boolean {
    return this.root(this.task(a).folder_id) === this.root(this.task(b).folder_id);
  }

  /** The shared folder `f` is in, or is. */
  private root(f: FolderId | null): FolderId | null {
    for (let cur = f; cur !== null; cur = this.d.folders.get(cur)!.parent_id) if (this.d.shares.has(cur)) return cur;
    return null;
  }

  /** Where what is in folder `f` is, to be changed: not where the user can only view it, which every
   * change of anything finds out by (docs/design/sharing.md). */
  private space(f: FolderId | null): Space {
    const root = this.root(f);
    const share = root ? this.d.shares.get(root)! : undefined;
    if (share?.viewers.includes(this.cx.me)) throw new Rejected("forbidden", tr("只能查看这个共享的文件夹，不能修改"));
    return { owner: share?.owner ?? this.cx.me, root, members: share?.members ?? [], viewers: share?.viewers ?? [] };
  }

  /** The folders in the subtree rooted at `id`, it first, each before its subfolders. */
  private subtree(id: FolderId): Folder[] {
    const list = [this.d.folders.get(id)!];
    for (let i = 0; i < list.length; i++) for (const f of this.d.folders.values()) if (f.parent_id === list[i].id) list.push(f);
    return list;
  }

  private subtreeTasks(id: FolderId): Task[] {
    const inside = new Set(this.subtree(id).map((f) => f.id));
    return [...this.d.tasks.values()].filter((t) => t.folder_id !== null && inside.has(t.folder_id));
  }

  private folder(id: FolderId): Folder {
    const f = this.d.folders.get(id);
    if (!f) throw new Rejected("not_found", tr("文件夹不存在"));
    this.space(id);
    return f;
  }

  private task(id: TaskId): Task {
    const t = this.d.tasks.get(id);
    if (!t) throw new Rejected("not_found", tr("事项不存在"));
    this.space(t.folder_id);
    return t;
  }

  private job(id: AiJobId): AiJob {
    const j = this.d.jobs.get(id);
    if (!j) throw new Rejected("not_found", tr("AI 整理请求不存在"));
    return j;
  }

  private attachment(id: AttachmentId): Attachment {
    const a = this.d.attachments.get(id);
    if (!a) throw new Rejected("not_found", tr("附件不存在"));
    return a;
  }

  /** What `a` belongs to, which has to be there. */
  private holder(a: Attachment) {
    if (a.task_id !== null) this.task(a.task_id);
    else this.job(a.job_id!);
  }

  private createAttachment(a: Attachment) {
    this.holder(a);
    this.push({ kind: "attachment", before: null, after: a });
  }

  private updateAttachment(before: Attachment, after: Attachment) {
    if (same(before, after)) return;
    this.holder(before);
    if (after.task_id !== before.task_id || after.job_id !== before.job_id) this.holder(after);
    this.push({ kind: "attachment", before, after });
  }

  private deleteAttachment(a: Attachment) {
    this.holder(a);
    this.push({ kind: "attachment", before: a, after: null });
  }

  private deleteJob(j: AiJob) {
    for (const a of [...this.d.attachments.values()]) if (a.job_id === j.id) this.deleteAttachment(a);
    this.push({ kind: "ai_job", before: j, after: null });
  }

  /** Job `j` back as it was, gone since, in its folder if that is still there. */
  private jobBack(j: AiJob) {
    if (j.folder_id !== null && !this.d.folders.has(j.folder_id)) throw new Rejected("not_found", tr("AI 整理请求原所在的文件夹已删除"));
    this.space(j.folder_id);
    this.createJob(was(j, this.cx.now));
  }

  private createJob(j: AiJob) {
    this.push({ kind: "ai_job", before: null, after: j });
  }

  private updateJob(before: AiJob, after: AiJob) {
    if (same(before, after)) return;
    this.push({ kind: "ai_job", before, after: { ...after, updated_at: this.cx.now } });
  }

  private push(e: Effect) {
    this.effects.push(e);
    set(this.d, e, "after");
  }

  /** As `Cx::settle` in mutate/mod.rs: of the tasks due some days after their prerequisites are done that
   * the change concerns, gives those with all of them done the day it was made, and takes that back
   * from those a prerequisite came to hold up in it, but for a repeating one done before, its time come
   * round again (docs/design/dates.md#前置完成后的截止). */
  settle() {
    const local = this.cx.local;
    const concerned = new Set<TaskId>();
    // A prerequisite that came to hold up a task, and the task, as `depKey` has them.
    const held = new Set<string>();
    // Tasks that came to hold up those after them, or stopped.
    const turned: [TaskId, boolean][] = [];
    for (const e of this.effects) {
      if (e.kind === "task" && e.after) {
        if (e.after.due_after) concerned.add(e.after.id);
        const holds = holdsUp(e.after, local);
        if (e.before && holds !== holdsUp(e.before, local)) turned.push([e.after.id, holds]);
      } else if (e.kind === "dependency") {
        const dep = (e.before ?? e.after)!;
        concerned.add(dep.after);
        if (e.after) held.add(depKey(dep.before, dep.after));
      }
    }
    for (const [id, holds] of turned) {
      for (const dep of this.d.deps.values()) {
        if (dep.before !== id) continue;
        concerned.add(dep.after);
        if (holds) held.add(depKey(dep.before, dep.after));
      }
    }
    for (const id of concerned) {
      const t = this.d.tasks.get(id);
      if (!t?.due_after) continue;
      const holding = [...this.d.deps.values()].filter((dep) => dep.after === id && holdsUp(this.d.tasks.get(dep.before)!, local));
      if (!t.unlocked_on && !holding.length) this.updateTask(t, { ...t, unlocked_on: local.today });
      else if (t.unlocked_on && holding.some((dep) => held.has(depKey(dep.before, id)) && !comesRound(this.d.tasks.get(dep.before)!))) {
        this.updateTask(t, { ...t, unlocked_on: undefined });
      }
    }
  }

  private checkName(f: Folder) {
    for (const o of this.d.folders.values()) {
      // Folders others share are at the top of no tree of the user's.
      const elsewhere = this.d.shares.get(o.id)?.owner !== undefined && this.d.shares.get(o.id)!.owner !== this.cx.me;
      if (o.id !== f.id && o.parent_id === f.parent_id && o.name === f.name && !elsewhere) {
        throw new Rejected("conflict", tr("同一层级已有名为“{{name}}”的文件夹", { name: f.name }));
      }
    }
  }

  private createFolder(f: Folder) {
    this.space(f.parent_id);
    this.checkName(f);
    this.push({ kind: "folder", before: null, after: f });
  }

  /** Changes a folder. One moved into or out of a shared folder takes along everything in it; its
   * tasks lose the dependencies on what stays behind, and the assignees who can't see them now. */
  private updateFolder(before: Folder, after: Folder) {
    if (same(before, after)) return;
    const from = this.space(before.id);
    const shared = from.root === before.id;
    if (shared && from.owner !== this.cx.me) throw new Rejected("forbidden", tr("只有共享人能改名、移动或删除共享的文件夹"));
    let to = from;
    if (after.parent_id !== before.parent_id && after.parent_id !== null) {
      this.folder(after.parent_id);
      for (let cur: FolderId | null = after.parent_id; cur !== null; cur = this.d.folders.get(cur)!.parent_id) {
        if (cur === after.id) throw new Rejected("folder_cycle", tr("文件夹不能移入自身或其子文件夹"));
      }
    }
    if (after.parent_id !== before.parent_id) {
      const there = this.space(after.parent_id);
      if (there.root && this.subtree(before.id).some((f) => this.d.shares.has(f.id))) {
        throw new Rejected("invalid", tr("共享的文件夹不能放进另一个共享的文件夹"));
      }
      // A shared folder takes its space along.
      if (!shared) to = there;
    }
    if (after.parent_id !== before.parent_id || after.name !== before.name) this.checkName(after);
    if (from.root !== to.root) {
      this.cutOff(before.id);
      this.carry(before.id, from, to);
    }
    this.push({ kind: "folder", before, after: { ...after, updated_at: this.cx.now } });
  }

  /** Removes the dependencies between the tasks in the subtree rooted at `id` and those outside it. */
  private cutOff(id: FolderId) {
    const inside = new Set(this.subtreeTasks(id).map((t) => t.id));
    for (const dep of [...this.d.deps.values()]) {
      if (inside.has(dep.before) !== inside.has(dep.after)) this.deleteDependency(dep);
    }
  }

  /** Makes the tasks in the subtree rooted at `id`, moved from `from` to `to`, belong there: to `to`'s
   * owner, numbered anew if that is someone else, assigned only to people there. */
  private carry(id: FolderId, from: Space, to: Space) {
    for (const t of this.subtreeTasks(id)) {
      const after = { ...t, assignees: t.assignees.filter((u) => to.root && edits(to, u)) };
      if (to.owner !== from.owner) after.number = 0;
      if (!same(t, after)) this.push({ kind: "task", before: t, after });
    }
  }

  /** Removes everything in the subtree: dependencies, attachments, completion records, tasks, AI jobs, then folders deepest first, so that
   * undo brings it all back in reverse order. Shared folders inside go first. A shared folder stops
   * being shared first, its tasks assigned to nobody before, so that bringing it back shares it again
   * and then assigns them again. */
  private deleteFolder(id: FolderId) {
    this.space(id);
    const share = this.d.shares.get(id);
    if (share) {
      if (share.owner !== this.cx.me) throw new Rejected("forbidden", tr("只有共享人能改名、移动或删除共享的文件夹"));
      for (const t of this.subtreeTasks(id)) if (t.assignees.length) this.push({ kind: "task", before: t, after: { ...t, assignees: [] } });
      this.push({ kind: "share", before: share, after: null });
    } else if (!this.root(id)) {
      for (const f of this.subtree(id)) if (this.d.shares.has(f.id)) this.deleteFolder(f.id);
    }
    const depth = new Map<FolderId, number>([[id, 0]]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const f of this.d.folders.values()) {
        if (!depth.has(f.id) && f.parent_id !== null && depth.has(f.parent_id)) {
          depth.set(f.id, depth.get(f.parent_id)! + 1);
          grew = true;
        }
      }
    }
    const tasks = [...this.d.tasks.values()].filter((t) => t.folder_id !== null && depth.has(t.folder_id));
    const ids = new Set(tasks.map((t) => t.id));
    for (const dep of [...this.d.deps.values()].filter((dep) => ids.has(dep.before) || ids.has(dep.after))) {
      this.push({ kind: "dependency", before: dep, after: null });
    }
    for (const a of [...this.d.attachments.values()].filter((a) => a.task_id !== null && ids.has(a.task_id))) this.deleteAttachment(a);
    for (const c of [...this.d.completions.values()]) if (ids.has(c.task_id)) this.deleteCompletion(c);
    for (const t of tasks) this.push({ kind: "task", before: t, after: null });
    for (const j of [...this.d.jobs.values()].filter((j) => j.folder_id !== null && depth.has(j.folder_id))) this.deleteJob(j);
    const folders = [...depth].sort((a, b) => b[1] - a[1]).map(([f]) => this.d.folders.get(f)!);
    for (const f of folders) this.push({ kind: "folder", before: f, after: null });
  }

  private createTask(task: Task) {
    const t = dueAfter(task);
    checkTask(t);
    const space = this.space(t.folder_id);
    this.push({ kind: "task", before: null, after: { ...t, assignees: t.assignees.filter((u) => space.root && edits(space, u)) } });
  }

  /** Changes a task. One moved into or out of a shared folder loses its dependencies and the
   * assignees who can't see it now, and belongs to the owner of where it is. */
  private updateTask(before: Task, changed: Task) {
    const after = dueAfter(changed);
    if (same(before, after)) return;
    checkTask(after);
    if (after.folder_id !== before.folder_id && after.folder_id !== null) this.folder(after.folder_id);
    const [from, to] = [this.space(before.folder_id), this.space(after.folder_id)];
    if (from.root !== to.root) {
      for (const dep of [...this.d.deps.values()]) if (dep.before === before.id || dep.after === before.id) this.deleteDependency(dep);
    }
    const t = { ...after, assignees: after.assignees.filter((u) => to.root && edits(to, u)) };
    // The number the new owner gives it, or gives back, comes with the server's copy.
    if (to.owner !== from.owner) t.number = 0;
    this.push({ kind: "task", before, after: { ...t, updated_at: this.cx.now, updated_by: this.cx.me, updated_via: null } });
  }

  private deleteTask(id: TaskId) {
    for (const dep of [...this.d.deps.values()].filter((dep) => dep.before === id || dep.after === id)) {
      this.push({ kind: "dependency", before: dep, after: null });
    }
    for (const a of [...this.d.attachments.values()]) if (a.task_id === id) this.deleteAttachment(a);
    for (const c of [...this.d.completions.values()]) if (c.task_id === id) this.deleteCompletion(c);
    this.push({ kind: "task", before: this.task(id), after: null });
  }

  private createDependency(dep: Dependency) {
    const path = this.chain(dep.after, dep.before);
    if (path) {
      const titles = [dep.before, ...path].map((id) => `“${this.task(id).title}”`).join(" → ");
      throw new Rejected("cycle", tr("添加该依赖将形成循环：{{titles}}", { titles }));
    }
    this.push({ kind: "dependency", before: null, after: dep });
  }

  private deleteDependency(dep: Dependency) {
    this.task(dep.before);
    this.push({ kind: "dependency", before: dep, after: null });
  }

  /** The `again` of a new record of the time task `id` was due on `due`: after those it has. */
  private nextAgain(id: TaskId, due: string) {
    let next = 0;
    for (const c of this.d.completions.values()) if (c.task_id === id && c.due === due) next = Math.max(next, c.again + 1);
    return next;
  }

  /** Records a time its task was done. */
  private recordCompletion(c: Completion) {
    this.task(c.task_id);
    this.push({ kind: "completion", before: null, after: c });
  }

  private deleteCompletion(c: Completion) {
    this.task(c.task_id);
    this.push({ kind: "completion", before: c, after: null });
  }

  /** Shares the user's folder `root` with `user` too. The first time, its tasks lose their
   * dependencies on those outside it. */
  private addMember(root: FolderId, user: string) {
    const share = this.d.shares.get(root);
    if (!share) this.cutOff(root);
    const members = [...(share?.members ?? []), user].sort();
    this.push({ kind: "share", before: share ?? null, after: { folder_id: root, owner: this.cx.me, members, viewers: share?.viewers ?? [] } });
  }

  /** Takes `user` of the user's shared folder `root` off the tasks they were to do, everyone off them
   * when `everyone`. */
  private unassign(root: FolderId, user: string, everyone: boolean) {
    for (const t of this.subtreeTasks(root)) {
      const assignees = t.assignees.filter((u) => !everyone && u !== user);
      if (assignees.length !== t.assignees.length) this.push({ kind: "task", before: t, after: { ...t, assignees } });
    }
  }

  /** Lets `user` change what is in the user's shared folder `root`, or only view it, then off the
   * tasks they were to do. */
  private setRole(root: FolderId, user: string, role: Role) {
    const share = this.d.shares.get(root)!;
    const others = share.viewers.filter((v) => v !== user);
    const viewers = role === "view" ? [...others, user].sort() : others;
    if (role === "view") this.unassign(root, user, false);
    if (viewers.length !== share.viewers.length) this.push({ kind: "share", before: share, after: { ...share, viewers } });
  }

  /** Takes `user` off the user's shared folder `root`, and off the tasks they were to do. Once nobody
   * is left, it is no longer shared, and nobody is assigned anything. */
  private removeMember(root: FolderId, user: string) {
    const share = this.d.shares.get(root)!;
    const last = share.members.length === 1;
    this.unassign(root, user, last);
    const [members, viewers] = [share.members, share.viewers].map((list) => list.filter((m) => m !== user));
    this.push({ kind: "share", before: share, after: last ? null : { ...share, members, viewers } });
  }

  /** A shortest chain of dependencies from `from` to `to`. */
  private chain(from: TaskId, to: TaskId): TaskId[] | undefined {
    const next = new Map<TaskId, TaskId[]>();
    for (const dep of this.d.deps.values()) next.set(dep.before, [...(next.get(dep.before) ?? []), dep.after]);
    const prev = new Map<TaskId, TaskId | null>([[from, null]]);
    const queue = [from];
    for (let i = 0; i < queue.length; i++) {
      if (queue[i] === to) {
        const path = [];
        for (let n: TaskId | null = to; n !== null; n = prev.get(n)!) path.unshift(n);
        return path;
      }
      for (const n of next.get(queue[i]) ?? []) {
        if (!prev.has(n)) {
          prev.set(n, queue[i]);
          queue.push(n);
        }
      }
    }
    return undefined;
  }

  /** How often task `task` was done, as each change since changed it, in order, up to this one so
   * far: `rest`, what came after in mutation `id`, then the mutations after it. */
  private completionsSince(id: MutationId, task: TaskId, rest: Effect[]) {
    return [rest, ...this.cx.effectsAfter(id), this.effects]
      .flat()
      .flatMap((e) => (e.kind === "task" && e.before && e.after?.id === task && !same(e.before.completions, e.after.completions) ? [[e.before.completions, e.after.completions] as [Task["completions"], Task["completions"]]] : []));
  }

  /** Restores what a mutation changed, newest change first, as the server does: removed entities
   * come back unchanged; changes whose target is already gone or back are skipped; bringing
   * something back into a folder or onto a task that is gone fails. */
  private undo(id: MutationId) {
    const effects = this.cx.effectsOf(id);
    if (!effects) throw new Rejected("not_found", tr("要撤销的改动不存在或已过期"));
    const now = this.cx.now;
    // A folder it made goes empty, in turn, freeing its name for one it deleted. Holding what was put
    // in it since, it waits for the end: what it made goes in turn before, what else stays, and the
    // folder with that.
    const ours = new Set(effects.flatMap((e) => (e.kind === "folder" && !e.before ? [e.after!.id] : [])));
    // Nothing in it but folders in `only`, and in them the same: no task, no AI job.
    const onlyFoldersOf = (id: FolderId, only: Set<FolderId>) => {
      const inside = this.subtree(id);
      const ids = new Set(inside.map((f) => f.id));
      return inside.every((f) => only.has(f.id)) && ![...this.d.tasks.values(), ...this.d.jobs.values()].some((x) => x.folder_id !== null && ids.has(x.folder_id));
    };
    const made: FolderId[] = [];
    // The tasks this brings back, or sets back to how often they were done: only their records come
    // back, one back from elsewhere having those it came back with. A deletion took the records out
    // before the task, so going backwards the task comes back first; a count is known up front, as a
    // time done again before a time kept a record each had its earlier record taken out after the
    // count went up.
    const counted = new Set(effects.flatMap((e) => (e.kind === "task" && e.before && e.after && !same(e.before.completions, e.after.completions) ? [e.before.id] : [])));
    const edited = new Set(effects.flatMap((e, i) => {
      const record = completionReplacement(effects[i - 1], e);
      return record ? [record.task_id] : [];
    }));
    let skip: number | undefined;
    for (const [i, e] of [...effects.entries()].reverse()) {
      if (i === skip) continue;
      if (e.kind === "folder") {
        if (!e.before) {
          const id = e.after!.id;
          if (this.d.folders.has(id)) {
            if (onlyFoldersOf(id, new Set([id]))) this.deleteFolder(id);
            else made.push(id);
          }
        } else if (!e.after) {
          const f = e.before;
          // Its ID taken again by one it made, which still holds what was put in it since.
          if (made.includes(f.id)) throw new Rejected("conflict", tr("文件夹“{{name}}”无法恢复：之后又往取代它的文件夹里放了东西，请先移走", { name: f.name }));
          if (this.d.folders.has(f.id)) continue;
          if (f.parent_id !== null && !this.d.folders.has(f.parent_id)) {
            throw new Rejected("not_found", tr("文件夹“{{name}}”原所在的文件夹已删除", { name: f.name }));
          }
          this.createFolder({ ...f, updated_at: now });
        } else {
          const cur = this.d.folders.get(e.before.id);
          if (cur) this.updateFolder(cur, restore(cur, e.before, e.after, ["parent_id", "name", "sort_key", "color", "icon"]));
        }
      } else if (e.kind === "task") {
        if (!e.before) {
          if (this.d.tasks.has(e.after!.id)) this.deleteTask(e.after!.id);
        } else if (!e.after) {
          const t = e.before;
          if (this.d.tasks.has(t.id)) continue;
          if (t.folder_id !== null && !this.d.folders.has(t.folder_id)) {
            throw new Rejected("not_found", tr("“{{title}}”原所在的文件夹已删除", { title: t.title }));
          }
          counted.add(t.id);
          this.createTask({ ...t, updated_at: now, updated_by: this.cx.me, updated_via: null });
        } else {
          const cur = this.d.tasks.get(e.before.id);
          const fields = ["folder_id", "title", "description", "done_at", "dropped", "start", "start_time", "start_reminders", "remind_at", "due_after", "unlocked_on", "completions", "sort_key"] as const;
          const { before, after } = e;
          // A date correction may reschedule a repeat even when its summary stays the same.
          const moved = edited.has(before.id) && (!same(before.due, after.due) || before.start !== after.start || before.done_at !== after.done_at);
          if (
            cur &&
            (moved || !same(before.completions, after.completions)) &&
            (!same(cur.completions, after.completions) || !stillLast(before.completions, after.completions, this.completionsSince(id, cur.id, effects.slice(i + 1))))
          ) {
            throw new Rejected("conflict", tr("“{{title}}”在这之后又完成或撤销过，请先撤销后来的那次", { title: cur.title }));
          }
          if (cur) {
            const restored = restore(cur, e.before, e.after, fields);
            if (before.done_at !== null && after.done_at !== null && before.dropped === after.dropped && cur.done_at !== after.done_at) {
              restored.done_at = cur.done_at;
            }
            restored.start_time = restored.start ? restored.start_time : undefined;
            // A due date `due_after` gave is given again.
            const set = (t: Task) => (t.due_after ? null : t.due);
            this.updateTask(cur, {
              ...restored,
              // A time without its date, which was cleared since, goes too, and reminders by the start
              // with nothing to go by; so does the day prerequisites were done, without a due date
              // counting from it, and giving up one open since.
              start_reminders: fitStart(restored),
              unlocked_on: restored.due_after ? restored.unlocked_on : undefined,
              dropped: restored.dropped && restored.done_at !== null,
              due: restoreDue(set(cur), set(e.before), set(e.after)),
              assignees: restorePeople(cur.assignees, e.before.assignees, e.after.assignees),
              tags: listed(restoreTags(cur.tags ?? [], e.before.tags ?? [], e.after.tags ?? [])),
            });
          }
        }
      } else if (e.kind === "attachment") {
        if (!e.before) {
          const cur = this.d.attachments.get(e.after!.id);
          if (cur) this.deleteAttachment(cur);
        } else if (!e.after) {
          const a = e.before;
          if (this.d.attachments.has(a.id)) continue;
          // Whether its file is still kept, only the server knows.
          if (a.task_id !== null ? !this.d.tasks.has(a.task_id) : !this.d.jobs.has(a.job_id!)) {
            throw new Rejected("not_found", tr("附件“{{name}}”所属的事项已删除", { name: a.name }));
          }
          this.createAttachment(a);
        } else {
          const cur = this.d.attachments.get(e.before.id);
          // What it belongs to is one thing, in two fields, as the server has it.
          const moved = e.before.task_id !== e.after.task_id || e.before.job_id !== e.after.job_id;
          const holder = moved ? { task_id: e.before.task_id, job_id: e.before.job_id } : {};
          if (cur) this.updateAttachment(cur, { ...restore(cur, e.before, e.after, ["name"]), ...holder });
        }
      } else if (e.kind === "ai_job") {
        if (!e.before) {
          if (this.d.jobs.has(e.after!.id)) this.deleteJob(this.job(e.after!.id));
        } else if (!e.after) {
          if (!this.d.jobs.has(e.before.id)) this.jobBack(e.before);
        } else if (e.after.state === "failed" && (e.before.to_tidy || e.after.to_tidy)) {
          // Left for tidying with the tasks organizing added, or that undone, failed either way (not a
          // retry): as it was, while as it was left, if brought back since; back if gone, deleted or
          // handed to tidying (docs/ai.md#添加).
          const cur = this.d.jobs.get(e.after.id);
          if (!cur) this.jobBack(e.before);
          else if (same({ ...cur, updated_at: e.after.updated_at }, e.after)) this.updateJob(cur, was(e.before, now));
        }
        // Starting, failing and retrying are the job's own course, not undone.
      } else if (e.kind === "share") {
        const { folder_id, owner } = (e.before ?? e.after)!;
        if (owner !== this.cx.me) throw new Rejected("forbidden", tr("只有共享人能添加、移除成员或改权限"));
        if (!this.d.folders.has(folder_id)) continue;
        // Those it added go, those it took off come back as they were, and those whose role it changed
        // have it back, as far as nothing has done so since.
        const unshared: Pick<Share, "members" | "viewers"> = { members: [], viewers: [] };
        const [b, a] = [e.before ?? unshared, e.after ?? unshared];
        const share = this.d.shares.get(folder_id);
        const [now, viewing] = [share?.members ?? [], share?.viewers ?? []];
        const role = (u: string): Role => (b.viewers.includes(u) ? "view" : "edit");
        for (const u of a.members.filter((u) => !b.members.includes(u) && now.includes(u))) this.removeMember(folder_id, u);
        for (const u of b.members.filter((u) => !a.members.includes(u) && !now.includes(u))) {
          this.addMember(folder_id, u);
          this.setRole(folder_id, u, role(u));
        }
        for (const u of b.members.filter((u) => a.members.includes(u) && now.includes(u))) {
          const became = a.viewers.includes(u);
          if (b.viewers.includes(u) !== became && viewing.includes(u) === became) this.setRole(folder_id, u, role(u));
        }
        // Names are not undone, nor are settings (docs/ui/settings.md#跟着账号的设置), but for what renaming
        // or deleting a tag changed in the tag styles and kept filters, each as long as it is as it left it.
        // Put back beside those set since, the styles may be too many; the filters are never taken away.
      } else if (e.kind === "prefs") {
        const cur = this.d.prefs;
        if (!cur || !e.before || !e.after) continue;
        const prefs = {
          ...cur,
          tag_styles: putBack(cur.tag_styles, e.before.tag_styles, e.after.tag_styles, (s) => s.name),
          filters: putBack(cur.filters, e.before.filters, e.after.filters, (f) => f.name),
        };
        checkStyles(prefs, "conflict");
        if (!same(cur, prefs)) this.push({ kind: "prefs", before: cur, after: prefs });
      } else if (e.kind === "person" || e.kind === "device") {
        continue;
      } else if (e.kind === "completion") {
        const cur = this.d.completions.get(completionKey((e.before ?? e.after)!));
        if (!e.before) {
          const added = e.after!;
          const replaced = completionReplacement(effects[i - 1], e);
          if (replaced) skip = i - 1;
          if (cur) {
            if (replaced && cur.done !== added.done) throw new Rejected("conflict", tr("该完成记录后来又修改过，请先撤销后来的改动"));
            this.deleteCompletion(cur);
            if (replaced) this.recordCompletion(replaced);
          }
        } else if (!cur && counted.has(e.before.task_id) && this.d.tasks.has(e.before.task_id)) this.recordCompletion(e.before);
      } else if (!e.before) {
        const dep = this.d.deps.get(depKey(e.after!.before, e.after!.after));
        if (dep) this.deleteDependency(dep);
      } else if (!e.after) {
        const dep = e.before;
        if (!this.d.tasks.has(dep.before) || !this.d.tasks.has(dep.after)) {
          throw new Rejected("not_found", tr("要恢复的依赖所关联的事项已删除"));
        }
        // Moved apart since, they can't be linked again.
        if (!this.d.deps.has(depKey(dep.before, dep.after)) && this.together(dep.before, dep.after)) this.createDependency(dep);
      }
    }
    for (const id of made) if (this.d.folders.has(id) && onlyFoldersOf(id, ours)) this.deleteFolder(id);
  }
}

/** `cur` with the people added between `before` and `after` taken off again and those taken off put
 * back, leaving those changed since. */
function restorePeople(cur: string[], before: string[], after: string[]): string[] {
  const kept = cur.filter((u) => !after.includes(u) || before.includes(u));
  return [...new Set([...kept, ...before.filter((u) => !after.includes(u))])].sort();
}

/** As in mutate/check.rs: `tags` with `add` after them and `remove` taken off, each once. */
function retag(tags: Tag[], add: Tag[], remove: Tag[]): Tag[] {
  return [...new Set([...tags, ...add])].filter((t) => !remove.includes(t));
}

/** `tags` with `to` in place of `tag`, or without it, each once. */
function renamed(tags: Tag[], tag: Tag, to: Tag | null): Tag[] {
  return [...new Set(tags.flatMap((t) => (t !== tag ? [t] : to !== null ? [to] : [])))];
}

/** As in mutate/undo.rs: `cur` with a change from `before` to `after` undone, as it was when none
 * changed since. */
function restoreTags(cur: Tag[], before: Tag[], after: Tag[]): Tag[] {
  if (same(cur, after)) return before;
  return [...new Set([...cur.filter((t) => !after.includes(t) || before.includes(t)), ...before.filter((t) => !after.includes(t))])];
}

/** `n` keys in order after everything in `keys`, for things new or moved to the end. */
export function lastKeys(keys: string[], n: number): string[] {
  return generateNKeysBetween(keys.reduce<string | null>((max, k) => (max === null || cmp(k, max) > 0 ? k : max), null), null, n);
}

/** A key after everything in `keys`, for something new at the end. */
export const lastKey = (keys: string[]): string => lastKeys(keys, 1)[0];

const SMALLEST_INTEGER = "A" + "0".repeat(26);

/** A key before `key`, as SortKey::before has it: the library would give the smallest integer, which is
 * no key. */
function keyBefore(key: string): string {
  const less = generateKeyBetween(null, key);
  return less === SMALLEST_INTEGER ? `${less}V` : less;
}

/** `n` keys in order before everything in `keys`, for tasks new at the top. */
function firstKeys(keys: string[], n: number): string[] {
  const first = keys.reduce<string | null>((min, k) => (min === null || cmp(k, min) < 0 ? k : min), null);
  if (first === null) return generateNKeysBetween(null, null, n);
  const made: string[] = [];
  let key = first;
  while (made.length < n) made.unshift((key = keyBefore(key)));
  return made;
}

/** `n` keys in order for tasks new among `keys`: before them or after, as `prefs` have new tasks. */
export const newKeys = (keys: string[], n: number, prefs: Prefs | undefined): string[] =>
  prefs?.new_tasks === "bottom" ? lastKeys(keys, n) : firstKeys(keys, n);

/** `n` keys in order for tasks new in `folder`, before the others there or after them. */
export const newTaskKeys = (board: Board, folder: FolderId | null, n: number): string[] =>
  newKeys(board.contents(folder).map((t) => t.sort_key), n, board.snapshot.prefs);

/** Whether a change that took how often a task was done from `before` to `after` is still the last
 * that counts, as `later`, how changes since took it, have it: each since took back the one before it
 * that still counted, or counted itself (docs/design/history.md). As `still_last` in
 * crates/server/src/mutate/undo.rs; both are checked against fixtures/undo-done.json. */
export function stillLast<T>(before: T, after: T, later: [T, T][]): boolean {
  const changes: [T, T][] = [[before, after], ...later];
  const counting: number[] = [];
  changes.forEach(([b, a], i) => {
    const top = counting.at(-1);
    if (top !== undefined && same(changes[top], [a, b])) counting.pop();
    else counting.push(i);
  });
  return counting.length === 1 && counting[0] === 0;
}

/** `cur` with the fields that changed from `before` to `after` set back to `before`, so that undoing
 * a change leaves later changes to other fields alone. */
function restore<T extends object>(cur: T, before: T, after: T, fields: readonly (keyof T)[]): T {
  const restored = { ...cur };
  for (const f of fields) if (!same(before[f], after[f])) restored[f] = before[f];
  return restored;
}

/** `cur`'s due date with what changed from `before` to `after` set back, part by part: the date, the
 * time with the reminders, and the repeat, the day this time was moved from going with the date under
 * the same repeat. Undoing moving a repeating task on so keeps reminders or a
 * repeat changed since, or cleared since with the due date; without a date to go on, the other parts
 * have nothing to come back to. */
function restoreDue(cur: Due | null, before: Due | null, after: Due | null): Due | null {
  if (!before || !after) return same(before, after) ? cur : before;
  const date = before.date !== after.date ? before.date : cur?.date;
  if (!date) return null;
  const at = before.time !== after.time || !same(before.reminders, after.reminders) ? before : cur;
  const rule = (d: Due | null): Repeat | undefined => {
    if (!d?.repeat) return undefined;
    const { moved_from: _, ...r } = d.repeat;
    return r;
  };
  const moved = (d: Due | null) => [d?.date, d?.repeat?.moved_from];
  const dated = before.date !== after.date;
  // The day it was moved from comes back with its date, or alone unless changed since.
  const back = dated || (!same(moved(before), moved(after)) && same(moved(cur), moved(after)));
  const repeat =
    !same(rule(before), rule(after)) || (back && same(rule(cur), rule(before))) ? before.repeat : dated ? rule(cur) : cur?.repeat;
  return {
    date,
    ...(at?.time && { time: at.time }),
    ...(at?.reminders && { reminders: at.reminders }),
    ...(repeat && { repeat }),
  };
}

/** A due date it can repeat from: not after the last day it repeats on, and in the lunar calendar's
 * table for a repeat by it. */
function checkRepeat(title: string, due: Due | null) {
  if (due?.repeat?.until && due.repeat.until < due.date) throw new Rejected("invalid", tr("“{{title}}”的重复到不能早于截止日期", { title }));
  if (due?.repeat?.lunar && !lunarDate(due.date)) throw new Rejected("invalid", tr("“{{title}}”的按农历重复的截止日期应在 1900-01-31 到 2101-01-28 之间", { title }));
}

function checkStyles(prefs: Prefs, code: "invalid" | "conflict") {
  if ((prefs.tag_styles?.length ?? 0) > MAX_TAG_STYLES) throw new Rejected(code, tr("设置里的标签最多 {{MAX_TAG_STYLES}} 个", { MAX_TAG_STYLES }));
}

function checkDoneAt(at: number, now: number) {
  if (at < 0) throw new Rejected("invalid", tr("完成时间不能早于 1970-01-01"), "done_at");
  if (at > now) throw new Rejected("invalid", tr("完成时间不能晚于现在"), "done_at");
}

const bothDue = () => new Rejected("invalid", tr("due 和 due_after 只能给一个：截止日期，或者前置完成后几天内"));

/** `t` with the due date its `due_after` gives it, when it has that: none while its prerequisites are
 * not all done, then counting from the day they were, or its start if later (docs/design/dates.md#前置完成后的截止). */
export function dueAfter(t: Task): Task {
  if (!t.due_after) return t;
  const on = t.unlocked_on;
  if (!on) return { ...t, due: null };
  const { days, ...timing } = t.due_after;
  return { ...t, due: { date: plus(t.start && t.start > on ? t.start : on, days), ...timing } };
}

/** Reminders by a start at `time` as given, as the server keeps them. */
function byStart(time: string | undefined, given: Remind[]): Remind[] | undefined {
  if (time === undefined && given.some((r) => "before" in r)) throw new Rejected("invalid", tr("提前多久的提醒需要具体的开始时间"));
  return listed(startInOrder(given));
}

/** `t`'s reminders by the start that still have something to go by: none without a start, those so long
 * before only with its time (docs/design/dates.md#提醒). */
const fitStart = (t: Task) => listed((t.start_reminders ?? []).filter((r) => t.start && (t.start_time || "days" in r)));

/** A list as the server has it: none when empty. */
const listed = <T>(l: T[]) => (l.length ? l : undefined);

/** What the server rejects too, so that a change it would refuse isn't applied here meanwhile. */
function checkTask(t: Task) {
  if (t.done_at !== null && t.due?.repeat) throw new Rejected("invalid", (t.dropped ? tr("“{{title}}”已放弃，不能设置重复，请先重新打开", { title: t.title }) : tr("“{{title}}”已完成，不能设置重复，请先重新打开", { title: t.title })));
  checkRepeat(t.title, t.due);
  const reminders = ((t.due_after ?? t.due)?.reminders?.length ?? 0) + (t.start_reminders?.length ?? 0) + (t.remind_at?.length ?? 0);
  if (reminders > MAX_REMINDERS) throw new Rejected("invalid", tr("“{{title}}”的提醒最多 {{MAX_REMINDERS}} 个", { title: t.title, MAX_REMINDERS }));
  if ((t.tags?.length ?? 0) > MAX_TAGS) throw new Rejected("invalid", tr("“{{title}}”的标签最多 {{MAX_TAGS}} 个", { title: t.title, MAX_TAGS }), "tags");
  if (!t.start) {
    if (t.start_time) throw new Rejected("invalid", tr("设置开始时刻须先有开始日期"));
    if (t.start_reminders) throw new Rejected("invalid", tr("按开始时间算的提醒需要开始时间"));
    return;
  }
  // Due the day they are done, it may come to be due the day it starts (docs/design/dates.md#前置完成后的截止).
  if (t.due_after?.days === 0 && t.due_after.time && t.start_time && t.start_time > t.due_after.time) {
    throw new Rejected("invalid", tr("“{{title}}”的开始时间不能晚于截止时间", { title: t.title }));
  }
  if (t.due && t.start > t.due.date) throw new Rejected("invalid", tr("“{{title}}”的开始日期不能晚于截止日期", { title: t.title }));
  if (t.due?.time && t.start_time && t.start === t.due.date && t.start_time > t.due.time) {
    throw new Rejected("invalid", tr("“{{title}}”的开始时间不能晚于截止时间", { title: t.title }));
  }
}

/** Equal as data: entities and their fields are plain JSON. */
/** Job `j` as it was before what is undone: what was being organized, failed, as what came of it was
 * thrown away or is undone now; its suggestions to look at, not to be taken again. */
function was(j: AiJob, now: number): AiJob {
  const { apply: _, ...rest } = j.state === "running" ? { ...j, state: "failed" as const, error: "已撤销" } : j;
  return { ...rest, updated_at: now };
}

/** As `put_back` in crates/core/src/model/prefs.rs: `now`, with what a change made of `before` into `after`
 * put back entry by entry, told apart by `key`: each it changed that is still as it left it. One it took
 * away comes back where it was: after the one before it then that is still there, else first. None stand
 * for an empty list. */
function putBack<T>(now: T[] | undefined, before: T[] | undefined, after: T[] | undefined, key: (x: T) => string): T[] | undefined {
  const find = (list: T[] | undefined, k: string) => list?.find((x) => key(x) === k);
  let back = now ?? [];
  for (const k of new Set([...(before ?? []), ...(after ?? [])].map(key))) {
    const [b, a] = [find(before, k), find(after, k)];
    if (same(b, a) || !same(find(now, k), a)) continue;
    if (b === undefined) back = back.filter((x) => key(x) !== k);
    else if (find(back, k)) back = back.map((x) => (key(x) === k ? b : x));
    else {
      const earlier = before!.slice(0, before!.findIndex((x) => key(x) === k)).reverse();
      const at = earlier.map((x) => back.findIndex((y) => key(y) === key(x))).find((i) => i >= 0) ?? -1;
      back = [...back.slice(0, at + 1), b, ...back.slice(at + 1)];
    }
  }
  return same(back, now ?? []) ? now : back;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

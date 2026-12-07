import { expect, test } from "vitest";
import type { Effect } from "../api/types/Effect";
import type { Op } from "../api/types/Op";
import type { Repeat } from "../api/types/Repeat";
import cases from "../../../../fixtures/undo-done.json";
import { type Data, Rejected, apply, fromSnapshot, replay, revert, stillLast } from "./apply";

test.each(cases)("a time done is still the last as the fixtures say: $name", ({ done, later, last }) => {
  expect(stillLast(done[0], done[1], later as [number, number][])).toBe(last);
});

/** The user whose data it is. */
const ME = "019a4b2c-0000-7000-8000-0000000000ee";

const id = (n: number) => `019a4b2c-0000-7000-8000-${String(n).padStart(12, "0")}`;
const log = new Map<string, Effect[]>();
const cx = {
  me: ME,
  now: 1000,
  local: { today: "2026-11-20" },
  effectsOf: (m: string) => log.get(m),
  effectsAfter: (m: string) => [...log.entries()].slice([...log.keys()].indexOf(m) + 1).map(([, e]) => e),
};

function empty(): Data {
  return fromSnapshot({ folders: [], tasks: [], dependencies: [], completions: [], attachments: [], ai_jobs: [], shares: [], people: [], prefs: {} });
}

/** Applies a mutation and remembers its effects under `mutation`, for undo. */
function run(d: Data, mutation: number, ops: Op[]): Effect[] {
  const effects = apply(d, ops, cx);
  log.set(id(mutation), effects);
  return effects;
}

const titles = (d: Data) => [...d.tasks.values()].map((t) => t.title);

test("new things go last, and names stay unique among siblings", () => {
  const d = empty();
  run(d, 100, [
    { op: "folder.create", id: id(1), name: "工作" },
    { op: "task.create", id: id(2), title: "一", folder_id: id(1) },
    { op: "task.create", id: id(3), title: "二", folder_id: id(1) },
  ]);
  const [a, b] = [d.tasks.get(id(2))!, d.tasks.get(id(3))!];
  expect(a.sort_key < b.sort_key).toBe(true);
  expect(a.number).toBe(0);
  expect(() => apply(d, [{ op: "folder.create", id: id(4), name: "工作" }], cx)).toThrow("同一层级已有名为“工作”的文件夹");
});

test("a failed mutation leaves nothing behind", () => {
  const d = empty();
  run(d, 101, [
    { op: "task.create", id: id(1), title: "设计" },
    { op: "task.create", id: id(2), title: "开发" },
    { op: "dep.add", before: id(1), after: id(2) },
  ]);
  const ops: Op[] = [
    { op: "task.create", id: id(3), title: "测试" },
    { op: "dep.add", before: id(2), after: id(1) },
  ];
  expect(() => apply(d, ops, cx)).toThrow(new Rejected("cycle", "添加该依赖将形成循环：“开发” → “设计” → “开发”"));
  expect(titles(d)).toEqual(["设计", "开发"]);
  expect(d.deps.size).toBe(1);
});

test("deleting a folder takes everything inside, and undo brings it back", () => {
  const d = empty();
  run(d, 102, [
    { op: "folder.create", id: id(1), name: "论文" },
    { op: "folder.create", id: id(2), name: "答辩", parent_id: id(1) },
    { op: "task.create", id: id(3), title: "PPT", folder_id: id(2) },
    { op: "task.create", id: id(4), title: "外面" },
    { op: "dep.add", before: id(4), after: id(3) },
  ]);
  const effects = run(d, 103, [{ op: "folder.delete", id: id(1) }]);
  expect(effects.map((e) => e.kind)).toEqual(["dependency", "task", "folder", "folder"]);
  expect(effects.slice(2).map((e) => e.before && "name" in e.before && e.before.name)).toEqual(["答辩", "论文"]);
  expect([d.folders.size, titles(d), d.deps.size]).toEqual([0, ["外面"], 0]);

  run(d, 104, [{ op: "undo", mutation: id(103) }]);
  expect([d.folders.size, titles(d).sort(), d.deps.size]).toEqual([2, ["PPT", "外面"], 1]);
});

test("undoing a new folder leaves what was put in it since, and the folders it is in", () => {
  const d = empty();
  run(d, 401, [
    { op: "folder.create", id: id(1), name: "模板 副本" },
    { op: "folder.create", id: id(2), name: "出发前", parent_id: id(1) },
    { op: "folder.create", id: id(3), name: "回来后", parent_id: id(1) },
    { op: "task.create", id: id(4), title: "订机票", folder_id: id(2) },
  ]);
  run(d, 402, [{ op: "task.create", id: id(5), title: "后来加的", folder_id: id(2) }]);
  run(d, 403, [{ op: "undo", mutation: id(401) }]);
  expect([[...d.folders.values()].map((f) => f.name).sort(), titles(d)]).toEqual([["出发前", "模板 副本"], ["后来加的"]]);

  // Moved into another it made meanwhile, empty, they all go.
  run(d, 404, [{ op: "task.delete", id: id(5) }]);
  run(d, 405, [
    { op: "folder.create", id: id(6), name: "模板 副本 2" },
    { op: "folder.create", id: id(7), name: "甲", parent_id: id(6) },
    { op: "folder.create", id: id(8), name: "乙", parent_id: id(6) },
  ]);
  run(d, 406, [{ op: "folder.update", id: id(7), parent_id: id(8) }]);
  run(d, 407, [{ op: "undo", mutation: id(405) }]);
  expect([...d.folders.values()].map((f) => f.name).sort()).toEqual(["出发前", "模板 副本"]);

  // Made in place of one deleted, it goes before that one is back, freeing the name.
  run(d, 408, [{ op: "folder.create", id: id(9), name: "工作" }]);
  run(d, 409, [
    { op: "folder.delete", id: id(9) },
    { op: "folder.create", id: id(10), name: "工作" },
  ]);
  run(d, 410, [{ op: "undo", mutation: id(409) }]);
  expect([d.folders.has(id(9)), d.folders.has(id(10))]).toEqual([true, false]);

  // Holding a task it made, moved in since, it waits for the task to go in turn, after what was done
  // to the task is undone.
  run(d, 411, [
    { op: "task.create", id: id(11), title: "旧的" },
    { op: "attachment.add", id: id(12), name: "发票.png", type: "image/png", size: 100, task_id: id(11) },
  ]);
  run(d, 412, [
    { op: "task.create", id: id(13), title: "新的" },
    { op: "attachment.update", id: id(12), task_id: id(13) },
    { op: "dep.add", before: id(11), after: id(13) },
    { op: "dep.remove", before: id(11), after: id(13) },
    { op: "folder.create", id: id(14), name: "归档" },
  ]);
  run(d, 413, [{ op: "task.update", id: id(13), folder_id: id(14) }]);
  run(d, 414, [{ op: "undo", mutation: id(412) }]);
  expect([d.attachments.get(id(12))?.task_id, d.tasks.has(id(13)), d.folders.has(id(14)), d.deps.size]).toEqual([id(11), false, false, 0]);

  // One it deleted, its ID taken again by one it made that holds what was put in it since, can't come
  // back: nothing is undone.
  run(d, 415, [{ op: "folder.create", id: id(15), name: "原文件夹" }]);
  run(d, 416, [
    { op: "task.create", id: id(16), title: "临时事项" },
    { op: "folder.delete", id: id(15) },
    { op: "folder.create", id: id(15), name: "替换文件夹" },
  ]);
  run(d, 417, [{ op: "task.update", id: id(16), folder_id: id(15) }]);
  expect(() => apply(d, [{ op: "undo", mutation: id(416) }], cx)).toThrow(new Rejected("conflict", "文件夹“原文件夹”无法恢复：之后又往取代它的文件夹里放了东西，请先移走"));
  expect([d.folders.get(id(15))?.name, d.tasks.get(id(16))?.folder_id]).toEqual(["替换文件夹", id(15)]);
});

test("attachments go with their task, folder or AI job, and come back with undo", () => {
  const d = empty();
  const add = (attachment: number, holder: { task_id: string } | { job_id: string }): Op => ({
    op: "attachment.add",
    id: id(attachment),
    name: `图片 ${attachment}.png`,
    type: "image/png",
    size: 100,
    ...holder,
  });
  run(d, 120, [
    { op: "folder.create", id: id(1), name: "报销" },
    { op: "task.create", id: id(2), title: "交发票", folder_id: id(1) },
    add(3, { task_id: id(2) }),
    { op: "ai_job.create", id: id(4), text: "整理这些票", local_time: "2026-11-17 09:00 星期二" },
    add(5, { job_id: id(4) }),
  ]);
  expect(() => apply(d, [add(6, { task_id: id(99) })], cx)).toThrow("事项不存在");
  expect(() => apply(d, [{ op: "attachment.add", id: id(6), name: "a", type: "image/png", size: 1 }], cx)).toThrow(Rejected);

  run(d, 121, [{ op: "attachment.update", id: id(3), name: "发票.png" }]);
  const effects = run(d, 122, [{ op: "folder.delete", id: id(1) }]);
  expect(effects.map((e) => e.kind)).toEqual(["attachment", "task", "folder"]);
  run(d, 123, [{ op: "ai_job.delete", id: id(4) }]);
  expect(d.attachments.size).toBe(0);

  run(d, 124, [{ op: "undo", mutation: id(122) }]);
  run(d, 125, [{ op: "undo", mutation: id(123) }]);
  expect([...d.attachments.values()].map((a) => [a.name, a.task_id, a.job_id])).toEqual([
    ["发票.png", id(2), null],
    ["图片 5.png", null, id(4)],
  ]);
  // Moved from the job to a task, as adding it as it was written does, and back.
  run(d, 126, [{ op: "attachment.update", id: id(5), task_id: id(2) }]);
  expect(d.attachments.get(id(5))!.job_id).toBe(null);
  run(d, 127, [{ op: "undo", mutation: id(126) }]);
  expect([d.attachments.get(id(5))!.task_id, d.attachments.get(id(5))!.job_id]).toEqual([null, id(4)]);
  run(d, 128, [{ op: "undo", mutation: id(121) }]);
  expect(d.attachments.get(id(3))!.name).toBe("图片 3.png");
  // Moved twice and undone first to last, it belongs to one thing at every step.
  run(d, 129, [{ op: "attachment.update", id: id(5), task_id: id(2) }]);
  run(d, 130, [{ op: "task.create", id: id(6), title: "寄发票" }]);
  run(d, 131, [{ op: "attachment.update", id: id(5), task_id: id(6) }]);
  run(d, 132, [{ op: "undo", mutation: id(129) }]);
  run(d, 133, [{ op: "undo", mutation: id(131) }]);
  expect([d.attachments.get(id(5))!.task_id, d.attachments.get(id(5))!.job_id]).toEqual([id(2), null]);
});

test("undo puts back only the fields the change touched", () => {
  const d = empty();
  run(d, 105, [{ op: "task.create", id: id(1), title: "初稿" }]);
  run(d, 106, [{ op: "task.update", id: id(1), done: true }]);
  run(d, 107, [{ op: "task.update", id: id(1), title: "终稿" }]);
  run(d, 108, [{ op: "undo", mutation: id(106) }]);
  const t = d.tasks.get(id(1))!;
  expect([t.title, t.done_at]).toEqual(["终稿", null]);
  expect(() => apply(d, [{ op: "undo", mutation: id(999) }], cx)).toThrow("要撤销的改动不存在或已过期");
});

test("folders cannot move into themselves", () => {
  const d = empty();
  run(d, 109, [
    { op: "folder.create", id: id(1), name: "上" },
    { op: "folder.create", id: id(2), name: "下", parent_id: id(1) },
  ]);
  expect(() => apply(d, [{ op: "folder.update", id: id(1), parent_id: id(2) }], cx)).toThrow("文件夹不能移入自身或其子文件夹");
});

test("a due date after the prerequisites goes when one is reopened or linked, and an undo takes back what it gave", () => {
  const d = empty();
  const due = (n: number) => d.tasks.get(id(n))?.due ?? null;
  run(d, 500, [
    { op: "task.create", id: id(1), title: "拿到发票" },
    { op: "task.create", id: id(2), title: "报销", due_after: { days: 30, time: "18:00", reminders: [{ before: 60 }] } },
    { op: "dep.add", before: id(1), after: id(2) },
  ]);
  expect(due(2)).toBeNull();
  run(d, 501, [{ op: "task.update", id: id(1), done: true }]);
  expect(due(2)).toEqual({ date: "2026-12-20", time: "18:00", reminders: [{ before: 60 }] });
  run(d, 502, [{ op: "task.update", id: id(1), done: false }]);
  expect(due(2)).toBeNull();
  run(d, 503, [{ op: "undo", mutation: id(502) }]);
  expect(due(2)?.date).toBe("2026-12-20");
  // A prerequisite not done linked to it makes it wait again; one done leaves it.
  run(d, 504, [
    { op: "task.create", id: id(3), title: "填报销单", done: true },
    { op: "dep.add", before: id(3), after: id(2) },
  ]);
  expect(due(2)?.date).toBe("2026-12-20");
  run(d, 505, [
    { op: "task.create", id: id(4), title: "领导签字" },
    { op: "dep.add", before: id(4), after: id(2) },
  ]);
  expect(due(2)).toBeNull();
  // Given a date by hand, it is no longer after the prerequisites; undone, it is again.
  run(d, 506, [{ op: "task.update", id: id(2), due: { date: "2026-12-01" } }]);
  expect(d.tasks.get(id(2))).toMatchObject({ due: { date: "2026-12-01" }, due_after: undefined, unlocked_on: undefined });
  run(d, 507, [{ op: "undo", mutation: id(506) }]);
  expect(d.tasks.get(id(2))).toMatchObject({ due: null, due_after: { days: 30 } });
});

test("a repeating prerequisite done before takes back no date it gave, by an undo either; another one does", () => {
  const d = empty();
  const due = () => d.tasks.get(id(62))!.due;
  // Changes made on `today`, remembered for undo.
  const on = (today: string, n: number, ops: Op[]) => log.set(id(n), apply(d, ops, { ...cx, local: { today } }));
  const daily = { date: "2026-11-20", repeat: { every: 1, unit: "day" as const, from: "due" as const } };
  on("2026-11-20", 510, [
    { op: "task.create", id: id(61), title: "浇花", due: daily },
    { op: "task.create", id: id(62), title: "记下长势", due_after: { days: 1 } },
    { op: "dep.add", before: id(61), after: id(62) },
    { op: "task.update", id: id(61), done: true, today: "2026-11-20" },
  ]);
  expect(due()?.date).toBe("2026-11-21");
  // Deleted and brought back once watering has come round again, it is as it was.
  on("2026-11-23", 511, [{ op: "task.delete", id: id(62) }]);
  on("2026-11-23", 512, [{ op: "undo", mutation: id(511) }]);
  expect(due()?.date).toBe("2026-11-21");
  // Watered again and that undone, it is that day's time again.
  on("2026-11-21", 513, [{ op: "task.update", id: id(61), done: true, today: "2026-11-21" }]);
  on("2026-11-21", 514, [{ op: "undo", mutation: id(513) }]);
  expect(due()?.date).toBe("2026-11-21");
  // A prerequisite reopened while unlinked, linked again by an undo, takes it back.
  on("2026-11-21", 515, [
    { op: "task.create", id: id(63), title: "买花盆", done: true },
    { op: "dep.add", before: id(63), after: id(62) },
  ]);
  on("2026-11-21", 516, [{ op: "dep.remove", before: id(63), after: id(62) }]);
  on("2026-11-21", 517, [{ op: "task.update", id: id(63), done: false }]);
  on("2026-11-22", 518, [{ op: "undo", mutation: id(516) }]);
  expect(due()).toBeNull();
});

test("a repeating task moves on rather than being done, and is never done while it repeats", () => {
  const d = empty();
  const weekly = { every: 1, unit: "week", from: "due" } as const;
  run(d, 120, [{ op: "task.create", id: id(1), title: "开例会", due: { date: "2026-11-09", time: "10:00", repeat: weekly } }]);
  expect(() => apply(d, [{ op: "task.update", id: id(1), done: true }], cx)).toThrow("完成重复的事项需要给出今天的日期");
  run(d, 121, [{ op: "task.update", id: id(1), done: true, today: "2026-11-11" }]);
  expect(d.tasks.get(id(1))).toMatchObject({ done_at: null, due: { date: "2026-11-16", time: "10:00", repeat: weekly }, completions: { count: 1, last: "2026-11-11" } });
  // Undone after the reminder changed, it moves back and the reminder stays as changed; it was never done.
  run(d, 122, [{ op: "task.update", id: id(1), due: { date: "2026-11-16", time: "10:00", reminders: [{ before: 30 }], repeat: weekly } }]);
  run(d, 123, [{ op: "undo", mutation: id(121) }]);
  expect(d.tasks.get(id(1))!.due).toEqual({ date: "2026-11-09", time: "10:00", reminders: [{ before: 30 }], repeat: weekly });
  expect(d.tasks.get(id(1))!.completions).toBeUndefined();
  // Undone after the due date was cleared, only the date comes back: the rest stays cleared.
  run(d, 124, [{ op: "task.update", id: id(1), done: true, today: "2026-11-11" }]);
  run(d, 125, [{ op: "task.update", id: id(1), due: null }]);
  run(d, 126, [{ op: "undo", mutation: id(124) }]);
  expect(d.tasks.get(id(1))!.due).toEqual({ date: "2026-11-09" });
  // Repeating no more as it is done, it is done, which isn't one more time.
  run(d, 127, [{ op: "task.update", id: id(1), due: { date: "2026-11-09", repeat: weekly } }]);
  run(d, 128, [{ op: "task.update", id: id(1), done: true, today: "2026-11-11" }]);
  run(d, 129, [{ op: "task.update", id: id(1), due: { date: "2026-11-16" }, done: true }]);
  expect(d.tasks.get(id(1))).toMatchObject({ due: { date: "2026-11-16" }, completions: { count: 1, last: "2026-11-11" } });
  expect(d.tasks.get(id(1))!.done_at).not.toBeNull();
  const doneRepeating: Op = { op: "task.create", id: id(2), title: "交房租", done: true, due: { date: "2026-11-30", repeat: weekly } };
  expect(() => apply(d, [doneRepeating], cx)).toThrow("“交房租”已完成，不能设置重复，请先重新打开");
});

test("undoing a time moved only this time and done brings back the day it was moved from, but not over a repeat changed since", () => {
  const d = empty();
  const monthly = { every: 1, unit: "month", from: "due" } as const;
  const moved = { date: "2026-12-18", repeat: { ...monthly, moved_from: "2026-12-15" } };
  run(d, 130, [{ op: "task.create", id: id(1), title: "交房租", due: moved }]);
  run(d, 131, [{ op: "task.update", id: id(1), done: true, today: "2026-12-18" }]);
  expect(d.tasks.get(id(1))!.due).toEqual({ date: "2027-01-15", repeat: monthly });
  run(d, 132, [{ op: "undo", mutation: id(131) }]);
  expect(d.tasks.get(id(1))!.due).toEqual(moved);
  const weekly = { every: 1, unit: "week", from: "due" } as const;
  run(d, 133, [{ op: "task.update", id: id(1), done: true, today: "2026-12-18" }]);
  run(d, 134, [{ op: "task.update", id: id(1), due: { date: "2027-01-15", repeat: weekly } }]);
  run(d, 135, [{ op: "undo", mutation: id(133) }]);
  expect(d.tasks.get(id(1))!.due).toEqual({ date: "2026-12-18", repeat: weekly });
  // Only the day it was moved from taken away, undoing brings it back.
  run(d, 136, [{ op: "task.update", id: id(1), due: moved }]);
  run(d, 137, [{ op: "task.update", id: id(1), due: { date: "2026-12-18", repeat: monthly } }]);
  run(d, 138, [{ op: "undo", mutation: id(137) }]);
  expect(d.tasks.get(id(1))!.due).toEqual(moved);
});

test("done from a list behind, a repeating task's time done already is not done again", () => {
  const d = empty();
  run(d, 130, [{ op: "task.create", id: id(1), title: "浇花", due: { date: "2026-11-20", repeat: { every: 1, unit: "day", from: "due" } } }]);
  const done: Op = { op: "task.update", id: id(1), done: true, today: "2026-11-20", occurrence: { due: "2026-11-20", completions: 0 } };
  run(d, 131, [done]);
  run(d, 132, [done]);
  expect(d.tasks.get(id(1))).toMatchObject({ due: { date: "2026-11-21" }, completions: { count: 1 } });
  run(d, 133, [{ ...done, occurrence: { due: "2026-11-21", completions: 1 } }]);
  expect(d.tasks.get(id(1))).toMatchObject({ due: { date: "2026-11-22" }, completions: { count: 2 } });

  // From the day it is done, done a day early: the next time is due on the same day.
  run(d, 134, [{ op: "task.create", id: id(2), title: "吃药", due: { date: "2026-11-21", repeat: { every: 1, unit: "day", from: "done" } } }]);
  const early: Op = { op: "task.update", id: id(2), done: true, today: "2026-11-20", occurrence: { due: "2026-11-21", completions: 0 } };
  run(d, 135, [early]);
  run(d, 136, [early]);
  expect(d.tasks.get(id(2))).toMatchObject({ due: { date: "2026-11-21" }, completions: { count: 1 } });
  run(d, 137, [{ ...early, occurrence: { due: "2026-11-21", completions: 1 } }]);
  expect(d.tasks.get(id(2))).toMatchObject({ completions: { count: 2 } });
});

test("each time a repeating task is done is recorded, the same time again too, until undone or deleted", () => {
  const d = empty();
  const daily = { every: 1, unit: "day", from: "due" } as const;
  const records = () => [...d.completions.values()].map((c) => [c.due, c.done, c.again]);
  run(d, 160, [{ op: "task.create", id: id(1), title: "浇花", due: { date: "2026-11-10", repeat: daily } }]);
  run(d, 161, [{ op: "task.update", id: id(1), done: true, today: "2026-11-12" }]);
  run(d, 162, [{ op: "task.update", id: id(1), due: { date: "2026-11-10", repeat: daily } }]);
  run(d, 163, [{ op: "task.update", id: id(1), done: true, today: "2026-11-14" }]);
  expect(records()).toEqual([
    ["2026-11-10", "2026-11-12", 0],
    ["2026-11-10", "2026-11-14", 1],
  ]);
  run(d, 164, [{ op: "undo", mutation: id(163) }]);
  expect(records()).toEqual([["2026-11-10", "2026-11-12", 0]]);
  // Ending the repeat is no time done; deleted, the record goes with the task, and comes back with it.
  run(d, 165, [{ op: "task.update", id: id(1), due: { date: "2026-11-10" }, done: true }]);
  run(d, 166, [{ op: "task.delete", id: id(1) }]);
  expect(records()).toEqual([]);
  run(d, 167, [{ op: "undo", mutation: id(166) }]);
  expect(records()).toEqual([["2026-11-10", "2026-11-12", 0]]);
  // Counted from the day it is done, done early twice in a day, it is due the same day each time.
  const fromDone = { every: 1, unit: "day", from: "done" } as const;
  run(d, 168, [{ op: "task.create", id: id(2), title: "喝水", due: { date: "2026-11-13", repeat: fromDone } }]);
  run(d, 169, [{ op: "task.update", id: id(2), done: true, today: "2026-11-12" }]);
  run(d, 170, [{ op: "task.update", id: id(2), done: true, today: "2026-11-12" }]);
  expect(records().slice(1)).toEqual([
    ["2026-11-13", "2026-11-12", 0],
    ["2026-11-13", "2026-11-12", 1],
  ]);
  run(d, 171, [{ op: "undo", mutation: id(170) }]);
  expect(records().slice(1)).toEqual([["2026-11-13", "2026-11-12", 0]]);
});

test("records come back with their task, not onto one back from elsewhere", () => {
  const d = empty();
  const fromDone = { every: 1, unit: "day", from: "done" } as const;
  const records = () => [...d.completions.values()].map((c) => [c.due, c.again]);
  run(d, 430, [{ op: "task.create", id: id(1), title: "喝水", due: { date: "2026-11-13", repeat: fromDone } }]);
  run(d, 431, [{ op: "task.delete", id: id(1) }]);
  run(d, 432, [{ op: "undo", mutation: id(431) }]);
  run(d, 433, [{ op: "task.update", id: id(1), done: true, today: "2026-11-12" }]);
  run(d, 434, [{ op: "task.delete", id: id(1) }]);
  // Back as it was before it was done, from the first deletion: undoing the second leaves it so.
  run(d, 435, [{ op: "undo", mutation: id(431) }]);
  run(d, 436, [{ op: "undo", mutation: id(434) }]);
  expect([records(), d.tasks.get(id(1))!.completions]).toEqual([[], undefined]);
  run(d, 437, [{ op: "task.update", id: id(1), done: true, today: "2026-11-12" }]);
  run(d, 438, [{ op: "task.update", id: id(1), done: true, today: "2026-11-12" }]);
  expect(records()).toEqual([
    ["2026-11-13", 0],
    ["2026-11-13", 1],
  ]);
});

test("undoing a batch that deleted a task and brought it back as it was earlier brings its records back", () => {
  const d = empty();
  const fromDone = { every: 1, unit: "day", from: "done" } as const;
  const records = () => [...d.completions.values()].map((c) => [c.due, c.again]);
  run(d, 450, [{ op: "task.create", id: id(1), title: "喝水", due: { date: "2026-11-13", repeat: fromDone } }]);
  run(d, 451, [{ op: "task.delete", id: id(1) }]);
  run(d, 452, [{ op: "undo", mutation: id(451) }]);
  run(d, 453, [{ op: "task.update", id: id(1), done: true, today: "2026-11-12" }]);
  run(d, 454, [
    { op: "task.delete", id: id(1) },
    { op: "undo", mutation: id(451) },
  ]);
  expect([records(), d.tasks.get(id(1))!.completions]).toEqual([[], undefined]);
  run(d, 455, [{ op: "undo", mutation: id(454) }]);
  expect([records(), d.tasks.get(id(1))!.completions?.count]).toEqual([[["2026-11-13", 0]], 1]);
});

test("undoing a time done again as an earlier version kept it, its record in place of the one before, brings that back", () => {
  const d = empty();
  const fromDone = { every: 1, unit: "day", from: "done" } as const;
  run(d, 440, [{ op: "task.create", id: id(1), title: "喝水", due: { date: "2026-11-13", repeat: fromDone } }]);
  run(d, 441, [{ op: "task.update", id: id(1), done: true, today: "2026-11-12" }]);
  // Done again the next day as an earlier version did it: the count up, then the record before out.
  const before = d.tasks.get(id(1))!;
  const after = { ...before, due: { ...before.due!, date: "2026-11-14" }, completions: { count: 2, last: "2026-11-13" } };
  const earlier = { task_id: id(1), due: "2026-11-13", done: "2026-11-12", again: 0 };
  const later = { ...earlier, done: "2026-11-13" };
  const old: Effect[] = [
    { kind: "task", before, after },
    { kind: "completion", before: earlier, after: null },
    { kind: "completion", before: null, after: later },
  ];
  replay(d, old);
  log.set(id(442), old);
  const done = () => [d.tasks.get(id(1))!.completions, [...d.completions.values()]];
  run(d, 443, [{ op: "undo", mutation: id(442) }]);
  expect(done()).toEqual([{ count: 1, last: "2026-11-12" }, [earlier]]);
  run(d, 444, [{ op: "undo", mutation: id(443) }]);
  expect(done()).toEqual([{ count: 2, last: "2026-11-13" }, [later]]);
});

test("a repeat by the lunar calendar is due within its table, an undo setting the date back too", () => {
  const d = empty();
  run(d, 150, [{ op: "task.create", id: id(1), title: "百年后", due: { date: "2101-02-01" } }]);
  run(d, 151, [{ op: "task.update", id: id(1), due: { date: "2101-01-28" } }]);
  const lunar: Repeat = { every: 12, unit: "month", from: "due", days: [29], lunar: true };
  run(d, 152, [{ op: "task.update", id: id(1), due: { date: "2101-01-28", repeat: lunar } }]);
  expect(() => apply(d, [{ op: "undo", mutation: id(151) }], cx)).toThrow("“百年后”的按农历重复的截止日期应在 1900-01-31 到 2101-01-28 之间");
});

test("a repeat until a day is done for good the last time, which counts, and undone repeats again", () => {
  const d = empty();
  const until = { every: 1, unit: "day", from: "due", until: "2026-12-19" } as const;
  run(d, 140, [{ op: "task.create", id: id(1), title: "练一套卷子", start: "2026-12-18", due: { date: "2026-12-18", repeat: until } }]);
  expect(() => apply(d, [{ op: "task.update", id: id(1), due: { date: "2026-12-20", repeat: until } }], cx)).toThrow("“练一套卷子”的重复到不能早于截止日期");
  // Nor done at once, which would take the repeat away with it.
  const late: Op = { op: "task.update", id: id(1), due: { date: "2026-12-20", repeat: until }, done: true, today: "2026-12-18" };
  expect(() => apply(d, [late], cx)).toThrow("“练一套卷子”的重复到不能早于截止日期");
  run(d, 141, [{ op: "task.update", id: id(1), done: true, today: "2026-12-18" }]);
  expect(d.tasks.get(id(1))).toMatchObject({ done_at: null, start: "2026-12-19", due: { date: "2026-12-19", repeat: until } });
  run(d, 142, [{ op: "task.update", id: id(1), done: true, today: "2026-12-19" }]);
  expect(d.tasks.get(id(1))).toMatchObject({ start: "2026-12-19", due: { date: "2026-12-19" }, completions: { count: 2, last: "2026-12-19" } });
  expect(d.tasks.get(id(1))!.done_at).not.toBeNull();
  expect(d.tasks.get(id(1))!.due!.repeat).toBeUndefined();
  run(d, 143, [{ op: "undo", mutation: id(142) }]);
  expect(d.tasks.get(id(1))).toMatchObject({ done_at: null, due: { date: "2026-12-19", repeat: until }, completions: { count: 1, last: "2026-12-18" } });
});

test("a start keeps its time with a new date, loses it with the date, and is not after the due time that day", () => {
  const d = empty();
  const daily = { every: 1, unit: "day", from: "due" } as const;
  run(d, 130, [{ op: "task.create", id: id(1), title: "抢票", start: "2026-11-12", start_time: "20:00", due: { date: "2026-11-13", repeat: daily } }]);
  run(d, 131, [{ op: "task.update", id: id(1), start: "2026-11-13" }]);
  expect(d.tasks.get(id(1))).toMatchObject({ start: "2026-11-13", start_time: "20:00" });
  // Done, it moves on a day, at the same time.
  run(d, 132, [{ op: "task.update", id: id(1), done: true, today: "2026-11-13" }]);
  expect(d.tasks.get(id(1))).toMatchObject({ start: "2026-11-14", start_time: "20:00", due: { date: "2026-11-14" } });
  expect(() => apply(d, [{ op: "task.update", id: id(1), due: { date: "2026-11-14", time: "19:00" } }], cx)).toThrow("“抢票”的开始时间不能晚于截止时间");
  expect(() => apply(d, [{ op: "task.update", id: id(1), start: null, start_time: "08:00" }], cx)).toThrow("设置开始时刻须先有开始日期");
  // Cleared, the time goes with the date, and comes back with it.
  run(d, 133, [{ op: "task.update", id: id(1), start: null }]);
  expect(d.tasks.get(id(1))!.start_time).toBeUndefined();
  run(d, 134, [{ op: "undo", mutation: id(133) }]);
  expect(d.tasks.get(id(1))).toMatchObject({ start: "2026-11-14", start_time: "20:00" });
  // Undoing a new time once the date is gone brings back no time without a date.
  run(d, 135, [{ op: "task.update", id: id(1), start_time: "09:00" }]);
  run(d, 136, [{ op: "task.update", id: id(1), start: null }]);
  run(d, 137, [{ op: "undo", mutation: id(135) }]);
  expect([d.tasks.get(id(1))!.start, d.tasks.get(id(1))!.start_time]).toEqual([null, undefined]);
});

test("reminders by the start go with it, and its time those so long before; those at times of their own stay; 100 of all kinds at most", () => {
  const d = empty();
  const t = () => d.tasks.get(id(1))!;
  expect(() => apply(d, [{ op: "task.create", id: id(1), title: "抢票", start_reminders: [{ before: 0 }] }], cx)).toThrow("提前多久的提醒需要具体的开始时间");
  expect(() => apply(d, [{ op: "task.create", id: id(1), title: "抢票", start_reminders: [{ days: 0, time: "09:00" }] }], cx)).toThrow("按开始时间算的提醒需要开始时间");
  const at = [{ date: "2026-12-15", time: "10:00" }, { date: "2026-12-01", time: "09:00" }, { date: "2026-12-15", time: "10:00" }];
  run(d, 140, [{ op: "task.create", id: id(1), title: "抢票", start: "2026-12-01", start_time: "20:00", start_reminders: [{ days: 1, time: "20:00" }, { before: 10 }], remind_at: at }]);
  expect([t().start_reminders, t().remind_at]).toEqual([[{ days: 1, time: "20:00" }, { before: 10 }], [at[1], at[0]]]);
  // The time moved past one by the day, they stay as they are; undoing that leaves those set since.
  run(d, 151, [{ op: "task.update", id: id(1), start_reminders: [{ before: 0 }, { days: 0, time: "09:00" }] }]);
  run(d, 152, [{ op: "task.update", id: id(1), start_time: "08:00" }]);
  expect(t().start_reminders).toEqual([{ days: 0, time: "09:00" }, { before: 0 }]);
  run(d, 154, [{ op: "task.update", id: id(1), start_reminders: [{ days: 0, time: "07:00" }] }]);
  run(d, 155, [{ op: "undo", mutation: id(152) }]);
  expect([t().start_time, t().start_reminders]).toEqual(["20:00", [{ days: 0, time: "07:00" }]]);
  run(d, 153, [{ op: "task.update", id: id(1), start_reminders: [{ days: 1, time: "20:00" }, { before: 10 }] }]);
  // Without the time, those so long before go; without the start, all of them; undone, they come back.
  run(d, 141, [{ op: "task.update", id: id(1), start_time: null }]);
  expect(t().start_reminders).toEqual([{ days: 1, time: "20:00" }]);
  run(d, 142, [{ op: "undo", mutation: id(141) }]);
  expect(t().start_reminders).toEqual([{ days: 1, time: "20:00" }, { before: 10 }]);
  run(d, 143, [{ op: "task.update", id: id(1), start: null }]);
  expect([t().start_reminders, t().remind_at]).toEqual([undefined, [at[1], at[0]]]);
  // Undoing a change to them once the start is gone brings back none without it.
  run(d, 144, [{ op: "undo", mutation: id(143) }]);
  run(d, 145, [{ op: "task.update", id: id(1), start_reminders: [{ before: 30 }] }]);
  run(d, 146, [{ op: "task.update", id: id(1), start: null }]);
  run(d, 147, [{ op: "undo", mutation: id(145) }]);
  expect(t().start_reminders).toBeUndefined();
  const many = Array.from({ length: 99 }, (_, i) => ({ date: "2026-12-20", time: `${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}` }));
  run(d, 148, [{ op: "task.update", id: id(1), remind_at: many, due: { date: "2026-12-31", reminders: [{ days: 0, time: "09:00" }] } }]);
  expect(() => apply(d, [{ op: "task.update", id: id(1), due: { date: "2026-12-31", reminders: [{ days: 0, time: "09:00" }, { days: 1, time: "09:00" }] } }], cx)).toThrow("“抢票”的提醒最多 100 个");
});

test("revert undoes what replaying effects did", () => {
  const d = empty();
  const effects = run(d, 110, [
    { op: "task.create", id: id(1), title: "一" },
    { op: "task.update", id: id(1), title: "二" },
  ]);
  revert(d, effects);
  expect(d.tasks.size).toBe(0);
});

test("AI jobs: only a failed one is retried, they go with their folder, and one being organized comes back failed", () => {
  const d = empty();
  const job = (state: "waiting" | "running" | "failed") => ({ ...d.jobs.get(id(2))!, state, error: state === "failed" ? "接口超时" : null });
  run(d, 110, [
    { op: "folder.create", id: id(1), name: "读书" },
    { op: "ai_job.create", id: id(2), text: "读完第三章", local_time: "2026-11-04 16:30 星期三", folder_id: id(1), day: "2026-11-30", time: "13:00" },
  ]);
  expect(d.jobs.get(id(2))).toMatchObject({ state: "waiting", day: "2026-11-30", time: "13:00" });
  expect(() => apply(d, [{ op: "ai_job.retry", id: id(2) }], cx)).toThrow("这条请求已在等待整理");

  // As the server has it by now: organizing, then failed.
  d.jobs.set(id(2), job("running"));
  expect(() => apply(d, [{ op: "ai_job.retry", id: id(2), text: "改" }], cx)).toThrow("正在整理，稍后再改");
  d.jobs.set(id(2), job("failed"));
  run(d, 111, [{ op: "ai_job.retry", id: id(2), text: "读完第四章", folder_id: null }]);
  expect(d.jobs.get(id(2))).toMatchObject({ state: "waiting", error: null, text: "读完第四章", folder_id: null, day: "2026-11-30", time: "13:00" });

  // Back in the folder and organizing: deleting the folder takes it, undoing brings it back failed.
  d.jobs.set(id(2), { ...job("running"), folder_id: id(1) });
  run(d, 113, [{ op: "folder.delete", id: id(1) }]);
  expect(d.jobs.size).toBe(0);
  run(d, 114, [{ op: "undo", mutation: id(113) }]);
  expect(d.jobs.get(id(2))).toMatchObject({ state: "failed", error: "已撤销", folder_id: id(1) });
});

test("AI jobs: undoing what organizing added brings one it left for tidying back as asked, also once gone, and undoing that leaves it as it was left; a retry is not undone", () => {
  const d = empty();
  run(d, 150, [{ op: "ai_job.create", id: id(2), text: "周报已经交了，另外把发票寄给财务", local_time: "2026-11-04 16:30 星期三" }]);
  const asked = { ...d.jobs.get(id(2))!, state: "running" as const };
  // Left before now, so that bringing it back stamps it anew.
  const left = { ...asked, text: "周报已经交了", state: "failed" as const, error: "这里只能新建事项，修改已有事项请用 AI 整理事项", to_tidy: true, updated_at: 500 };
  // As the server did it: the task added, and the job left, in one change.
  const added = run(d, 151, [{ op: "task.create", id: id(3), title: "寄发票" }]);
  d.jobs.set(id(2), left);
  log.set(id(152), [...added, { kind: "ai_job", before: asked, after: left }]);
  const back = () => {
    expect(d.tasks.has(id(3))).toBe(false);
    expect(d.jobs.get(id(2))).toMatchObject({ state: "failed", error: "已撤销", text: "周报已经交了，另外把发票寄给财务" });
    expect(d.jobs.get(id(2))!.to_tidy).toBeUndefined();
  };
  // Deleted and brought back meanwhile, it is still as it was left.
  run(d, 153, [{ op: "ai_job.delete", id: id(2) }]);
  run(d, 154, [{ op: "undo", mutation: id(153) }]);
  run(d, 155, [{ op: "undo", mutation: id(152) }]);
  back();
  run(d, 156, [{ op: "undo", mutation: id(155) }]);
  expect([d.tasks.has(id(3)), d.jobs.get(id(2))]).toEqual([true, expect.objectContaining({ text: "周报已经交了", to_tidy: true })]);
  // Its retry is its own course.
  run(d, 157, [{ op: "ai_job.retry", id: id(2) }]);
  run(d, 158, [{ op: "undo", mutation: id(157) }]);
  expect(d.jobs.get(id(2))).toMatchObject({ state: "waiting", text: "周报已经交了" });
  // Handed to tidying, it comes back all the same.
  run(d, 159, [{ op: "ai_job.delete", id: id(2) }]);
  run(d, 160, [{ op: "undo", mutation: id(156) }]);
  back();
});

test("AI jobs: a tidying with suggestions is tidied again from scratch, and comes back as it was once taken and undone, to be looked at", () => {
  const d = empty();
  run(d, 120, [
    { op: "task.create", id: id(1), title: "官网" },
    { op: "ai_job.create", id: id(2), kind: "tidy", text: "整理一下", local_time: "2026-11-07 10:00 星期六", apply: true },
  ]);
  expect(d.jobs.get(id(2))).toMatchObject({ kind: "tidy", state: "waiting", suggestions: null, apply: true });
  // As the server has it by now: ready, with what AI suggests.
  const ready = { ...d.jobs.get(id(2))!, state: "ready" as const, updated_at: 900, suggestions: [{ task: id(1), title: "建好官网", after: [], reason: "以动作开头", was: { title: "官网", description: "", due: null } }] };
  d.jobs.set(id(2), ready);
  run(d, 121, [
    { op: "task.update", id: id(1), title: "建好官网" },
    { op: "ai_job.delete", id: id(2) },
  ]);
  expect(d.jobs.size).toBe(0);
  run(d, 122, [{ op: "undo", mutation: id(121) }]);
  expect(d.tasks.get(id(1))!.title).toBe("官网");
  expect(d.jobs.get(id(2))).toMatchObject({ state: "ready", suggestions: ready.suggestions });
  expect(d.jobs.get(id(2))!.apply).toBeUndefined();
  // Taken again as seen before the undo, as another device might have, it is turned down whole.
  expect(() =>
    apply(d, [{ op: "task.update", id: id(1), title: "建好官网" }, { op: "ai_job.delete", id: id(2), if_updated_at: ready.updated_at }], cx),
  ).toThrow("整理结果已更新");
  expect(d.tasks.get(id(1))!.title).toBe("官网");
  run(d, 123, [{ op: "ai_job.retry", id: id(2) }]);
  expect(d.jobs.get(id(2))).toMatchObject({ state: "waiting", suggestions: null });
});

const [ALICE, BOB, CAROL] = ["0000000000aa", "0000000000bb", "0000000000cc"].map((n) => `019a4b2c-0000-7000-8000-${n}`);

/** The user's folder 装修 (1), shared with Bob, with 量尺寸 (3) and 买瓷砖 (4) in it; their private
 * folder 私人 (2) with 日记 (5); and Alice's folder 新家 (6), shared with the user, with 选灯 (7). */
function sharing(): Data {
  const d = empty();
  run(d, 200, [
    { op: "folder.create", id: id(1), name: "装修" },
    { op: "folder.create", id: id(2), name: "私人" },
    { op: "task.create", id: id(3), title: "量尺寸", folder_id: id(1) },
    { op: "task.create", id: id(4), title: "买瓷砖", folder_id: id(1) },
    { op: "task.create", id: id(5), title: "日记", folder_id: id(2) },
    { op: "folder.create", id: id(6), name: "新家" },
    { op: "task.create", id: id(7), title: "选灯", folder_id: id(6) },
  ]);
  d.shares.set(id(1), { folder_id: id(1), owner: ME, members: [BOB], viewers: [] });
  d.shares.set(id(6), { folder_id: id(6), owner: ALICE, members: [ME], viewers: [] });
  for (const t of d.tasks.values()) d.tasks.set(t.id, { ...t, number: 5 });
  return d;
}

test("sharing: tasks link only within one place, and only those a shared folder is shared with are assigned", () => {
  const d = sharing();
  run(d, 201, [{ op: "dep.add", before: id(3), after: id(4) }]);
  const apart = "只能连同一处的事项：私人的事项之间，或同一个共享的文件夹里的事项之间";
  expect(() => apply(d, [{ op: "dep.add", before: id(3), after: id(5) }], cx)).toThrow(apart);
  expect(() => apply(d, [{ op: "dep.add", before: id(7), after: id(4) }], cx)).toThrow(apart);
  expect(() => apply(d, [{ op: "task.update", id: id(5), assign: [ME] }], cx)).toThrow("只有共享的文件夹里的事项能设负责人");
  expect(() => apply(d, [{ op: "task.update", id: id(3), assign: [CAROL] }], cx)).toThrow("负责人须是这个文件夹的共享人或可编辑的成员");
  run(d, 202, [{ op: "task.update", id: id(3), assign: [BOB, ME] }]);
  expect(d.tasks.get(id(3))!.assignees).toEqual([BOB, ME]);
});

test("sharing: moving in or out cuts the links and the assignees that don't fit, and leaves the number to the server", () => {
  const d = sharing();
  run(d, 210, [
    { op: "dep.add", before: id(3), after: id(4) },
    { op: "task.update", id: id(3), assign: [BOB] },
  ]);
  // Out to the user's own, still theirs: the number stays.
  const out = run(d, 211, [{ op: "task.update", id: id(3), folder_id: id(2) }]);
  expect(out.map((e) => e.kind)).toEqual(["dependency", "task"]);
  expect(d.tasks.get(id(3))).toMatchObject({ assignees: [], number: 5 });
  run(d, 212, [{ op: "undo", mutation: id(211) }]);
  expect(d.tasks.get(id(3))).toMatchObject({ folder_id: id(1), assignees: [BOB], number: 5 });
  expect(d.deps.size).toBe(1);
  // Into Alice's: hers, numbered by the server; and back, the user's again, numbered by it too.
  run(d, 213, [{ op: "task.update", id: id(5), folder_id: id(6) }]);
  expect(d.tasks.get(id(5))!.number).toBe(0);
  run(d, 214, [{ op: "undo", mutation: id(213) }]);
  expect(d.tasks.get(id(5))).toMatchObject({ folder_id: id(2), number: 0 });
});

test("sharing: undoing a move links nothing again that has been moved to another place since", () => {
  const d = sharing();
  run(d, 230, [
    { op: "task.create", id: id(8), title: "设计" },
    { op: "task.create", id: id(9), title: "开发" },
    { op: "dep.add", before: id(8), after: id(9) },
  ]);
  run(d, 231, [{ op: "task.update", id: id(9), folder_id: id(1) }]);
  run(d, 232, [{ op: "task.update", id: id(8), folder_id: id(6) }]);
  run(d, 233, [{ op: "undo", mutation: id(231) }]);
  expect([d.tasks.get(id(9))!.folder_id, d.deps.size]).toEqual([null, 0]);
});

test("sharing: a shared folder is its owner's to change, goes into no other, and people are added online", () => {
  const d = sharing();
  const owners = "只有共享人能改名、移动或删除共享的文件夹";
  expect(() => apply(d, [{ op: "folder.update", id: id(6), name: "旧家" }], cx)).toThrow(owners);
  expect(() => apply(d, [{ op: "folder.delete", id: id(6) }], cx)).toThrow(owners);
  expect(() => apply(d, [{ op: "folder.update", id: id(1), parent_id: id(6) }], cx)).toThrow("共享的文件夹不能放进另一个共享的文件夹");
  run(d, 220, [{ op: "folder.update", id: id(1), parent_id: id(2) }]);
  expect(() => apply(d, [{ op: "folder.update", id: id(2), parent_id: id(6) }], cx)).toThrow("共享的文件夹不能放进另一个共享的文件夹");
  expect(() => apply(d, [{ op: "share.add", folder_id: id(1), username: "carol" }], cx)).toThrow("添加、移除成员和改权限需要联网");
});

test("sharing: once the user can only view a shared folder, nothing in it changes, not even by undoing what they did there", () => {
  const d = sharing();
  run(d, 240, [{ op: "task.create", id: id(8), title: "装灯", folder_id: id(6) }]);
  run(d, 241, [{ op: "dep.add", before: id(7), after: id(8) }]);
  run(d, 242, [{ op: "attachment.add", id: id(9), name: "灯.png", type: "image/png", size: 100, task_id: id(7) }]);
  run(d, 243, [{ op: "attachment.add", id: id(10), name: "旧灯.png", type: "image/png", size: 100, task_id: id(7) }]);
  run(d, 244, [{ op: "attachment.delete", id: id(10) }]);
  run(d, 245, [{ op: "folder.create", id: id(11), name: "灯具", parent_id: id(6) }]);
  run(d, 246, [{ op: "task.update", id: id(7), done: true }]);
  run(d, 247, [
    { op: "ai_job.create", id: id(12), text: "装哪种灯", local_time: "2026-11-20 10:00 星期五", folder_id: id(6) },
    { op: "attachment.add", id: id(13), name: "灯.png", type: "image/png", size: 100, job_id: id(12) },
  ]);
  run(d, 248, [{ op: "ai_job.delete", id: id(12) }]);
  d.shares.set(id(6), { ...d.shares.get(id(6))!, viewers: [ME] });
  const before = structuredClone(d);
  const changes: Op[] = [
    { op: "dep.remove", before: id(7), after: id(8) },
    { op: "attachment.update", id: id(9), name: "吊灯.png" },
    { op: "attachment.delete", id: id(9) },
    ...[240, 241, 242, 244, 245, 246, 248].map((m): Op => ({ op: "undo", mutation: id(m) })),
  ];
  for (const op of changes) expect(() => apply(d, [op], cx), op.op).toThrow("只能查看这个共享的文件夹，不能修改");
  expect(d).toEqual(before);
});

test("settings change field by field, null back to the default, and are not undone", () => {
  const d = empty();
  const set = run(d, 100, [{ op: "prefs.set", accent: "blue", keep_done: 5 }]);
  expect(d.prefs).toEqual({ accent: "blue", keep_done: 5 });
  run(d, 101, [{ op: "prefs.set", accent: null, time_grid: false }]);
  expect(JSON.parse(JSON.stringify(d.prefs))).toEqual({ time_grid: false, keep_done: 5 });
  expect(run(d, 102, [{ op: "prefs.set", keep_done: 5 }])).toEqual([]);
  expect(set).toHaveLength(1);
  expect(run(d, 103, [{ op: "undo", mutation: id(100) }])).toEqual([]);
  expect(d.prefs?.keep_done).toBe(5);
});

test("no more tag styles are kept than the server takes, as it says before it is asked", () => {
  const d = empty();
  const styles = Array.from({ length: 200 }, (_, i) => ({ name: `t${i}` }));
  run(d, 100, [{ op: "prefs.set", tag_styles: styles }]);
  expect(() => apply(d, [{ op: "prefs.set", tag_styles: [...styles, { name: "多一个" }] }], cx)).toThrow(new Rejected("invalid", "设置里的标签最多 200 个"));
  expect(d.prefs?.tag_styles).toHaveLength(200);
});

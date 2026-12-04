import { expect, test } from "vitest";
import { type Data, apply, fromSnapshot, toSnapshot } from "./apply";
import { Board } from "./board";
import { copyFolder, copyName, copyTask } from "./copy";
import { checkFolderName } from "./text";

const ME = "019a4b2c-0000-7000-8000-0000000000ee";
const id = (n: number) => `019a4b2c-0000-7000-8000-${String(n).padStart(12, "0")}`;
const cx = { me: ME, now: 1000, local: { today: "2026-11-20" }, effectsOf: () => undefined, effectsAfter: () => [] };
const board = (d: Data) => new Board(toSnapshot(d), { today: "2026-11-20" }, ME);

test("a copy is named after the folder, or as a copy of it when that is taken", () => {
  const taken = (names: string[]) => (n: string) => names.includes(n);
  expect(copyName("合同", taken([]))).toBe("合同");
  expect(copyName("合同", taken(["合同"]))).toBe("合同 副本");
  expect(copyName("合同", taken(["合同", "合同 副本", "合同 副本 2"]))).toBe("合同 副本 3");
  // As long as a name may be, it is cut short to leave room for the rest.
  const long = "長".repeat(100);
  expect([...copyName(long, taken([long]))]).toEqual([..."長".repeat(97), ..." 副本"]);
  expect(checkFolderName(copyName(long, taken([long, `${"長".repeat(97)} 副本`]))).ok).toBe(true);
});

test("a folder copies with all in it, open again, and its attachments referred to anew", () => {
  const d = fromSnapshot({ folders: [], tasks: [], dependencies: [], completions: [], attachments: [], ai_jobs: [], shares: [], people: [], prefs: {} });
  apply(
    d,
    [
      { op: "folder.create", id: id(1), name: "合同", color: "blue", icon: "briefcase" },
      { op: "folder.create", id: id(2), name: "盖章", parent_id: id(1), icon: "pen" },
      { op: "task.create", id: id(9), title: "外部审批" },
      { op: "task.create", id: id(3), title: "审价", folder_id: id(1), description: `见[报价](attachment:${id(5)})`, done: true },
      { op: "task.create", id: id(4), title: "盖章", folder_id: id(2), due: { date: "2026-11-20", time: "18:00", repeat: { every: 1, unit: "week", from: "due" } } },
      { op: "dep.add", before: id(9), after: id(3) },
      { op: "dep.add", before: id(3), after: id(4) },
      { op: "attachment.add", id: id(5), name: "报价.txt", type: "text/plain", size: 5, task_id: id(3) },
    ],
    cx,
  );
  const { ops, files } = copyFolder(board(d), id(1), null, { id: id(20), name: "合同 副本", sort_key: "a5" });
  apply(d, ops, cx);
  const b = board(d);
  const copy = b.folder(id(20))!;
  expect([copy.color, copy.icon]).toEqual(["blue", "briefcase"]);
  expect(b.subfolders(copy.id).map((f) => [f.name, f.color, f.icon])).toEqual([["盖章", null, "pen"]]);
  const [review] = b.contents(copy.id);
  expect([review.title, review.done_at, b.status(review)]).toEqual(["审价", null, "ready"]);
  const [attachment] = b.attachments(review.id);
  expect(files).toEqual([[attachment.id, b.attachments(id(3))[0]]]);
  expect(review.description).toBe(`见[报价](attachment:${attachment.id})`);
  const [stamp] = b.contents(b.subfolders(copy.id)[0].id);
  expect(stamp.due).toEqual(b.task(id(4))!.due);
  expect(b.before(stamp).map((t) => t.id)).toEqual([review.id]);
});

test("tasks keep who they are assigned to only in the shared folder they were in", () => {
  const BOB = "019a4b2c-0000-7000-8000-0000000000bb";
  const d = fromSnapshot({
    folders: [
      { id: id(1), parent_id: null, name: "项目", sort_key: "a0", color: null, icon: null, created_at: 0, updated_at: 0 },
      { id: id(2), parent_id: id(1), name: "采购", sort_key: "a0", color: null, icon: null, created_at: 0, updated_at: 0 },
    ],
    tasks: [],
    dependencies: [],
    completions: [],
    attachments: [],
    ai_jobs: [],
    shares: [{ folder_id: id(2), owner: ME, members: [BOB], viewers: [] }],
    people: [{ id: BOB, username: "bob", display_name: "Bob" }],
    prefs: {},
  });
  apply(d, [{ op: "task.create", id: id(3), title: "比价", folder_id: id(2), assignees: [BOB] }], cx);
  // The private folder holding it copies to a private one.
  apply(d, copyFolder(board(d), id(1), null, { id: id(10), name: "项目 副本", sort_key: "a1" }).ops, cx);
  const b = board(d);
  const [buying] = b.subfolders(id(10));
  expect(b.share(buying.id)).toBeUndefined();
  expect(b.contents(buying.id).map((t) => t.assignees)).toEqual([[]]);
  // Within the shared folder, it stays theirs to do.
  apply(d, copyFolder(b, id(2), id(2), { id: id(11), name: "采购 副本", sort_key: "a1" }).ops, cx);
  expect(board(d).contents(id(11)).map((t) => t.assignees)).toEqual([[BOB]]);
});

test("a task copies right where it is, open again, with no dependencies and its attachments anew", () => {
  const BOB = "019a4b2c-0000-7000-8000-0000000000bb";
  const d = fromSnapshot({
    folders: [{ id: id(1), parent_id: null, name: "报销", sort_key: "a0", color: null, icon: null, created_at: 0, updated_at: 0 }],
    tasks: [],
    dependencies: [],
    completions: [],
    attachments: [],
    ai_jobs: [],
    shares: [{ folder_id: id(1), owner: ME, members: [BOB], viewers: [] }],
    people: [{ id: BOB, username: "bob", display_name: "Bob" }],
    prefs: {},
  });
  apply(
    d,
    [
      { op: "task.create", id: id(2), title: "开发票", folder_id: id(1) },
      { op: "task.create", id: id(3), title: "报销", folder_id: id(1), description: `见[发票](attachment:${id(4)})`, due_after: { days: 30 }, assignees: [BOB], tags: ["报销", "月底"] },
      { op: "dep.add", before: id(2), after: id(3) },
      { op: "attachment.add", id: id(4), name: "发票.pdf", type: "application/pdf", size: 5, task_id: id(3) },
      { op: "task.update", id: id(2), done: true },
    ],
    cx,
  );
  const { ops, files } = copyTask(board(d), board(d).task(id(3))!, id(10), "a5");
  apply(d, ops, cx);
  const b = board(d);
  const copy = b.task(id(10))!;
  expect([copy.title, copy.folder_id, copy.done_at, copy.assignees, copy.tags, b.before(copy), b.after(copy)]).toEqual(["报销", id(1), null, [BOB], ["报销", "月底"], [], []]);
  // Its due date counts from the day it was copied, as it has no prerequisites.
  expect(copy.due?.date).toBe("2026-12-20");
  const [attachment] = b.attachments(copy.id);
  expect(files).toEqual([[attachment.id, b.attachments(id(3))[0]]]);
  expect(copy.description).toBe(`见[发票](attachment:${attachment.id})`);
});

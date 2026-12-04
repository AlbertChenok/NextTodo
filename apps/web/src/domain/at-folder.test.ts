import { describe, expect, test } from "vitest";
import type { Snapshot } from "../api/types/Snapshot";
import { folderAt, foldersFor, takeFolder } from "./at-folder";
import { Board } from "./board";

// Mine: 工作 (周报), 学习 (周报), 装修, Inbox, My, My Project, İstanbul (longer in lower case); Alice's 装修
// (水电), shared with me; Bob's 旅行, shared with me only to view.
const folders: [string, string | null, string][] = [
  ["work", null, "工作"],
  ["work-weekly", "work", "周报"],
  ["study", null, "学习"],
  ["study-weekly", "study", "周报"],
  ["home", null, "装修"],
  ["inbox", null, "Inbox"],
  ["my", null, "My"],
  ["my-project", null, "My Project"],
  ["istanbul", null, "İstanbul"],
  ["alice-home", null, "装修"],
  ["alice-pipes", "alice-home", "水电"],
  ["bob-trip", null, "旅行"],
];

const snapshot = {
  folders: folders.map(([id, parent_id, name], i) => ({ id, parent_id, name, sort_key: String(i), color: null, icon: null, created_at: 0, updated_at: 0 })),
  tasks: [],
  dependencies: [],
  completions: [],
  attachments: [],
  ai_jobs: [],
  shares: [
    { folder_id: "alice-home", owner: "alice", members: ["me"], viewers: [] },
    { folder_id: "bob-trip", owner: "bob", members: ["me"], viewers: ["me"] },
  ],
  people: ["me", "alice", "bob"].map((id) => ({ id, username: id, display_name: id })),
  prefs: {},
} as unknown as Snapshot;
const board = new Board(snapshot, { today: "2026-12-04" }, "me");

describe("takeFolder", () => {
  test.each([
    ["写完 @工作/周报", "写完", "work-weekly"],
    ["@工作 写周报", "写周报", "work"],
    ["买菜 @水电，顺便看看", "买菜，顺便看看", "alice-pipes"],
    ["@alice/装修 买瓷砖", "买瓷砖", "alice-home"],
    ["买瓷砖 @/装修", "买瓷砖", "home"],
    ["@inbox 看邮件", "看邮件", "inbox"],
    ["@My Project 写文档", "写文档", "my-project"],
    ["@My 写文档", "写文档", "my"],
    ["@İstanbul 订票", "订票", "istanbul"],
    ["@学习 @工作 写", "@工作 写", "study"],
    // Several, none, view only, not after a blank, or not ended.
    ["买瓷砖 @装修", "买瓷砖 @装修", undefined],
    ["@周报 写", "@周报 写", undefined],
    ["@周报 写 @工作", "@周报 写", "work"],
    ["@旅行 订票", "@旅行 订票", undefined],
    ["发给 a@工作", "发给 a@工作", undefined],
    ["写周报 @工作日", "写周报 @工作日", undefined],
    ["@工作/不存在 写", "@工作/不存在 写", undefined],
    ["@某人 说的事", "@某人 说的事", undefined],
  ])("%s", (text, rest, folder) => {
    expect(takeFolder(text, board)).toEqual([rest, folder]);
  });

  test("leaves nothing but the folder", () => {
    expect(takeFolder(" @工作 ", board)).toEqual(["", "work"]);
  });
});

test("folderAt", () => {
  expect(folderAt("买 @工", 4)).toEqual({ at: 2, typed: "工" });
  expect(folderAt("@工作/周", 5)).toEqual({ at: 0, typed: "工作/周" });
  expect(folderAt("@", 1)).toEqual({ at: 0, typed: "" });
  expect(folderAt("买 @工 明天", 4)).toEqual({ at: 2, typed: "工" });
  expect(folderAt("a@工", 3)).toBeNull();
  expect(folderAt("@工 作", 4)).toBeNull();
  expect(folderAt("@工作", 2)).toBeNull();
});

test("foldersFor", () => {
  const written = (typed: string) => foldersFor(board, typed).map((o) => o.written);
  expect(written("周")).toEqual(["工作/周报", "学习/周报"]);
  expect(written("工作/")).toEqual(["工作/周报"]);
  expect(written("装")).toEqual(["/装修", "alice/装修"]);
  expect(written("my")).toEqual(["My", "My Project"]);
  expect(written("电")).toEqual(["水电"]);
  expect(written("İst")).toEqual(["İstanbul"]);
  // Only to view.
  expect(written("旅")).toEqual([]);
});

test("foldersFor tells what is written in full already", () => {
  expect(foldersFor(board, "/inbox")).toEqual([{ id: "inbox", written: "Inbox", full: true }]);
  expect(foldersFor(board, "inbo")).toEqual([{ id: "inbox", written: "Inbox", full: false }]);
});

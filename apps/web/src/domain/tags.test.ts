import { expect, test } from "vitest";
import cases from "../../../../fixtures/tags.json";
import { arranged, grouped, movedInto, regrouped, tagAt, tagsIn, takeTags } from "./tags";

// As crates/core/tests/tags.rs.
test.each(cases)("tags are taken from text as the fixtures say: $name", (c) => {
  expect(takeTags(c.text)).toEqual([c.rest, c.tags]);
});

test("a tag is completed while the caret is right after its # and what follows it", () => {
  expect(tagAt("买菜 #早", 5)).toEqual({ at: 3, typed: "早" });
  expect(tagAt("#", 1)).toEqual({ at: 0, typed: "" });
  expect(tagAt("#早 买菜", 2)).toEqual({ at: 0, typed: "早" });
  // Not in a word, after punctuation, nor with the caret inside a word.
  expect(tagAt("学C#", 3)).toBeNull();
  expect(tagAt("#早。", 3)).toBeNull();
  expect(tagAt("#早上", 2)).toBeNull();
});

test("tags are listed by group in the user's order, then those in none, those never placed last by name", () => {
  const use = (name: string) => ({ name, all: 1, open: 1 });
  const styles = [{ name: "生日", group: "日子" }, { name: "电话" }, { name: "早上", group: "场景" }, { name: "纪念日", group: "日子" }];
  const listed = grouped(["早上", "电话", "生日", "纪念日", "乙", "甲"].map(use), styles).map(([g, tags]) => [g, tags.map((u) => u.name)]);
  expect(listed).toEqual([
    ["日子", ["生日", "纪念日"]],
    ["场景", ["早上"]],
    [null, ["电话", "甲", "乙"]],
  ]);
});

test("a group's tags take the order dragged to, where the group was; one dragged in from another goes last", () => {
  const styles = [{ name: "生日", group: "日子" }, { name: "早上", group: "场景", color: "red" as const }, { name: "纪念日", group: "日子" }];
  expect(arranged(styles, "日子", ["纪念日", "生日"]).map((s) => s.name)).toEqual(["纪念日", "生日", "早上"]);
  expect(arranged(styles, "日子", ["生日", "纪念日", "早上"])).toEqual([
    { name: "生日", group: "日子" },
    { name: "纪念日", group: "日子" },
    { name: "早上", group: "日子", color: "red" },
  ]);
  // Those in none not placed yet are kept, in the order given; the last, left last by name, not.
  expect(arranged(styles, null, ["乙", "生日", "甲"])).toEqual([{ name: "早上", group: "场景", color: "red" }, { name: "纪念日", group: "日子" }, { name: "乙" }, { name: "生日" }]);
  expect(regrouped(styles, "日子", "节日").map((s) => s.group)).toEqual(["节日", "场景", "节日"]);
  expect(regrouped(styles, "日子", null)[0]).toEqual({ name: "生日" });
});

test("those in no group never placed stay so, as far as they are still last by name; one moved there goes before them", () => {
  const use = (name: string) => ({ name, all: 1, open: 1 });
  const styles = [{ name: "生日", group: "日子" }, { name: "电话" }];
  // 甲 put before 丙: 甲 is placed, 丙, 乙 and 张 after it, by name, stay unplaced.
  expect(arranged(styles, null, ["电话", "甲", "丙", "乙", "张"]).map((s) => s.name)).toEqual(["生日", "电话", "甲"]);
  expect(movedInto(styles, ["生日", "电话", "甲", "乙"].map(use), "生日", null)).toEqual([{ name: "电话" }, { name: "生日" }]);
  expect(movedInto(styles, ["生日", "电话"].map(use), "电话", "日子")).toEqual([{ name: "生日", group: "日子" }, { name: "电话", group: "日子" }]);
});

test("a tag after one outside the BMP is where it is written, in UTF-16 units", () => {
  expect(tagsIn("#😀 #工作 尾巴").map(({ from, to }) => [from, to])).toEqual([[0, 3], [4, 7]]);
  expect(takeTags("#😀 #工作 尾巴")).toEqual(["尾巴", ["😀", "工作"]]);
});

import { expect, test } from "vitest";
import cases from "../../../../fixtures/tags.json";
import { tagAt, takeTags } from "./tags";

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

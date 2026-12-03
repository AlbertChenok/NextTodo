import { expect, test } from "vitest";
import cases from "../../../../fixtures/repeat.json";
import type { Repeat } from "../api/types/Repeat";
import { nextDue, nextStart } from "./repeat";

test.each(cases)("$name", (c) => {
  expect(nextDue(c.repeat as Repeat, c.due, c.today)).toBe(c.next);
  if (c.start) expect(nextStart({ date: c.due, time: c.time, repeat: c.repeat as Repeat }, c.start, c.start_time, c.next!)).toBe(c.next_start);
});

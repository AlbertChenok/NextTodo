import { expect, test } from "vitest";
import cases from "../../../../fixtures/repeat.json";
import type { Repeat } from "../api/types/Repeat";
import { firstPicked, nextDue, nextStart } from "./repeat";

test.each(cases)("$name", (c) => {
  expect(nextDue(c.repeat as Repeat, c.due, c.today)).toBe(c.next);
  if (c.start) expect(nextStart({ date: c.due, time: c.time, repeat: c.repeat as Repeat }, c.start, c.start_time, c.next!)).toBe(c.next_start);
});

test("the first day picked for a repeat is on or after the date, a month's last for the days it lacks", () => {
  // 2026-12-08 is a Tuesday.
  expect(firstPicked("2026-12-08", true, [1, 3, 5])).toBe("2026-12-09");
  expect(firstPicked("2026-12-08", true, [2])).toBe("2026-12-08");
  expect(firstPicked("2026-12-08", true, [1])).toBe("2026-12-14");
  expect(firstPicked("2026-12-08", false, [15])).toBe("2026-12-15");
  expect(firstPicked("2026-12-20", false, [1, 15])).toBe("2027-01-01");
  expect(firstPicked("2027-02-10", false, [31])).toBe("2027-02-28");
  expect(firstPicked("0099-12-08", true, [3])).toBe("0099-12-09");
  expect(firstPicked("9999-12-31", true, [6])).toBeNull();
});

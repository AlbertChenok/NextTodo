import { expect, test } from "vitest";
import cases from "../../../../fixtures/holidays.json";
import { dayLabel, festival, holiday, solarTerm } from "./holidays";

test.each(cases)("$date", (c) => {
  expect([festival(c.date), solarTerm(c.date), holiday(c.date)]).toEqual([c.festival, c.term, c.holiday]);
});

test("a day is written with its festival, else its solar term, else its lunar day; without the lunar calendar, with its festival only, 清明 among them", () => {
  const days = ["2026-10-01", "2027-02-06", "2027-04-05", "2026-12-22", "2026-12-04", "2026-12-09"];
  expect(days.map((d) => dayLabel(d, true).text)).toEqual(["国庆节", "春节", "清明", "冬至", "廿六", "冬月"]);
  expect(days.map((d) => dayLabel(d, false).text)).toEqual(["国庆节", "春节", "清明", "", "", ""]);
});

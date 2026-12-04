import { expect, test } from "vitest";
import cases from "../../../../fixtures/holidays.json";
import { dayLabel, festival, holidayIn, holidayName, solarTerm } from "./holidays";

test.each(cases)("$date", (c) => {
  const region = c.region ?? "CN";
  expect([festival(c.date), solarTerm(c.date), holidayIn(c.date, region), holidayName(c.date, region)]).toEqual([c.festival, c.term, c.holiday, c.name]);
});

test("a day is written with its festival, else its solar term, else its lunar day; without the lunar calendar, with its festival only, 清明 among them", () => {
  const days = ["2026-10-01", "2027-02-06", "2027-04-05", "2026-12-22", "2026-12-04", "2026-12-09"];
  expect(days.map((d) => dayLabel(d, true, "CN").text)).toEqual(["国庆节", "春节", "清明", "冬至", "廿六", "冬月"]);
  expect(days.map((d) => dayLabel(d, false, "CN").text)).toEqual(["国庆节", "春节", "清明", "", "", ""]);
});

test("another region's holiday is written before the festival on its day, whatever the lunar setting", () => {
  expect(dayLabel("2026-09-25", false, "KR")).toEqual({ text: "秋夕", note: true });
  expect(dayLabel("2026-09-25", true, undefined).text).toBe("中秋节");
  expect(dayLabel("2027-07-05", false, "US").text).toBe("独立日补假");
  expect(dayLabel("2026-10-01", true, "US").text).toBe("国庆节");
});

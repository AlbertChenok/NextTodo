import { expect, test } from "vitest";

// Before the app's modules load: they read the language once.
localStorage.setItem("nexttodo.language", "en");
const { REMIND_UNITS, dueLabel, duration, formatDay, formatDue, startLabel, upperFirst, weekdays } = await import("./dates");
const { repeatLabel } = await import("./repeat");
const { tr } = await import("../i18n");
const { forUser } = await import("../ui/feedback");
const { readBackup } = await import("../transfer");

const now = new Date(2026, 11, 4, 10); // a Friday

test("relative days are lowercase within a sentence and capitalized alone", () => {
  expect(startLabel("2026-12-05", undefined, now)).toBe("starts tomorrow");
  expect(formatDay(new Date(2026, 11, 3, 9).getTime(), now)).toBe("yesterday");
  expect(upperFirst(formatDue({ date: "2026-12-04", time: "18:00" }, now))).toBe("Today 18:00");
  expect(formatDue({ date: "2026-12-24" }, now)).toBe("Dec 24");
  expect(formatDay(new Date(2027, 0, 8).getTime(), now)).toBe("Fri, Jan 8, 2027");
});

test("a week's days are named as short as still tells them apart", () => {
  expect(weekdays("monday").slice(0, 2)).toEqual(["Mon", "Tue"]);
});

test("counts take the form their number needs", () => {
  expect(dueLabel({ date: "2026-12-24" }, now, true)).toBe("20 days left");
  expect(dueLabel({ date: "2026-12-02" }, now, true)).toBe("2 days overdue");
  expect(duration(28 * 3_600_000)).toBe("1 day 4 hours");
  expect(repeatLabel({ every: 1, unit: "week", from: "due", days: [1, 3] }, "2026-12-07")).toBe("Every week on Mon, Wed");
  expect(repeatLabel({ every: 2, unit: "week", from: "due" }, "2026-12-07")).toBe("Every 2 weeks");
  expect(REMIND_UNITS.hour.name(1)).toBe("hour");
});

test("a reason written for the user is told as it is", async () => {
  const failed = await readBackup(new Blob(["broken"])).catch((e: unknown) => e);
  expect(forUser(tr("导入备份"), failed)).toBe("This isn't a NextTodo backup, or the file is damaged");
});

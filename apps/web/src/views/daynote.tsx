// What calendars write with a day (docs/design/repeat.md#节日和放假): under its number the title of a task
// marked on it (docs/design/tags.md#颜色和日历标记), its festival or solar term, or else its lunar day; in a corner 休 or 班 where the State Council has set a day off or a
// made-up working day. The settings, going with the account (`prefs.ts`), may leave out the marks, and the
// lunar days and solar terms.

import { festival, holiday, dayLabel, shownTerm } from "../domain/holidays";
import { lunarDate, lunarText } from "../domain/lunar";
import { usePrefs } from "../session";
import { tint } from "../ui/tint";
import type { Mark } from "./tags";

/** Whether calendars mark days off and made-up working days; on unless turned off. */
export const useHolidayMarks = () => usePrefs().holidays !== false;

/** What the settings have calendars write with a day: 休 and 班 (`marks`), the lunar days and solar terms. */
export type DayShown = { marks: boolean; lunar: boolean };

export function useDayShown(): DayShown {
  const p = usePrefs();
  return { marks: p.holidays !== false, lunar: p.lunar !== false };
}

/** Under a day's number: the title of a task `mark`ed on it, or its festival, solar term or lunar day; 休
 * or 班 in the corner of the tile, which is positioned. */
export function DayNote({ date, shown, mark }: { date: string; shown: DayShown; mark?: Mark }) {
  const { text, note } = dayLabel(date, shown.lunar);
  const h = shown.marks ? holiday(date) : undefined;
  return (
    <>
      {mark ? <small {...tint("day-note day-title", mark.hex)}>{mark.title}</small> : <small className={note ? "day-note" : undefined}>{text}</small>}
      {h && <i className={`day-mark ${h}`}>{h === "off" ? "休" : "班"}</i>}
    </>
  );
}

/** What a screen reader says after a day's date: `，妈妈生日，农历正月初一，春节，放假`. */
export function daySpoken(date: string, shown: DayShown, mark?: Mark): string {
  const l = shown.lunar && lunarDate(date);
  const h = shown.marks ? holiday(date) : undefined;
  return [mark?.title, l && `农历${lunarText(l)}`, festival(date), shownTerm(date, shown.lunar), h && (h === "off" ? "放假" : "补班")]
    .filter(Boolean)
    .map((s) => `，${s}`)
    .join("");
}

/** After a day's date in a heading: its lunar date, festival and solar term, and 放假 or 补班. */
export function DayNotes({ date, shown }: { date: string; shown: DayShown }) {
  const l = shown.lunar && lunarDate(date);
  const h = shown.marks ? holiday(date) : undefined;
  const notes = [festival(date), shownTerm(date, shown.lunar)].filter(Boolean);
  return (
    <>
      {l && <span className="cal-lunar">农历{lunarText(l)}</span>}
      {notes.length > 0 && <span className="cal-lunar day-note">{notes.join(" ")}</span>}
      {h && <span className={`cal-holiday ${h}`}>{h === "off" ? "放假" : "补班"}</span>}
    </>
  );
}

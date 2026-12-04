// What calendars write with a day (docs/design/repeat.md#节日和放假): under its number the title of a task
// marked on it (docs/design/tags.md#颜色和日历标记), its holiday, festival or solar term, or else its lunar
// day; in a corner 休 or 班 where the region set has a day off or a made-up working day (#其他地区). The
// settings, going with the account (`prefs.ts`), may leave out the region's days, and the lunar days and
// solar terms.

import type { Region } from "../api/types/Region";
import { dayLabel, festival, holidayIn, holidayName, shownTerm } from "../domain/holidays";
import { lunarDate, lunarText } from "../domain/lunar";
import { markedRegionOf } from "../prefs";
import { usePrefs } from "../session";
import { tint } from "../ui/tint";
import type { Mark } from "./tags";
import { tr } from "../i18n";

/** Whose days off calendars mark, unless they mark none. */
export const useMarkedRegion = () => markedRegionOf(usePrefs());

/** What the settings have calendars write with a day: the days off of `region`, and the lunar days and
 * solar terms. */
export type DayShown = { region: Region | undefined; lunar: boolean };

export function useDayShown(): DayShown {
  const p = usePrefs();
  return { region: markedRegionOf(p), lunar: p.lunar !== false };
}

/** A day's holiday where `region` has one, and its festival, solar term and 放假 or 补班, as headings and
 * screen readers say them: one name for a holiday that is the festival too. */
function notes(date: string, { region, lunar }: DayShown) {
  const name = region && holidayName(date, region);
  const f = festival(date);
  const names = [name, f !== name ? f : undefined, shownTerm(date, lunar)].filter((s): s is string => s !== undefined);
  return { names, h: region && holidayIn(date, region) };
}

/** Under a day's number: the title of a task `mark`ed on it, or its holiday, festival, solar term or lunar
 * day; 休 or 班 in the corner of the tile, which is positioned. */
export function DayNote({ date, shown, mark }: { date: string; shown: DayShown; mark?: Mark }) {
  const { text, note } = dayLabel(date, shown.lunar, shown.region);
  const h = shown.region && holidayIn(date, shown.region);
  return (
    <>
      {mark ? <small {...tint("day-note day-title", mark.hex)}>{mark.title}</small> : <small className={note ? "day-note" : undefined}>{text}</small>}
      {h && <i className={`day-mark ${h}`}>{h === "off" ? tr("休") : tr("班")}</i>}
    </>
  );
}

/** What a screen reader says after a day's date: `，妈妈生日，农历正月初一，春节，放假`. */
export function daySpoken(date: string, shown: DayShown, mark?: Mark): string {
  const l = shown.lunar && lunarDate(date);
  const { names, h } = notes(date, shown);
  return [mark?.title, l && tr("农历{{v1}}", { v1: lunarText(l) }), ...names, h && (h === "off" ? tr("放假") : tr("补班"))]
    .filter(Boolean)
    .map((s) => tr("，{{s}}", { s }))
    .join("");
}

/** After a day's date in a heading: its lunar date, holiday, festival and solar term, and 放假 or 补班. */
export function DayNotes({ date, shown }: { date: string; shown: DayShown }) {
  const l = shown.lunar && lunarDate(date);
  const { names, h } = notes(date, shown);
  return (
    <>
      {l && <span className="cal-lunar">{tr("农历{{v1}}", { v1: lunarText(l) })}</span>}
      {names.length > 0 && <span className="cal-lunar day-note">{names.join(" ")}</span>}
      {h && <span className={`cal-holiday ${h}`}>{h === "off" ? tr("放假") : tr("补班")}</span>}
    </>
  );
}

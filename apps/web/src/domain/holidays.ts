// Festivals, solar terms, the days off and made-up working days the State Council sets around public
// holidays (docs/design/repeat.md#节日和放假), and other regions' public holidays (#其他地区): a twin of
// `crates/core/src/holidays.rs`, reading the same tables; both are checked against `fixtures/holidays.json`.

import arrangements from "../../../../crates/core/src/holidays.json";
import regions from "../../../../crates/core/src/regions.json";
import terms from "../../../../crates/core/src/terms.json";
import type { Region } from "../api/types/Region";
import { lunarDate, lunarLabel } from "./lunar";
import { language, tr } from "../i18n";

/** A day the State Council has set: off, or worked to make up for one. */
export type Holiday = "off" | "work";

/** The solar terms in a year, two a month. */
const TERM_NAMES = [
  tr("小寒"), tr("大寒"), tr("立春"), tr("雨水"), tr("惊蛰"), tr("春分"), tr("清明"), tr("谷雨"), tr("立夏"), tr("小满"), tr("芒种"), tr("夏至"), tr("小暑"), tr("大暑"), tr("立秋"), tr("处暑"), tr("白露"), tr("秋分"), tr("寒露"), tr("霜降"), tr("立冬"), tr("小雪"), tr("大雪"), tr("冬至"),
];

const LUNAR_FESTIVALS: Record<string, string> = {
  "1-1": tr("春节"),
  "1-15": tr("元宵节"),
  "5-5": tr("端午节"),
  "7-7": tr("七夕"),
  "8-15": tr("中秋节"),
  "9-9": tr("重阳节"),
  "12-8": tr("腊八节"),
};

const SOLAR_FESTIVALS: Record<string, string> = {
  "01-01": tr("元旦"),
  "03-08": tr("妇女节"),
  "05-01": tr("劳动节"),
  "06-01": tr("儿童节"),
  "09-10": tr("教师节"),
  "10-01": tr("国庆节"),
};

/** The day after `date`, `YYYY-MM-DD`; not through `Date.UTC`, which takes years before 100 for 19xx. */
function dayAfter(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(0);
  t.setUTCFullYear(y, m - 1, d + 1);
  return t.toISOString().slice(0, 10);
}

/** The festival on `date`; of two, the lunar one, which moves from year to year. */
export function festival(date: string): string | undefined {
  const l = lunarDate(date);
  const next = lunarDate(dayAfter(date));
  return (
    (l && !l.leap ? LUNAR_FESTIVALS[`${l.month}-${l.day}`] : undefined) ??
    (next && !next.leap && next.month === 1 && next.day === 1 ? tr("除夕") : undefined) ??
    SOLAR_FESTIVALS[date.slice(5)]
  );
}

/** The solar term on `date`, 1900–2100. */
export function solarTerm(date: string): string | undefined {
  const [y, m, d] = date.split("-").map(Number);
  const days = terms[y - 1900];
  if (!days) return undefined;
  const i = [2 * m - 2, 2 * m - 1].find((i) => Number(days.slice(2 * i, 2 * i + 2)) === d);
  return i === undefined ? undefined : TERM_NAMES[i];
}

/** Each region's holidays but mainland China's, by day: their names in the interface's language, English
 * for one the data has none in (docs/design/repeat.md#其他地区). */
const REGION_DAYS = new Map(Object.entries(regions).map(([code, r]) => [code, new Map(r.days.map(([date, zh, en]) => [date, language === "zh" ? zh : en]))]));

/** The regions there are, in the order the settings list them. */
export const REGIONS: Region[] = ["CN", ...Object.keys(regions)];

const REGION_NAMES = new Map(Object.entries(regions).map(([code, r]) => [code, language === "zh" ? r.name : r.english]));

/** A region's name, as the settings write it: 中国大陆, 香港. */
export const regionName = (region: Region): string => REGION_NAMES.get(region) ?? tr("中国大陆");

/** Whether `date` is a day off in `region`, or, in mainland China, a made-up working day. */
export const holidayIn = (date: string, region: Region): Holiday | undefined =>
  region === "CN" ? holiday(date) : REGION_DAYS.get(region)?.has(date) ? "off" : undefined;

/** The name of the holiday `region` has on `date`; mainland China's are festivals. */
export const holidayName = (date: string, region: Region): string | undefined => REGION_DAYS.get(region)?.get(date);

/** Whether `date` is a day off or a made-up working day, as the State Council has set it. */
export function holiday(date: string): Holiday | undefined {
  for (const a of arrangements) {
    if (a.from <= date && date <= a.to) return "off";
    if (a.work.includes(date)) return "work";
  }
  return undefined;
}

/** The solar term on `date` as calendars write it: with `lunar` off, only 清明, a festival too. */
export function shownTerm(date: string, lunar: boolean): string | undefined {
  const term = solarTerm(date);
  return lunar || term === tr("清明") ? term : undefined;
}

/** What a calendar writes under day `date`: the name of the holiday `region` has on it, its festival or
 * solar term, as a `note`, or else its lunar day (on the 1st, its month); with `lunar` off, only a holiday
 * or festival; nothing outside the tables. */
export function dayLabel(date: string, lunar: boolean, region: Region | undefined): { text: string; note: boolean } {
  const note = (region && holidayName(date, region)) ?? festival(date) ?? shownTerm(date, lunar);
  return note ? { text: note, note: true } : { text: lunar ? lunarLabel(date) : "", note: false };
}

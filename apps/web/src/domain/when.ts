// A due written in a title, as “明天下午 3 点” or “fri 3pm” (docs/design/dates.md#写在标题里的时间).

import type { WeekStart } from "../api/types/WeekStart";
import { type Now, before } from "./board";
import { day, isoDate } from "./dates";
import type { Span } from "./text";

/** A due written in a text, and the day and time it means. */
export interface Written extends Span {
  date: string;
  time?: string;
}

type Period = "am" | "noon" | "pm";

const PERIODS: Record<string, Period> = { 上午: "am", 早上: "am", 中午: "noon", 下午: "pm", 晚上: "pm" };
const ZH_DAYS: Record<string, [number, Period?]> = { 今天: [0], 明天: [1], 后天: [2], 大后天: [3], 今晚: [0, "pm"], 明早: [1, "am"], 明晚: [1, "pm"] };
const EN_WEEK: Record<string, number> = {
  sunday: 0,
  monday: 1,
  mon: 1,
  tuesday: 2,
  tues: 2,
  tue: 2,
  wednesday: 3,
  wed: 3,
  thursday: 4,
  thurs: 4,
  thur: 4,
  thu: 4,
  friday: 5,
  fri: 5,
  saturday: 6,
};

const ZH_DAY = /大后天|后天|明天|今天|今晚|明早|明晚/y;
const ZH_WEEK = /(下|这|本)?(?:周|星期|礼拜)([一二三四五六日天])/y;
const MONTH_DAY = /(\d{1,2})(?:\s*月\s*(\d{1,2})\s*[日号]|\/(\d{1,2})(?![\d/]))/y;
// Not 3 号楼, 2 号线 and the like.
const DAY_OF = /(\d{1,2})\s*号(?![楼线店门院馆厅房室位床台车机码字球窗口])/y;
const EN_DAY = new RegExp(`(today|tomorrow)|(?:(next)\\s+)?(${Object.keys(EN_WEEK).join("|")})`, "iy");
const JOIN = /\s*(?:at\s+)?/iy;
const PERIOD = /(上午|早上|中午|下午|晚上)\s*/y;
const AFTER_PERIOD = /(?:上午|早上|中午|下午|晚上)\s*$/;
const EN_TIME = /(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?/iy;
const ZH_TIME = /(\d{1,2})(?:[:：](\d{2})|\s*点(?:\s*(半)|\s*(\d{1,2})\s*分|(\d{2}))?)/y;

/** Where `re` matches `text` at `i`, and where that ends. */
function at(re: RegExp, text: string, i: number): [RegExpExecArray, number] | null {
  re.lastIndex = i;
  const m = re.exec(text);
  return m && [m, re.lastIndex];
}

/** Whether `c`, beside an English word, sets it apart: none, a blank or a stop, but not the apostrophe
 * of “today's”. */
const apart = (c: string | undefined) => c === undefined || (/[\s\p{P}\p{S}]/u.test(c) && !"'’".includes(c));
/** The character before `i` in `text`, and the one at `i`: whole, should one be outside the BMP, as an
 * emoji is. */
const prevChar = (text: string, i: number) => (i >= 2 && text.codePointAt(i - 2)! > 0xffff ? text.slice(i - 2, i) : text[i - 1]);
const nextChar = (text: string, i: number) => {
  const c = text.codePointAt(i);
  return c === undefined ? undefined : String.fromCodePoint(c);
};
const pad = (n: number) => String(n).padStart(2, "0");
const plus = (d: Date, days: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);

/** The day of the week `wd` still to come, today the first; the following week's if `next`. */
function weekday(today: Date, wd: number, next: boolean, weekStart: WeekStart) {
  if (!next) return plus(today, (wd - today.getDay() + 7) % 7);
  const first = weekStart === "sunday" ? 0 : 1;
  const following = plus(today, 7 - ((today.getDay() - first + 7) % 7));
  return plus(following, (wd - first + 7) % 7);
}

/** The first of `dates` there is, and is not over by `today`. */
const soonest = (today: Date, dates: [Date, number][]) => dates.find(([d, n]) => d.getDate() === n && d >= today)?.[0] ?? null;

/** The day written at `i` in `text`, where it ends, and the part of the day it says, as 今晚 does. */
function dayAt(text: string, i: number, today: Date, weekStart: WeekStart): { date: Date; to: number; period?: Period } | null {
  const prev = prevChar(text, i);
  const zh = at(ZH_DAY, text, i);
  if (zh) {
    const [n, period] = ZH_DAYS[zh[0][0]];
    return { date: plus(today, n), to: zh[1], period };
  }
  const week = at(ZH_WEEK, text, i);
  if (week) {
    // 每周五 repeats, 上周五 is gone.
    if (!week[0][1] && (prev === "每" || prev === "上")) return null;
    const wd = "日一二三四五六天".indexOf(week[0][2]) % 7;
    return { date: weekday(today, wd, week[0][1] === "下", weekStart), to: week[1] };
  }
  // Not part of a date of another kind, as 2025年12月25日, nor of one that is none, as 2月30号.
  const inDate = /[\d/年月]/.test(text.slice(0, i).trimEnd().slice(-1));
  const md = !inDate && at(MONTH_DAY, text, i);
  if (md) {
    const [m, d] = [Number(md[0][1]) - 1, Number(md[0][2] ?? md[0][3])];
    const date = soonest(today, [today.getFullYear(), today.getFullYear() + 1].map((y) => [new Date(y, m, d), d]));
    // Not 13月, which would be January.
    return date && date.getMonth() === m ? { date, to: md[1] } : null;
  }
  const of = !inDate && at(DAY_OF, text, i);
  if (of) {
    const d = Number(of[0][1]);
    const date = soonest(today, [0, 1].map((n) => [new Date(today.getFullYear(), today.getMonth() + n, d), d]));
    return date && { date, to: of[1] };
  }
  if (!apart(prev)) return null;
  const en = at(EN_DAY, text, i);
  if (!en || !apart(nextChar(text, en[1]))) return null;
  const [, word, next, wd] = en[0].map((s) => s?.toLowerCase());
  return { date: word ? plus(today, word === "today" ? 0 : 1) : weekday(today, EN_WEEK[wd], next !== undefined, weekStart), to: en[1] };
}

/** `h:m`, in the part of the day `period`, as `HH:MM`; none if it is no time of it. */
function clock(h: number, m: number, period?: Period): string | null {
  if (period === "pm" && h >= 1 && h <= 11) h += 12;
  else if (period === "noon" && h === 1) h = 13;
  else if (period === "noon" && h !== 11 && h !== 12) return null;
  else if (period === "am" && h > 12) return null;
  return h <= 23 && m <= 59 ? `${pad(h)}:${pad(m)}` : null;
}

/** The time written at `i` in `text`, in the part of the day `implied` if it does not say, and where it
 * ends. */
function timeAt(text: string, i: number, implied?: Period): { time: string; to: number } | null {
  const p = at(PERIOD, text, i);
  const period = p ? PERIODS[p[0][1]] : implied;
  const j = p ? p[1] : i;
  // Not the 3 of 13 点, nor of 中午3点, which is no time, nor 第3点, which is a point made.
  if (/[\p{N}A-Za-z]/u.test(text[j - 1] ?? "") || (!p && AFTER_PERIOD.test(text.slice(0, j))) || text.slice(0, j).trimEnd().endsWith("第")) return null;
  const en = at(EN_TIME, text, j);
  if (en && apart(nextChar(text, en[1]))) {
    const h = Number(en[0][1]);
    if (h < 1 || h > 12) return null;
    const time = clock((h % 12) + (en[0][3].toLowerCase() === "p" ? 12 : 0), Number(en[0][2] ?? 0));
    return time === null ? null : { time, to: en[1] };
  }
  const zh = at(ZH_TIME, text, j);
  if (!zh || /[\d:：]/.test(text[zh[1]] ?? "")) return null;
  const [, h, colon, half, mins, mm] = zh[0];
  const time = clock(Number(h), half ? 30 : Number(colon ?? mins ?? mm ?? 0), period);
  return time === null ? null : { time, to: zh[1] };
}

/** The first due written in `text` `now`, but those written as one of `plain`, which are left as words, and
 * those in what is `taken`: tags and folders written there. */
export function findDue(text: string, now: Now, weekStart: WeekStart, plain: readonly string[] = [], taken: readonly Span[] = []): Written | null {
  const today = day(now.today);
  for (let i = 0; i < text.length; i++) {
    if (taken.some((s) => i >= s.from && i < s.to)) continue;
    const d = dayAt(text, i, today, weekStart);
    const t = timeAt(text, d ? at(JOIN, text, d.to)![1] : i, d?.period);
    const w: Written | null = d
      ? { from: i, to: t?.to ?? d.to, date: isoDate(d.date), ...(t && { time: t.time }) }
      : t && { from: i, to: t.to, date: isoDate(before(now, now.today, t.time) ? today : plus(today, 1)), time: t.time };
    if (!w || taken.some((s) => w.from < s.to && s.from < w.to)) continue;
    if (!plain.includes(text.slice(w.from, w.to))) return w;
    i = w.to - 1;
  }
  return null;
}

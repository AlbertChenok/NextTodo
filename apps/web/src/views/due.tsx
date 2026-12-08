// The due date panel: a month to pick the day in, and rows for the time and repeat; and the start's.

import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, ChevronsUpDown } from "lucide-react";
import { Popover } from "radix-ui";
import { type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Due } from "../api/types/Due";
import type { DueAfter } from "../api/types/DueAfter";
import type { Region } from "../api/types/Region";
import type { Remind } from "../api/types/Remind";
import type { RemindAt } from "../api/types/RemindAt";
import type { Repeat } from "../api/types/Repeat";
import type { RepeatFrom } from "../api/types/RepeatFrom";
import type { RepeatUnit } from "../api/types/RepeatUnit";
import { MAX_REMINDERS, day, formatDue, inOrder, isoDate, monthDay, monthGrid, monthName, monthTitle, nextFive, nthWeekdayCircle, nthWeekdayLong, parseTime, startLabel, upperFirst, weekdays, yearTitle } from "../domain/dates";
import { dayName, lunarDate, lunarText } from "../domain/lunar";
import { WORKDAYS, daysBefore, firstPicked, legalLabel, nextDue, plus, repeatLabel, usual } from "../domain/repeat";
import { defaultReminders } from "../remind-settings";
import { useView, useWeekStart } from "../session";
import { useBack } from "../ui/back";
import { Seg, Select, Stepper, Switch } from "../ui/controls";
import { Modal, RootContext, SafeAreaContext, Tip, useFeedback } from "../ui/feedback";
import { useNow } from "../ui/hooks";
import { Icon } from "../ui/icons";
import { composing } from "../ui/keys";
import { useSwipeTurn } from "../ui/swipe";
import { DayNote, daySpoken, useDayShown, useMarkedRegion } from "./daynote";
import { ReminderRow } from "./remind";
import { tr } from "../i18n";

/** The units of a repeat every `n` of them. */
/** What the due date panel sets for a task being added: its due, and its reminders of every kind. */
export type AddedDue = { due: Due | null; start_reminders: Remind[]; remind_at: RemindAt[] };

const units = (n: number): [RepeatUnit, string][] => [
  ["day", tr("天", { count: n })],
  ["week", tr("周", { count: n })],
  ["month", tr("个月", { count: n })],
];

/** Sets or clears the due date, its time and how it repeats; a task `endedAs` “已完成” or “已放弃”
 * doesn't repeat. Not before the task's `start`, at `startTime`. Or the due date some days after the
 * task's prerequisites are done, `dueAfter`, of which `due` is then the date given once they were
 * (docs/design/dates.md#前置完成后的截止). Its reminders by the due date keep, those so long before going with
 * the time; a task given one now gets this device's defaults, unless with the `others` it has, by the
 * start and at times of their own, that would be too many (docs/design/dates.md#提醒). For a task being
 * `adding`, from the quick add bar, its reminders of every kind are set here too, and it opens on the
 * day and time picked in the calendar (docs/ui/dialogs.md). */
/** Whether two repeats go by the same rule, wherever this time was moved. */
const sameRule = (a: Repeat, b: Repeat) =>
  a.every === b.every &&
  a.unit === b.unit &&
  a.from === b.from &&
  a.days?.join() === b.days?.join() &&
  !a.lunar === !b.lunar &&
  !a.legal === !b.legal &&
  a.region === b.region &&
  a.until === b.until;

export function DueEditor({
  due,
  dueAfter,
  start,
  startTime,
  endedAs,
  others,
  onClose,
  ...saving
}: {
  due: Due | null;
  dueAfter?: DueAfter;
  start: string | null;
  startTime?: string;
  endedAs: string | null;
  others: number;
  onClose(): void;
} & (
  | { adding?: undefined; onSave(change: { due: Due | null } | { due_after: DueAfter }): void }
  | { adding: { day?: string; time?: string; start_reminders: Remind[]; remind_at: RemindAt[] }; onSave(set: AddedDue): void }
)) {
  const { adding } = saving;
  const now = useNow();
  const { choose } = useFeedback();
  const [date, setDate] = useState(() => {
    const today = isoDate(new Date());
    return due?.date ?? adding?.day ?? (start && start > today ? start : today);
  });
  const [after, setAfter] = useState(dueAfter !== undefined);
  const [afterDays, setAfterDays] = useState(dueAfter?.days ?? 7);
  const timing = dueAfter ?? due;
  // The calendar's time for one being added only while it has no due: one set without a time keeps none.
  const [time, setTime] = useState(timing ? (timing.time ?? "") : (adding?.time ?? ""));
  const defaults = defaultReminders(useView().board);
  const given = (t: string) => {
    const list: Remind[] = t ? defaults.timed : defaults.dated;
    return inOrder(list, t || undefined);
  };
  // Adding, by the due date this device's defaults for one with a time or without, as the time comes and
  // goes, until changed by hand: as they were, should they be other than those.
  const [reminding, setReminding] = useState(() => ({
    due: due ? (due.reminders ?? []) : given(time),
    start: adding?.start_reminders ?? [],
    at: adding?.remind_at ?? [],
    own: !!due && JSON.stringify(due.reminders ?? []) !== JSON.stringify(given(due.time ?? "")),
  }));
  const changeTime = (t: string) => {
    if (!reminding.own && !t !== !time) setReminding({ ...reminding, due: given(t) });
    setTime(t);
  };
  const was = due?.repeat;
  // One of the units, every one of them; a year, every 12 months; or every so many of a unit.
  const [kind, setKind] = useState<RepeatUnit | "year" | "custom" | "off">(
    !was ? "off" : was.every === 1 ? was.unit : was.every === 12 && was.unit === "month" && (!was.days || was.lunar) ? "year" : "custom",
  );
  const [every, setEvery] = useState(was?.every ?? 2);
  const [unit, setUnit] = useState<RepeatUnit>(was?.unit ?? "day");
  const [from, setFrom] = useState<RepeatFrom>(was?.from ?? "due");
  // A weekly repeat's days of the week, or a monthly one's of the month; null for a plain one, on the
  // due date's day whichever it is moved to. One by the lunar calendar has them always, by default the
  // due date's lunar day.
  const [days, setDays] = useState(was?.days ?? null);
  const [lunar, setLunar] = useState(was?.lunar ?? false);
  // Every statutory working day: weekly, Monday to Friday, by the days off of a region, the one the task
  // has, or once it is picked, the one the settings have (docs/design/repeat.md#其他地区).
  const [legal, setLegal] = useState<Region | null>(was?.legal ? (was.region ?? "CN") : null);
  // The last day it falls on, or none: on and on.
  const [until, setUntil] = useState(was?.until ?? null);
  const on = kind === "custom" ? unit : kind;
  const monthly = on === "month" || on === "year";
  const lunarDay = lunarDate(date);
  const dayOf = (d: string) => (lunar ? (lunarDate(d)?.day ?? 1) : on === "week" ? ((day(d).getDay() + 6) % 7) + 1 : day(d).getDate());
  const picked = lunar ? (days ?? [dayOf(date)]) : (on === "week" || on === "month") && days ? days : undefined;
  const repeat: Repeat | null =
    kind === "off"
      ? null
      : {
          ...(kind === "custom" ? { every, unit } : kind === "year" ? { every: 12, unit: "month" } : { every: 1, unit: kind }),
          from,
          ...(picked && { days: picked }),
          ...(lunar && { lunar }),
          ...(legal && { legal: true, ...(legal !== "CN" && { region: legal }) }),
          ...(until && { until }),
        };
  // The day the repeat goes by: the one this time was moved from, while the date and the rule are as they were.
  const ruled = due && was && repeat && date === due.date && sameRule(repeat, was) ? usual(due) : date;
  const shownDays = days ?? [dayOf(ruled)];
  const pick = (picked: number[], weekly: boolean) => {
    setDays(picked);
    setDate(firstPicked(date, weekly, picked) ?? date);
  };
  // Days picked are a menu item of their own, named by them as 每个工作日 is: picking any other item is
  // then a change, all the menu reports, and starts over without them.
  const workdays = repeat?.every === 1 && repeat.unit === "week" && repeat.days?.join() === WORKDAYS.join();
  const named = repeat?.days && !workdays ? repeatLabel(repeat, ruled) : null;
  const menu = legal ? "legal" : workdays ? "workdays" : named ? "days" : kind;
  // Offered where the days off are marked, or kept as the task has it (docs/design/repeat.md#节日和放假).
  const marked = useMarkedRegion();
  const legalRegion = legal ?? marked;
  // Said once saving is tried, until it is put right.
  const [tried, setTried] = useState(false);
  const early = Boolean(startTime && time && (after ? afterDays === 0 : date === start) && time < startTime);
  // Moved past the last day it repeats on.
  const ended = Boolean(repeat?.until && repeat.until < date);
  // By the lunar calendar, outside its table.
  const unlisted = lunar && !lunarDay;
  // The repeat as it is to be saved: the same as before, moved to another day this time only, should
  // that be asked for (docs/design/repeat.md#重复); null when not answered.
  const moving = async (r: Repeat): Promise<Repeat | null> => {
    if (!due || !was || r.from !== "due" || !sameRule(r, was)) return r;
    if (date === due.date) return was.moved_from ? { ...r, moved_from: was.moved_from } : r;
    const from = usual(due);
    const once = from === date ? r : { ...r, moved_from: from };
    const today = isoDate(new Date());
    const [onceNext, allNext] = [nextDue(once, date, today), nextDue(r, date, today)];
    if (onceNext === allNext) return r;
    const then = (next: string | null) => (next ? tr("下一次在{{v1}}", { v1: formatDue({ date: next }, now) }) : tr("这是最后一次"));
    const chosen = await choose({
      title: tr("只改这一次吗？"),
      body: tr("只改这一次，{{v1}}；以后都改，{{v2}}。", { v1: then(onceNext), v2: then(allNext) }),
      options: [tr("只改这一次"), tr("以后都改")],
    });
    return chosen === null ? null : chosen === 0 ? once : r;
  };
  const save = async () => {
    if (early || ended || unlisted) return setTried(true);
    if (saving.adding) {
      const reminders = inOrder(reminding.due, time || undefined);
      saving.onSave({
        due: { date, ...(time && { time }), ...(reminders.length && { reminders }), ...(repeat && { repeat }) },
        start_reminders: reminding.start,
        remind_at: reminding.at,
      });
      return onClose();
    }
    const fresh = time ? defaults.timed : defaults.dated;
    const reminders = inOrder(timing ? (timing.reminders ?? []) : fresh.length + others > MAX_REMINDERS ? [] : fresh, time || undefined);
    const timed = { ...(time && { time }), ...(reminders.length && { reminders }) };
    if (after) saving.onSave({ due_after: { days: afterDays, ...timed } });
    else {
      const saved = repeat ? await moving(repeat) : undefined;
      if (saved === null) return;
      saving.onSave({ due: { date, ...timed, ...(saved && { repeat: saved }) } });
    }
    onClose();
  };
  return (
    <Modal
      title={tr("截止时间")}
      onClose={onClose}
      footer={
        <>
          {tried && (early || ended || unlisted) && (
            <p className="form-error" role="alert">
              {early ? tr("截止不能早于开始") : ended ? tr("重复到不能早于截止") : tr("按农历重复的截止日期应在 1900 年 1 月 31 日到 2101 年 1 月 28 日之间")}
            </p>
          )}
          {saving.adding ? (
            <button className="text-btn danger-text" onClick={() => (saving.onSave({ due: null, start_reminders: [], remind_at: [] }), onClose())}>
              {tr("清除")}
            </button>
          ) : (
            timing && (
              <button className="text-btn danger-text" onClick={() => (saving.onSave({ due: null }), onClose())}>
                {tr("清除截止时间")}
              </button>
            )
          )}
          <button className="filled-btn" onClick={save}>
            {adding ? tr("确定") : tr("保存")}
          </button>
        </>
      }
    >
      {!adding && (
        <>
          <div className="due-mode">
            <Seg<"date" | "after">
              label={tr("截止方式")}
              items={[
                ["date", tr("按日期")],
                ["after", tr("前置完成后")],
              ]}
              value={after ? "after" : "date"}
              disabled={repeat ? ["after"] : undefined}
              onChange={(m) => setAfter(m === "after")}
            />
          </div>
          {repeat && <p className="group-note">{tr("重复的事项按日期算截止")}</p>}
        </>
      )}
      {after ? (
        <>
          <div className="group settings">
            <Controls name={tr("几天内")}>
              <Stepper label={tr("几天内")} min={0} max={365} value={afterDays} onChange={setAfterDays} />
            </Controls>
          </div>
          <p className="group-note">
            {tr("前置都完成的那天起算，0 是当天")}
            {dueAfter && due && (
              <>
                <br />
                {tr("已定下：{{v1}}", { v1: formatDue({ date: due.date }, now) })}
              </>
            )}
          </p>
        </>
      ) : (
        <Calendar value={date} min={start ?? undefined} onChange={setDate} />
      )}
      <div className="group settings">
        <TimeRow value={time} extra={timing?.time} min={(after ? afterDays === 0 : date === start) ? startTime : undefined} onChange={changeTime} optional />
        {adding && (
          <ReminderRow
            task={{ due: { date, ...(time && { time }), reminders: reminding.due }, start, start_time: startTime, start_reminders: reminding.start, remind_at: reminding.at }}
            now={now}
            bare
            update={(f) =>
              setReminding({
                due: f.due === undefined ? reminding.due : (f.due?.reminders ?? []),
                start: f.start_reminders ?? reminding.start,
                at: f.remind_at ?? reminding.at,
                own: true,
              })
            }
          />
        )}
        {!after && <Select<typeof menu>
          label={tr("重复")}
          look="row"
          items={[
            ["off", endedAs ? tr("{{endedAs}}的事项不能重复", { endedAs }) : tr("不重复")],
            ["day", tr("每天")],
            ["workdays", tr("每个工作日")],
            ...(legalRegion ? [["legal", legalLabel(legalRegion)] satisfies [typeof menu, string]] : []),
            ["week", tr("每周")],
            ...(named ? [["days", named] satisfies [typeof menu, string]] : []),
            ["month", tr("每月")],
            ["year", tr("每年")],
            ["custom", tr("自定义")],
          ]}
          value={menu}
          disabled={endedAs !== null}
          onChange={(k) => {
            // For the type: "days" is listed only while it is the value, which isn't picked anew.
            if (k === "days") return;
            setKind(k === "workdays" || k === "legal" ? "week" : k);
            if (k === "workdays") pick(WORKDAYS, true);
            else setDays(k === "legal" ? WORKDAYS : null);
            setLunar(false);
            setLegal(k === "legal" ? (legalRegion ?? null) : null);
          }}
        />}
        {kind === "custom" && (
          <Controls name={tr("间隔")}>
            <Stepper label={tr("间隔数")} min={1} value={every} max={365} onChange={setEvery} />
            <Seg<RepeatUnit>
              label={tr("间隔单位")}
              small
              items={units(every)}
              value={unit}
              onChange={(u) => {
                setUnit(u);
                setDays(null);
                setLunar(false);
              }}
            />
          </Controls>
        )}
        {on === "week" && !legal && (
          <Controls name={tr("周几")}>
            <Days label={tr("周几")} texts={WEEKDAYS.map(nthWeekdayCircle)} name={(_, i) => nthWeekdayLong(i)} value={shownDays} onChange={(d) => pick(d, true)} />
          </Controls>
        )}
        {monthly && (
          <Switch
            label={tr("按农历")}
            sub={lunarDay ? tr("截止日期是农历{{v1}}", { v1: lunarText(lunarDay) }) : tr("截止日期不在农历的范围里")}
            on={lunar}
            onChange={(to) => {
              setLunar(to);
              setDays(null);
            }}
          />
        )}
        {lunar ? (
          <Controls name={tr("几号")}>
            <Days label={tr("几号")} lunar texts={LUNAR_DAYS} name={(t) => t} value={shownDays} onChange={setDays} />
          </Controls>
        ) : (
          on === "month" && (
            <Controls name={tr("几号")}>
              <Days label={tr("几号")} texts={MONTHDAYS} name={(t) => tr("{{t}} 号", { t })} value={shownDays} onChange={(d) => pick(d, false)} />
            </Controls>
          )
        )}
        {repeat && (
          <Controls name={tr("下一次从")}>
            <Seg<RepeatFrom>
              label={tr("下一次从")}
              small
              items={[
                ["due", tr("截止日期算")],
                ["done", tr("完成那天算")],
              ]}
              value={from}
              onChange={setFrom}
            />
          </Controls>
        )}
        {repeat && <UntilRow value={until} min={date} onChange={setUntil} />}
      </div>
    </Modal>
  );
}

const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];
const monthOf = (d: Date) => ({ year: d.getFullYear(), month: d.getMonth() });
/** How many days each arrow key moves a calendar's day by. */
export const ARROWS = new Map([
  ["ArrowLeft", -1],
  ["ArrowRight", 1],
  ["ArrowUp", -7],
  ["ArrowDown", 7],
]);

/** The longest a start is counted back from the due date. */
const MAX_AHEAD = 365;

/** Sets when a task starts, a day and maybe a time, not after it is `due`; or clears it. The day is
 * picked, or counted back from the due date, as a repeating one opens: its start is kept as far before
 * it each time (docs/design/dates.md#开始时间). Due some days after its prerequisites (`dueAfter`), it counts
 * from a later start, so that only a time on the day itself, 0 days after, may be too late. */
export function StartEditor({
  start,
  time: was,
  due,
  dueAfter,
  onSave,
  onClose,
}: {
  start: string | null;
  time?: string;
  due: Due | null;
  dueAfter?: DueAfter;
  onSave(start: { date: string; time?: string } | null): void;
  onClose(): void;
}) {
  const now = useNow();
  const bound = dueAfter ? null : due;
  const [date, setDate] = useState(() => {
    const today = isoDate(new Date());
    return start ?? (bound && bound.date < today ? bound.date : today);
  });
  // How many days before the due date, while counting back from it: as a repeating task's opens, unless
  // its start is further back than that counts.
  const [ahead, setAhead] = useState<number | null>(() => {
    const back = bound?.repeat ? (start ? daysBefore(start, bound.date) : 0) : -1;
    return back >= 0 && back <= MAX_AHEAD ? back : null;
  });
  // No longer due on a date, changed in another window say, it is the day picked again.
  const counting = bound !== null && ahead !== null;
  const startDay = counting ? plus(bound.date, -ahead) : date;
  const [time, setTime] = useState(was ?? "");
  // Said once saving is tried, until it is put right.
  const [tried, setTried] = useState(false);
  const latest = dueAfter?.days === 0 ? dueAfter.time : startDay === bound?.date ? bound.time : undefined;
  const late = Boolean(latest && time && time > latest) || (bound !== null && startDay > bound.date);
  const save = () => {
    if (late) return setTried(true);
    onSave({ date: startDay, ...(time && { time }) });
    onClose();
  };
  return (
    <Modal
      title={tr("开始时间")}
      onClose={onClose}
      footer={
        <>
          {tried && late && (
            <p className="form-error" role="alert">
              {tr("开始不能晚于截止")}
            </p>
          )}
          {start && (
            <button className="text-btn danger-text" onClick={() => (onSave(null), onClose())}>
              {tr("清除开始时间")}
            </button>
          )}
          <button className="filled-btn" onClick={save}>
            {tr("保存")}
          </button>
        </>
      }
    >
      <p className="group-note">{tr("开始之前不在“接下来”和小组件里显示")}</p>
      {bound && (
        <div className="due-mode">
          <Seg<"date" | "before">
            label={tr("开始方式")}
            items={[
              ["date", tr("按日期")],
              ["before", tr("截止前")],
            ]}
            value={counting ? "before" : "date"}
            // The same day, the other way.
            onChange={(m) => (m === "before" ? setAhead(Math.min(Math.max(daysBefore(date, bound.date), 0), MAX_AHEAD)) : (setDate(startDay), setAhead(null)))}
          />
        </div>
      )}
      {!counting ? (
        // A day picked is the start, whatever becomes of the due date meanwhile.
        <Calendar value={date} max={bound?.date} onChange={(d) => (setDate(d), setAhead(null))} />
      ) : (
        <>
          <div className="group settings">
            <Controls name={tr("提前几天")}>
              <Stepper label={tr("提前几天")} min={0} max={MAX_AHEAD} value={ahead} onChange={setAhead} />
            </Controls>
          </div>
          <p className="group-note">{ahead === 0 ? tr("截止当天开始") : upperFirst(startLabel(startDay, undefined, now))}</p>
        </>
      )}
      <div className="group settings">
        <TimeRow value={time} extra={was} max={latest} onChange={setTime} optional />
      </div>
    </Modal>
  );
}

/** A month of days, Monday first, to pick `value` from, if any, between `min` and `max`; the days
 * around it in the six weeks shown are there to pick too. With no day picked, the month of `min`, or
 * this month, is shown. `onPicked` is told of a day clicked, not of one moved to with the arrow keys.
 * The month and year above open the year's months instead, to go far quickly (docs/ui/dialogs.md). */
export function Calendar({
  value,
  min,
  max,
  onChange,
  onPicked,
}: {
  value: string;
  min?: string;
  max?: string;
  onChange(date: string): void;
  onPicked?(date: string): void;
}) {
  const today = isoDate(useNow());
  const noted = useDayShown();
  const [shown, setShown] = useState(() => monthOf(day(value || (min && min > today ? min : today))));
  // Changed from outside, as the repeat's days move it, the day picked is shown too.
  const [was, setWas] = useState(value);
  if (value !== was) {
    setWas(value);
    if (value) setShown(monthOf(day(value)));
  }
  const [months, setMonths] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const out = (iso: string) => (min !== undefined && iso < min) || (max !== undefined && iso > max);
  const start = useWeekStart();
  const weeks = monthGrid(shown.year, shown.month, start);
  // Tab comes to the day picked, or with none there to the first of the month that can be.
  const tabStop =
    weeks.some((d) => isoDate(d) === value) && !out(value) ? value : isoDate(weeks.find((d) => d.getMonth() === shown.month && !out(isoDate(d))) ?? new Date(shown.year, shown.month, 1));
  const pick = (d: Date) => {
    onChange(isoDate(d));
    setShown(monthOf(d));
  };
  const { el: grid, step, handlers } = useSwipeTurn((by) => setShown(monthOf(new Date(shown.year + (months ? by : 0), shown.month + (months ? 0 : by)))));
  const move = (e: React.KeyboardEvent, from: Date) => {
    const by = ARROWS.get(e.key);
    if (by === undefined) return;
    e.preventDefault();
    const to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + by);
    if (out(isoDate(to))) return;
    // Shown at once, in its month, to take the focus.
    flushSync(() => pick(to));
    grid.current!.querySelector<HTMLElement>(`[data-date="${isoDate(to)}"]`)!.focus();
  };
  const toDays = (month: number) => {
    flushSync(() => {
      setShown({ year: shown.year, month });
      setMonths(false);
    });
    grid.current!.querySelector<HTMLElement>('[tabindex="0"]')!.focus();
  };
  useBack("dialog", months ? () => setMonths(false) : null);
  useEffect(() => {
    if (!months) return;
    // Back to the days, before the dialog, which hears it on the document, closes; not when in what
    // is over it, a time picker or another month.
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !root.current!.contains(e.target as Node)) return;
      e.preventDefault();
      e.stopPropagation();
      setMonths(false);
    };
    addEventListener("keydown", key, true);
    return () => removeEventListener("keydown", key, true);
  }, [months]);
  const month = (m: number) => `${shown.year}-${pad(m + 1)}`;
  return (
    <div className="group cal" ref={root}>
      <div className="cal-head">
        <button type="button" className="cal-title" aria-expanded={months} onClick={() => setMonths(!months)}>
          <span aria-live="polite">{months ? yearTitle(shown.year) : monthTitle(shown.year, shown.month)}</span>
          <Icon of={months ? ChevronUp : ChevronDown} size={16} />
        </button>
        <Tip label={months ? tr("上一年") : tr("上个月")}>
          <button className="icon-btn sm" onClick={() => step(-1, -grid.current!.offsetWidth / 4)}>
            <Icon of={ChevronLeft} size={18} />
          </button>
        </Tip>
        <Tip label={months ? tr("下一年") : tr("下个月")}>
          <button className="icon-btn sm" onClick={() => step(1, grid.current!.offsetWidth / 4)}>
            <Icon of={ChevronRight} size={18} />
          </button>
        </Tip>
      </div>
      {months ? (
        <div className="cal-months cal-swipe" ref={grid} {...handlers}>
          {Array.from({ length: 12 }, (_, m) => (
            <button
              key={m}
              aria-pressed={value.slice(0, 7) === month(m)}
              aria-current={today.slice(0, 7) === month(m) ? "date" : undefined}
              disabled={(min !== undefined && isoDate(new Date(shown.year, m + 1, 0)) < min) || (max !== undefined && `${month(m)}-01` > max)}
              onClick={() => toDays(m)}
            >
              <span>{monthName(m)}</span>
            </button>
          ))}
        </div>
      ) : (
        <>
          <div className="cal-week" aria-hidden>
            {[...weekdays(start)].map((w) => (
              <span key={w}>{w}</span>
            ))}
          </div>
          <div className="cal-days cal-swipe" ref={grid} {...handlers}>
            {weeks.map((d) => {
              const iso = isoDate(d);
              return (
                <button
                  key={iso}
                  data-date={iso}
                  className={d.getMonth() === shown.month ? undefined : "out"}
                  tabIndex={iso === tabStop ? 0 : -1}
                  aria-pressed={iso === value}
                  aria-current={iso === today ? "date" : undefined}
                  disabled={out(iso)}
                  aria-label={`${monthDay(d)}${daySpoken(iso, noted)}`}
                  onClick={() => (pick(d), onPicked?.(iso))}
                  onKeyDown={(e) => move(e, d)}
                >
                  <span>
                    {d.getDate()}
                    <DayNote date={iso} shown={noted} />
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const FIVES = Array.from({ length: 12 }, (_, i) => i * 5);

/** The time of day, `HH:MM`: typed, or the hour, then the minute, every 5, from two columns. The
 * minutes of `extra`, the time it was, and of the time now are there to pick too. `optional`, it can
 * be none, "": opened then, it starts at the next five minutes, not before `min` nor after `max`, to take
 * as it is or change. */
export function TimeRow({
  label = tr("时间"),
  value,
  extra,
  optional = false,
  min,
  max,
  onChange,
}: {
  label?: string;
  value: string;
  extra?: string;
  optional?: boolean;
  min?: string;
  max?: string;
  onChange(time: string): void;
}) {
  const root = useContext(RootContext);
  const safe = useContext(SafeAreaContext);
  const [open, setOpen] = useState(false);
  useBack("dialog", open ? () => setOpen(false) : null);
  const hours = useRef<HTMLDivElement>(null);
  const mins = useRef<HTMLDivElement>(null);
  const hour = value ? Number(value.slice(0, 2)) : null;
  const minute = value ? Number(value.slice(3)) : null;
  const minutes = [...new Set([...FIVES, ...[extra, value].filter((t) => t).map((t) => Number(t!.slice(3)))])].sort((a, b) => a - b);
  // Picked from the columns, what was typed is no longer the time: the field starts afresh.
  const [picks, setPicks] = useState(0);
  const pick = (time: string) => (onChange(time), setPicks((n) => n + 1));
  // Each column at what is picked, the hours at `h` if none is.
  const scroll = (h: number) => {
    const centre = (col: HTMLElement, el: HTMLElement) => (col.scrollTop = el.offsetTop - (col.clientHeight - el.offsetHeight) / 2);
    const at = hours.current!.querySelectorAll("button")[h];
    centre(hours.current!, at);
    const m = mins.current!.querySelector<HTMLElement>(".on");
    if (m) centre(mins.current!, m);
    return at;
  };
  const show = (e: Event) => {
    e.preventDefault();
    scroll(hour!).focus({ preventScroll: true });
  };
  // Typed, the columns show it at once: its minute may be a new one.
  const typed = (time: string) => {
    flushSync(() => onChange(time));
    scroll(Number(time.slice(0, 2)));
  };
  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        // In the same render as opening, so that `show` finds the hour picked to focus.
        if (o && !value) {
          const next = nextFive(new Date());
          onChange(min && next < min ? min : max && next > max ? max : next);
        }
        setOpen(o);
      }}
      modal
    >
      <Popover.Trigger className="row pick">
        <div className="row-inner">
          {label}
          <span className="row-value">{value || tr("不设时间")}</span>
          <Icon of={ChevronsUpDown} size={16} />
        </div>
      </Popover.Trigger>
      <Popover.Portal container={root}>
        <Popover.Content className="menu time-menu" align="end" sideOffset={4} collisionBoundary={safe} onOpenAutoFocus={show}>
          <TimeInput key={picks} onChange={typed} onDone={() => setOpen(false)} />
          <div className="time-cols">
            <div ref={hours} role="group" aria-label={tr("时")}>
              {HOURS.map((h) => (
                <button key={h} className={h === hour ? "on" : undefined} aria-pressed={h === hour} onClick={() => pick(`${pad(h)}:${pad(minute ?? 0)}`)}>
                  {pad(h)}
                </button>
              ))}
            </div>
            <div ref={mins} role="group" aria-label={tr("分")}>
              {minutes.map((m) => (
                <button
                  key={m}
                  className={m === minute ? "on" : undefined}
                  aria-pressed={m === minute}
                  disabled={hour === null}
                  onClick={() => (pick(`${pad(hour!)}:${pad(m)}`), setOpen(false))}
                >
                  {pad(m)}
                </button>
              ))}
            </div>
          </div>
          {optional && (
            <button className="menu-item" onClick={() => (onChange(""), setOpen(false))}>
              {tr("不设时间")}
            </button>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** The last day a repeat falls on, not before `min`, the due date; or none, on and on. */
function UntilRow({ value, min, onChange }: { value: string | null; min: string; onChange(until: string | null): void }) {
  const root = useContext(RootContext);
  const safe = useContext(SafeAreaContext);
  const now = useNow();
  const [open, setOpen] = useState(false);
  useBack("dialog", open ? () => setOpen(false) : null);
  const content = useRef<HTMLDivElement>(null);
  // Opened, the day picked, or the first of the month shown that can be, takes the focus for the
  // arrow keys.
  const show = (e: Event) => {
    e.preventDefault();
    content.current!.querySelector<HTMLElement>('.cal-days [tabindex="0"]')!.focus({ preventScroll: true });
  };
  return (
    <Popover.Root open={open} onOpenChange={setOpen} modal>
      <Popover.Trigger className="row pick">
        <div className="row-inner">
          {tr("重复到")}
          <span className="row-value">{value ? upperFirst(formatDue({ date: value }, now)) : tr("一直重复")}</span>
          <Icon of={ChevronsUpDown} size={16} />
        </div>
      </Popover.Trigger>
      <Popover.Portal container={root}>
        <Popover.Content ref={content} className="menu until-menu" align="end" sideOffset={4} collisionBoundary={safe} collisionPadding={8} onOpenAutoFocus={show}>
          <Calendar value={value ?? ""} min={min} onChange={onChange} onPicked={() => setOpen(false)} />
          <button className="menu-item" onClick={() => (onChange(null), setOpen(false))}>
            {tr("一直重复")}
          </button>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** A time typed, taken as it is typed, since the number pads of some phones have no Enter; Enter is
 * done with it. */
function TimeInput({ onChange, onDone }: { onChange(time: string): void; onDone(): void }) {
  const [text, setText] = useState("");
  const [bad, setBad] = useState(false);
  const type = (typed: string) => {
    setText(typed);
    setBad(false);
    const time = parseTime(typed);
    if (time) onChange(time);
  };
  const enter = (e: React.KeyboardEvent) => {
    if (e.key !== "Enter" || composing(e)) return;
    e.preventDefault();
    if (parseTime(text)) onDone();
    else setBad(true);
  };
  return (
    <input
      className="time-input"
      value={text}
      onChange={(e) => type(e.target.value)}
      onKeyDown={enter}
      placeholder={tr("输入，如 9:07")}
      aria-label={tr("输入时间")}
      aria-invalid={bad}
      // Digits on a phone, and a dot to part the hour from the minutes: few number pads have a colon.
      inputMode="decimal"
      autoComplete="off"
    />
  );
}

const MONTHDAYS = Array.from({ length: 31 }, (_, i) => String(i + 1));
const LUNAR_DAYS = Array.from({ length: 30 }, (_, i) => dayName(i + 1));

/** A row named on the left with controls for its value on the right, or under the name, to the right,
 * where the two don't fit side by side: a narrow screen, or large text. */
export function Controls({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="row">
      <div className="row-inner controls">
        {name}
        <span className="row-value">{children}</span>
      </div>
    </div>
  );
}

/** The days a repeat falls on, seven a line: Monday 1 to Sunday 7, the 1st to the 31st, or 初一 to 三十
 * of a `lunar` month. `texts` are on the buttons, `name` says them in full. The last one picked stays. */
function Days(p: { label: string; lunar?: boolean; texts: string[]; name(text: string, i: number): string; value: number[]; onChange(days: number[]): void }) {
  return (
    <span className={p.lunar ? "days lunar" : "days"} role="group" aria-label={p.label}>
      {p.texts.map((text, i) => {
        const on = p.value.includes(i + 1);
        return (
          <button
            key={text}
            aria-pressed={on}
            aria-label={p.name(text, i)}
            disabled={on && p.value.length === 1}
            onClick={() => p.onChange(on ? p.value.filter((d) => d !== i + 1) : [...p.value, i + 1].sort((a, b) => a - b))}
          >
            {text}
          </button>
        );
      })}
    </span>
  );
}

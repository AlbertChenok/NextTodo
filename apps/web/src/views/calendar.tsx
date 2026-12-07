// The calendar page (docs/ui/calendar.md): a month, a week or a year, what is due and done on each day,
// and the day picked listed under it.

import { ChevronLeft, ChevronRight, LetterText } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { useLocation, useSearchParams } from "wouter";
import { completionKey } from "../domain/apply";
import { type DoneOn, type DueOn, agenda, doneByDay, droppedByDay, dueBetween, heat, lateness, overdue } from "../domain/calendar";
import { day, dueKind, formatToday, intoWeek, isoDate, monthDay, monthGrid, monthName, monthTitle, weekdayName, weekdays, weeksOf, yearTitle } from "../domain/dates";
import type { Task } from "../api/types/Task";
import { useKept } from "../kept";
import { useCalendarShows } from "../next-filter";
import { FilterButton } from "./filter";
import { useMarked } from "./tags";
import { usePrefs, useView, useWeekStart } from "../session";
import { Seg, Select } from "../ui/controls";
import { Tip } from "../ui/feedback";
import { useWide } from "../ui/hooks";
import { Icon } from "../ui/icons";
import { useSwipeTurn } from "../ui/swipe";
import { tint } from "../ui/tint";
import { useTaskActions } from "./actions";
import { useCalendarDrag } from "./calendar-drag";
import { useTaskColor } from "./folder-look";
import { DayNote, DayNotes, daySpoken, useDayShown } from "./daynote";
import { useMarks } from "./marks";
import { MonthTitles } from "./monthtitles";
import { ARROWS } from "./due";
import { useSelection } from "./nav";
import { Occurrence, TaskRow } from "./rows";
import { TimeGrid } from "./timegrid";
import { tr } from "../i18n";

const VIEWS = ["month", "week", "year", "time"] as const;
export type CalendarView = (typeof VIEWS)[number];

const VIEW_KEY = "nexttodo.calendarView";
const TITLES_KEY = "nexttodo.monthTitles";

/** Whether the calendar offers the time grid; on unless turned off. */
export const useTimeGridOn = () => usePrefs().time_grid !== false;

/** Whether the month shows the titles of what is on each day, rather than dots, as picked on this device. */
export function useMonthTitles(): [boolean, (on: boolean) => void] {
  const [on, keep] = useKept(TITLES_KEY);
  return [on === "on", (v) => keep(v ? "on" : "off")];
}

/** Which of a month, a week, a year or the time grid the calendar shows, remembered on this device
 * under `key`, the panel's apart; the week once the time grid is turned off. */
export function useCalendarView(key = VIEW_KEY): [CalendarView, (v: CalendarView) => void] {
  const [view, keep] = useKept(key);
  const grid = useTimeGridOn();
  return [view === "time" && !grid ? "week" : ((view as CalendarView | null) ?? "month"), keep];
}

function useViews(): [CalendarView, string][] {
  const grid = useTimeGridOn();
  return [["month", tr("月")], ["week", tr("周", { context: "view" })], ["year", tr("年")], ...(grid ? [["time", tr("时间轴")] satisfies [CalendarView, string]] : [])];
}

/** On a computer, the views side by side. */
export function CalendarViewSeg() {
  const [view, setView] = useCalendarView();
  return <Seg<CalendarView> label={tr("日历的视图")} items={useViews()} value={view} onChange={setView} />;
}

/** The day picked in the calendar and, in the time grid, the half hour on it picked to add to: gone once
 * the calendar shows another `view`. Today until another day is picked, also past midnight: a widget
 * stays open for days. */
export function useCalendarPick(now: Date, view: CalendarView) {
  const today = isoDate(now);
  const [chosen, setChosen] = useState<string | null>(null);
  const [slot, setSlot] = useState<{ date: string; time: string } | null>(null);
  const [writing, setWriting] = useState(0);
  if (view !== "time" && slot) setSlot(null);
  const picked = chosen ?? today;
  return {
    picked,
    // Another day picked, the half hour goes.
    at: slot?.date === picked ? slot.time : null,
    pick(date: string, time?: string) {
      setChosen(date === today ? null : date);
      setSlot(time === undefined ? null : { date, time });
    },
    /** How many times the half hour's frame was tapped: each time, the field to add takes the focus. A
     * half hour picked doesn't, which on a phone would bring up the keyboard over the grid. */
    writing,
    write: () => setWriting((n) => n + 1),
  };
}

export type CalendarPick = ReturnType<typeof useCalendarPick>;

/** Day `date` moved `by` months, weeks or years, as the view turns: the same day of the month, or the
 * last one where there is none. */
function turned(date: string, view: CalendarView, by: number): string {
  const d = day(date);
  if (view === "week" || view === "time") return isoDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7 * by));
  const [y, m] = view === "year" ? [d.getFullYear() + by, d.getMonth()] : [d.getFullYear(), d.getMonth() + by];
  const last = new Date(y, m + 1, 0).getDate();
  return isoDate(new Date(y, m, Math.min(d.getDate(), last)));
}

/** Keeps the phone's title row's height on its parent as `--hero`, where what sticks under it sits: it grows
 * with the system's font size and with the buttons going on a line of their own. Measured as it renders
 * too, before the time grid, new with another view, scrolls to the hour under it. */
function heroHeight(el: HTMLDivElement) {
  const keep = () => el.parentElement!.style.setProperty("--hero", `${el.getBoundingClientRect().height}px`);
  keep();
  const watch = new ResizeObserver(keep);
  watch.observe(el, { box: "border-box" });
  return () => watch.disconnect();
}

/** The calendar in `view`, which the year turns into the month of a day picked in it. Its month and the
 * buttons beside it are the page's title row: on a phone, the `hero` it draws first, with the views in a
 * menu; on a computer, in the page's `head` once there, the month written with titles filling the height. */
export function CalendarBody({
  now,
  view,
  onView,
  pick: { picked, at, pick, write },
  compact = false,
  head,
  hero = false,
}: {
  now: Date;
  view: CalendarView;
  onView(v: CalendarView): void;
  pick: CalendarPick;
  compact?: boolean;
  head?: HTMLElement | null;
  hero?: boolean;
}) {
  const { board } = useView();
  // A view and a day in it, as the “时间轴” widget and the panel link to them (`?view=time&on=2026-11-26`):
  // taken once, the link then put away.
  const [params] = useSearchParams();
  const [location, navigate] = useLocation();
  const asked = params.get("view");
  const linked = VIEWS.find((v) => v === asked);
  const on = params.get("on");
  const timeGrid = useTimeGridOn();
  const views = useViews();
  const noted = useDayShown();
  const color = useTaskColor();
  const [titled, setTitled] = useMonthTitles();
  // The panel's and the desktop widgets' month is written with titles, filling the window, as Android's
  // month widget, with no list under it: a title opens its task, and a day is picked to add to.
  const titles = view === "month" && (titled || compact);
  useEffect(() => {
    if (asked === null) return;
    if (linked) {
      // With the time grid turned off, the week it would show.
      onView(linked === "time" && !timeGrid ? "week" : linked);
      // A day there is, from a link typed in too.
      if (on && /^\d{4}-\d{2}-\d{2}$/.test(on) && isoDate(day(on)) === on) pick(on);
    }
    navigate(location, { replace: true });
  });
  const { selected, close } = useSelection();
  const wide = useWide();
  const setPicked = (date: string, time?: string) => {
    // On a phone the details cover the calendar: left open on another day, they'd be on the wrong one.
    if (!wide && selected && date !== picked) close();
    pick(date, time);
  };
  const today = isoDate(now);
  const shown = day(picked);
  const start = useWeekStart();
  const days =
    view === "week" || view === "time"
      ? Array.from({ length: 7 }, (_, i) => new Date(shown.getFullYear(), shown.getMonth(), shown.getDate() - intoWeek(shown, start) + i))
      : view === "month"
        ? monthGrid(shown.getFullYear(), shown.getMonth(), start, weeksOf(shown.getFullYear(), shown.getMonth(), start))
        : [];
  const isoDays = days.map(isoDate);
  const shows = useCalendarShows(board);
  // The year shows only what was done; the time grid finds what it shows itself.
  const due = view === "year" || view === "time" ? new Map<string, DueOn[]>() : dueBetween(board, isoDays[0], isoDays[isoDays.length - 1], shows);
  const done = view === "time" ? new Map<string, DoneOn[]>() : doneByDay(board, shows);
  const dropped = view === "year" || view === "time" ? new Map<string, Task[]>() : droppedByDay(board, shows);
  const marked = useMarked(isoDays[0] ?? today, isoDays[isoDays.length - 1] ?? today);
  const turn = (by: number) => setPicked(turned(picked, view, by));
  // Where today is, and picked; the year shows no day picked.
  const current = view === "year" ? picked.slice(0, 4) === today.slice(0, 4) : picked === today;
  // The arrow keys move the day picked, which takes the focus, to another month, week or year too.
  const { el: grid, step, handlers } = useSwipeTurn(turn);
  // A task dragged to another day (docs/ui/drag.md).
  const page = useRef<HTMLDivElement>(null);
  const { reschedule } = useTaskActions();
  useCalendarDrag(page, {
    can(id) {
      const t = board.task(id);
      return t && t.done_at === null && !t.dropped && t.due && board.editable(t.folder_id) ? t : undefined;
    },
    turn: (by) => step(by, (by * grid.current!.offsetWidth) / 4),
    drop: reschedule,
  });
  const focus = (date: string) => grid.current!.querySelector<HTMLElement>(`[data-date="${date}"]`)!.focus();
  const move = (e: React.KeyboardEvent, from: Date) => {
    const by = ARROWS.get(e.key);
    if (by === undefined) return;
    e.preventDefault();
    const to = isoDate(new Date(from.getFullYear(), from.getMonth(), from.getDate() + by));
    flushSync(() => setPicked(to));
    focus(to);
  };
  // Another view, in the same scroll as the one before, which may have been far down (the time grid
  // opens at an hour), starts with its month and arrows in sight: by where they start, as they may
  // stay on top.
  const top = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (view !== "time") top.current!.scrollIntoView({ block: "nearest" });
  }, [view]);
  const headed = hero || head !== undefined;
  const tall = headed && wide;
  const stretch = titles && tall;
  // Swiped with the days above it; under a month filling the window, out of the height it fills.
  const list = ((view === "month" && !compact) || view === "week") && (
    <DayList date={picked} now={now} overdue={picked === today ? overdue(board, today, shows) : []} due={due.get(picked) ?? []} dropped={dropped.get(picked) ?? []} done={done.get(picked) ?? []} />
  );
  const classes = ["cal-page", view === "time" ? "time" : titles && "titles", titles && compact && "fill", stretch && "stretch", headed && "headed"].filter(Boolean).join(" ");
  // The month is the page's title where the page has no other.
  const Month = headed ? "h1" : "span";
  const bar = (
    <div className="cal-bar">
      <Month aria-live="polite">{view === "year" ? yearTitle(shown.getFullYear()) : monthTitle(shown.getFullYear(), shown.getMonth())}</Month>
      <div className="cal-tools">
        <button type="button" className="text-btn" disabled={current} onClick={() => setPicked(today)}>
          {tr("今天")}
        </button>
        {headed && <FilterButton page="calendar" bare={!wide} small />}
        {view === "month" && !compact && (
          <Tip label={tr("显示标题")}>
            <button type="button" className="icon-btn sm" aria-pressed={titled} onClick={() => setTitled(!titled)}>
              <Icon of={LetterText} size={18} />
            </button>
          </Tip>
        )}
        <Tip label={view === "year" ? tr("上一年") : view === "month" ? tr("上个月") : tr("上一周")}>
          <button type="button" className="icon-btn sm turn" onClick={() => step(-1, -grid.current!.offsetWidth / 4)}>
            <Icon of={ChevronLeft} size={18} />
          </button>
        </Tip>
        <Tip label={view === "year" ? tr("下一年") : view === "month" ? tr("下个月") : tr("下一周")}>
          <button type="button" className="icon-btn sm turn" onClick={() => step(1, grid.current!.offsetWidth / 4)}>
            <Icon of={ChevronRight} size={18} />
          </button>
        </Tip>
        {hero && <Select look="text" label={tr("日历的视图")} items={views} value={view} onChange={onView} />}
      </div>
    </div>
  );
  return (
    <>
      {hero && (
        <div ref={(el: HTMLDivElement) => heroHeight(el)} className="hero cal-hero">
          {bar}
        </div>
      )}
      <div ref={page} className={classes}>
        <div ref={top} className="cal-top" />
        {!headed ? bar : head && createPortal(bar, head)}
        <div ref={grid} className="cal-swipe" {...handlers}>
          {view === "year" ? (
            <Year
              year={shown.getFullYear()}
              today={today}
              picked={picked}
              done={done}
              onMove={move}
              onPick={(d) => {
                flushSync(() => {
                  setPicked(d);
                  onView("month");
                });
                focus(d);
              }}
            />
          ) : view === "time" ? (
            <TimeGrid days={isoDays} today={today} picked={picked} at={at} now={now} onPick={setPicked} onWrite={write} />
          ) : titles ? (
            <>
              <div className="cal-week" aria-hidden>
                {[...weekdays(start)].map((w) => (
                  <span key={w}>{w}</span>
                ))}
              </div>
              <MonthTitles days={isoDays} month={shown.getMonth()} today={today} picked={picked} now={now} fill={compact || tall} onPick={setPicked} onMove={(e, d) => move(e, day(d))} />
            </>
          ) : (
            <>
              <div className="cal-week" aria-hidden>
                {[...weekdays(start)].map((w) => (
                  <span key={w}>{w}</span>
                ))}
              </div>
              <div className="cal-grid">
                {days.map((d, i) => {
                  const iso = isoDays[i];
                  const dots = due.get(iso) ?? [];
                  const n = done.get(iso)?.length ?? 0;
                  // The other months' days, in their faint colour, aren't tinted: on a tint it would be hard to read.
                  const out = view === "month" && d.getMonth() !== shown.getMonth();
                  return (
                    <button
                      key={iso}
                      type="button"
                      data-date={iso}
                      data-day={iso}
                      className={out ? "out" : undefined}
                      tabIndex={iso === picked ? 0 : -1}
                      aria-pressed={iso === picked}
                      aria-current={iso === today ? "date" : undefined}
                      aria-label={tr("{{date}}{{notes}}，{{count}} 项截止{{done}}", { date: monthDay(d), notes: daySpoken(iso, noted, marked.get(iso)), count: dots.length, done: n ? tr("，完成 {{count}} 项", { count: n }) : "" })}
                      onClick={() => setPicked(iso)}
                      onKeyDown={(e) => move(e, d)}
                    >
                      <span className={n && !out ? `heat-${heat(n)}` : undefined}>
                        <span className="cal-num">{d.getDate()}</span>
                        <DayNote date={iso} shown={noted} mark={marked.get(iso)} />
                        <span className="cal-dots">
                          {dots.slice(0, 3).map((o, j) =>
                            !o.later && dueKind(o.task.due!, now) === "overdue" ? (
                              <i key={j} className={board.mine(o.task) ? "overdue" : "overdue theirs"} />
                            ) : (
                              <i key={j} {...tint(board.mine(o.task) ? "" : "theirs", color(o.task))} />
                            ),
                          )}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
          {!stretch && list}
        </div>
        {stretch && list}
      </div>
    </>
  );
}

export function AgendaBody({ now }: { now: Date }) {
  const { board } = useView();
  const shows = useCalendarShows(board);
  const actions = useTaskActions();
  const { linger, leaving } = useMarks();
  const { overdue: late, days } = agenda(board, board.now.today, 7, shows);
  const today = day(board.now.today);
  const dateIn = (n: number) => isoDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() + n));
  const tomorrow = dateIn(1);
  const last = dateIn(6);
  const groups = new Map(days);
  for (const id of linger.keys()) {
    const task = board.task(id);
    if (!task?.due || task.done_at === null || !shows(task)) continue;
    const { date } = task.due;
    if (date < board.now.today) late.push(task);
    else if (date <= last) groups.set(date, [...(groups.get(date) ?? []), { task, later: false }]);
  }
  const shown = [...groups].filter(([, due]) => due.length > 0).sort(([a], [b]) => a.localeCompare(b));
  if (!late.length && !shown.length) return <p className="empty">{tr("这 7 天没有截止的事项")}</p>;
  const row = (task: Task) => <TaskRow key={task.id} task={task} board={board} now={now} path theirs={!board.mine(task)} dueTimeOnly leaving={task.done_at !== null && leaving.has(task.id)} selected={false} actions={actions} />;
  return (
    <>
      {late.length > 0 && (
        <section>
          <h2 className="group-title overdue">{tr("已逾期")}</h2>
          <div className="group">{board.byDue(late).map(row)}</div>
        </section>
      )}
      {shown.map(([date, due]) => {
        const d = day(date);
        const heading = date === board.now.today ? tr("今天") : date === tomorrow ? tr("明天") : tr("{{weekday}} {{date}}", { weekday: weekdayName(d), date: monthDay(d) });
        const order = new Map(board.sort(due.map(({ task }) => task)).map((task, i) => [task.id, i]));
        const time = (o: DueOn) => o.task.due?.time ?? "24:00";
        due.sort((a, b) => time(a).localeCompare(time(b)) || order.get(a.task.id)! - order.get(b.task.id)!);
        return (
          <section key={date}>
            <h2 className="group-title">{heading}</h2>
            <div className="group">
              {due.map(({ task, later }) =>
                later ? <Occurrence key={`later ${task.id}`} task={task} meta={tr("以后的一次")} time={task.due?.time} onOpen={() => actions.open(task)} /> : row(task),
              )}
            </div>
          </section>
        );
      })}
    </>
  );
}

/** A year of days, tinted by what was done on them; a day picked opens its month. Tab comes to the
 * day picked, which the arrow keys move. */
function Year(p: {
  year: number;
  today: string;
  picked: string;
  done: Map<string, DoneOn[]>;
  onMove(e: React.KeyboardEvent, from: Date): void;
  onPick(day: string): void;
}) {
  const { year, today, picked, done, onMove, onPick } = p;
  const start = useWeekStart();
  return (
    <div className="cal-year">
      {Array.from({ length: 12 }, (_, m) => {
        const first = new Date(year, m, 1);
        const length = new Date(year, m + 1, 0).getDate();
        return (
          <section key={m} className="cal-mini">
            <h3>{monthName(m)}</h3>
            <div style={{ "--skip": intoWeek(first, start) }}>
              {Array.from({ length }, (_, i) => {
                const iso = isoDate(new Date(year, m, i + 1));
                const n = done.get(iso)?.length ?? 0;
                return (
                  <button
                    key={iso}
                    type="button"
                    data-date={iso}
                    className={n ? `heat-${heat(n)}` : undefined}
                    tabIndex={iso === picked ? 0 : -1}
                    aria-current={iso === today ? "date" : undefined}
                    aria-label={`${monthDay(new Date(year, m, i + 1))}${n ? tr("，完成 {{count}} 项", { count: n }) : ""}`}
                    title={`${monthDay(new Date(year, m, i + 1))}${n ? tr(" · 完成 {{count}} 项", { count: n }) : ""}`}
                    onClick={() => onPick(iso)}
                    onKeyDown={(e) => onMove(e, new Date(year, m, i + 1))}
                  />
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/** What is due and done on `date`, and for today, what is `overdue`; given up, what was `dropped`
 * though due then. */
function DayList({ date, now, overdue, due, dropped, done }: { date: string; now: Date; overdue: Task[]; due: DueOn[]; dropped: Task[]; done: DoneOn[] }) {
  const { board } = useView();
  const { selected } = useSelection();
  const actions = useTaskActions();
  const shown = useDayShown();
  return (
    <section className="cal-day">
      <h2 className="cal-date">
        {formatToday(day(date))}
        <DayNotes date={date} shown={shown} />
      </h2>
      {!overdue.length && !due.length && !dropped.length && !done.length && <p className="empty">{tr("这天没有事项")}</p>}
      {overdue.length > 0 && (
        <>
          <h3 className="group-title overdue">{tr("已逾期")}</h3>
          <div className="group">
            {overdue.map((task) => (
              <TaskRow key={task.id} task={task} board={board} now={now} path theirs={!board.mine(task)} selected={selected === task.id} actions={actions} />
            ))}
          </div>
        </>
      )}
      {due.length + dropped.length > 0 && (
        <>
          <h3 className="group-title">{tr("截止")}</h3>
          <div className="group">
            {due.map(({ task, later }) =>
              later ? (
                <Occurrence key={`later ${task.id}`} task={task} meta={tr("以后的一次")} onOpen={() => actions.open(task)} />
              ) : (
                <TaskRow key={task.id} task={task} board={board} now={now} path theirs={!board.mine(task)} selected={selected === task.id} actions={actions} />
              ),
            )}
            {dropped.map((task) => (
              <TaskRow key={task.id} task={task} board={board} now={now} path theirs={!board.mine(task)} selected={selected === task.id} actions={actions} />
            ))}
          </div>
        </>
      )}
      {done.length > 0 && (
        <>
          <h3 className="group-title">{tr("完成")}</h3>
          <div className="group">
            {done.map(({ task, record }) =>
              record ? (
                <Occurrence key={`record ${completionKey(record)}`} done task={task} meta={tr("完成一次 · {{v1}}", { v1: lateness(record) })} onOpen={() => actions.open(task)} />
              ) : (
                <TaskRow key={task.id} task={task} board={board} now={now} path theirs={!board.mine(task)} selected={selected === task.id} actions={actions} />
              ),
            )}
          </div>
        </>
      )}
    </section>
  );
}

// The calendar's time grid (docs/ui/calendar.md): a week by the hour, what is due in half-hour cells, from
// when it starts that day if it does, and what is due on a day alone above them; a tap on an empty cell
// picks it to add to.

import { Plus } from "lucide-react";
import { type ComponentProps, type CSSProperties, useLayoutEffect, useRef, useState } from "react";
import { completionKey } from "../domain/apply";
import { lateness } from "../domain/calendar";
import { day, isoTime, monthDay, weekdayLong, weekdayName, weekdayOf } from "../domain/dates";
import { type Block, firstLook, layOut, opensAt, slotOf, slotTime, spanOf, timed, weekBlocks } from "../domain/timegrid";
import { useCalendarShows } from "../next-filter";
import { useMarked } from "./tags";
import { useView } from "../session";
import { Modal } from "../ui/feedback";
import { useWide } from "../ui/hooks";
import { Icon } from "../ui/icons";
import { ContextMenu } from "../ui/menu";
import { blockTint } from "../ui/tint";
import { useTaskActions } from "./actions";
import { useTaskColor } from "./folder-look";
import { DayNote, daySpoken, useDayShown } from "./daynote";
import { useSelection } from "./nav";
import { Occurrence, type RowActions, TaskRow, useTaskMenu } from "./rows";
import { tr } from "../i18n";

/** How narrow a block may be beside others, and the room around each. */
const MIN_BLOCK = 50;
const AROUND = 4;

/** Hour labels this close to now, in minutes, make way for its time. */
const NEAR_NOW = 20;

/** A block's key among a day's. */
export const keyOf = (b: Block) => (b.record ? `record ${completionKey(b.record)}` : `${b.later ? "later" : "task"} ${b.task.id}`);

/** Where a block goes: over half hours `[from, to)`, `i`th of `k` side by side. */
const place = (from: number, to: number, i: number, k: number): CSSProperties => ({
  top: `calc(${from} * var(--hour) / 2 + 1px)`,
  height: `calc(${to - from} * var(--hour) / 2 - 2px)`,
  left: `calc(${i} * 100% / ${k} + ${AROUND / 2}px)`,
  width: `calc(100% / ${k} - ${AROUND}px)`,
});

/** `11月25日 周三` */
const dayName = (date: string) => {
  const d = day(date);
  return tr("{{date}} {{weekday}}", { date: monthDay(d), weekday: weekdayName(d) });
};

/** The week of `days`, `picked` among them; `at`, the half hour picked on it to add to. `onPick` picks a
 * day, with a time the half hour from it, or none; `onWrite`, a tap on the picked half hour's frame, is to
 * write what to add there. */
export function TimeGrid({
  days,
  today,
  picked,
  at,
  now,
  onPick,
  onWrite,
}: {
  days: string[];
  today: string;
  picked: string;
  at: string | null;
  now: Date;
  onPick(date: string, time?: string): void;
  onWrite(): void;
}) {
  const { board } = useView();
  const wide = useWide();
  const noted = useDayShown();
  const actions = useTaskActions();
  const { selected } = useSelection();
  const shows = useCalendarShows(board);
  const week = weekBlocks(board, days, now, shows);
  const marked = useMarked(days[0], days[days.length - 1]);
  /** The half hours of blocks gone together, open in a panel. */
  const [cell, setCell] = useState<{ date: string; from: number; to: number } | null>(null);
  const [allDay, setAllDay] = useState(false);
  // How many blocks a day has room for side by side.
  const cols = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(1);
  useLayoutEffect(() => {
    const el = cols.current!;
    const measured = new ResizeObserver(() => setRoom(Math.max(1, Math.floor(el.clientWidth / 7 / (MIN_BLOCK + AROUND)))));
    measured.observe(el);
    return () => measured.disconnect();
  }, []);
  // Opened, and on to another week, at a time worth seeing, below the days that stay on top.
  const head = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLDivElement>(null);
  const first = days[0];
  useLayoutEffect(() => {
    // Below the days and what stays on top over them.
    mark.current!.style.scrollMarginTop = `${head.current!.offsetHeight + parseFloat(getComputedStyle(head.current!).top)}px`;
    mark.current!.scrollIntoView({ block: "start" });
  }, [first]);
  const minutes = now.getHours() * 60 + now.getMinutes();
  const thisWeek = days.includes(today);
  const fits = wide ? 3 : 2;
  // Opening a task from the panel closes it.
  const fromPanel: RowActions = { ...actions, open: (t) => (setCell(null), actions.open(t)) };
  // Gone with the week it is in, or once nothing is left in it.
  const inCell =
    cell &&
    week
      .get(cell.date)
      ?.filter(timed)
      .filter((b) => {
        const [from, to] = spanOf(b);
        return from < cell.to && to > cell.from;
      });
  if (cell && !inCell?.length) setCell(null);
  // A block's menu and the picker it opens send their clicks to the day too, by React's tree.
  const onDay = (e: React.MouseEvent) => e.currentTarget.contains(e.target as Node);

  const blockButton = (b: Block, style?: CSSProperties) => <DayBlock key={keyOf(b)} block={b} now={now} actions={actions} style={style} />;
  return (
    <div className="tg">
      <div ref={head} className="tg-head">
        <div className="tg-row">
          <span />
          {days.map((d) => (
            <button
              key={d}
              type="button"
              className="tg-day"
              aria-pressed={d === picked}
              aria-current={d === today ? "date" : undefined}
              aria-label={tr("{{weekday}}，{{date}}{{notes}}", { weekday: weekdayLong(day(d)), date: monthDay(day(d)), notes: daySpoken(d, noted, marked.get(d)) })}
              onClick={() => onPick(d)}
            >
              <small>{d === today ? tr("今") : weekdayOf(day(d))}</small>
              <span className="cal-num">{Number(d.slice(8))}</span>
              <DayNote date={d} shown={noted} mark={marked.get(d)} />
            </button>
          ))}
        </div>
        <div className="tg-row tg-allday">
          <span className="tg-gutter">{tr("全天")}</span>
          {days.map((d) => {
            const list = week.get(d)!.filter((b) => !b.time);
            const more = list.length > fits;
            return (
              <div key={d} className="tg-cell" data-day={d} data-allday="" onClick={(e) => onDay(e) && onPick(d)}>
                {(more && !allDay ? list.slice(0, fits - 1) : list).map((b) => blockButton(b))}
                {more && (
                  <button type="button" className="tg-label more" onClick={(e) => (e.stopPropagation(), setAllDay(!allDay))}>
                    {allDay ? tr("收起") : `+${list.length - fits + 1}`}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div className="tg-body">
        <div className="tg-hours" aria-hidden>
          {Array.from({ length: 23 }, (_, i) => i + 1)
            .filter((h) => !thisWeek || Math.abs(h * 60 - minutes) >= NEAR_NOW)
            .map((h) => (
              <span key={h} style={{ top: `calc(${h} * var(--hour))` }}>
                {h}:00
              </span>
            ))}
          {thisWeek && (
            <span className="now" style={{ top: `calc(${minutes} / 60 * var(--hour))` }}>
              {isoTime(now)}
            </span>
          )}
        </div>
        <div ref={cols} className="tg-cols">
          {thisWeek && <div className="tg-now" style={{ top: `calc(${minutes} / 60 * var(--hour))` }} />}
          {days.map((d) => {
            const pick = (e: React.MouseEvent<HTMLDivElement>) => {
              if (!onDay(e)) return;
              const r = e.currentTarget.getBoundingClientRect();
              onPick(d, slotTime(Math.min(47, Math.floor(((e.clientY - r.top) / r.height) * 48))));
            };
            return (
              <div key={d} className={`tg-col${d === today ? " today" : ""}`} data-day={d} onClick={pick}>
                {d === today && <div className="tg-now-today" style={{ top: `calc(${minutes} / 60 * var(--hour))` }} />}
                {at && d === picked && (
                  <button type="button" className="tg-new" aria-label={tr("添加事项")} style={place(slotOf(at), slotOf(at) + 1, 0, 1)} onClick={(e) => (e.stopPropagation(), onWrite())}>
                    <Icon of={Plus} size={16} />
                  </button>
                )}
                {layOut(week.get(d)!.filter(timed), room).map((p) =>
                  "block" in p ? (
                    blockButton(p.block, place(p.from, p.to, p.i, p.k))
                  ) : (
                    <button
                      key={`merged ${p.from}`}
                      type="button"
                      className={`tg-block merged ${firstLook(p.merged)}${p.merged.every((b) => b.theirs) ? " theirs" : ""}`}
                      style={place(p.from, p.to, p.i, p.k)}
                      onClick={(e) => (e.stopPropagation(), setCell({ date: d, from: p.from, to: p.to }))}
                    >
                      <span>{p.k > 1 ? `+${p.merged.length}` : tr("{{count}} 项", { count: p.merged.length })}</span>
                    </button>
                  ),
                )}
              </div>
            );
          })}
          <div ref={mark} className="tg-mark" style={{ top: `calc(${opensAt(week, now, today)} / 60 * var(--hour))` }} />
        </div>
      </div>
      {cell && inCell && (
        <Modal title={`${dayName(cell.date)} ${slotTime(cell.from)}–${cell.to === 48 ? "24:00" : slotTime(cell.to)}`} onClose={() => setCell(null)}>
          <div className="group">
            {inCell.map((b) =>
              b.later ? (
                <Occurrence key={keyOf(b)} task={b.task} meta={tr("{{time}} · 以后的一次", { time: b.time })} onOpen={() => fromPanel.open(b.task)} />
              ) : b.record ? (
                <Occurrence key={keyOf(b)} done task={b.task} meta={tr("{{time}} · 完成一次 · {{v1}}", { time: b.time, v1: lateness(b.record) })} onOpen={() => fromPanel.open(b.task)} />
              ) : (
                <TaskRow key={keyOf(b)} task={b.task} board={board} now={now} path theirs={b.theirs} dueTimeOnly selected={selected === b.task.id} actions={fromPanel} />
              ),
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}

/** What is on a day, which opens its task: a block at its time, or a `label`, for one due on the day
 * alone or in the month with titles. That of a task as it is now has the task's menu on a right click. */
export function DayBlock({
  block,
  now,
  actions,
  label,
  ...rest
}: { block: Block; now: Date; actions: RowActions; label?: boolean } & Pick<ComponentProps<"button">, "style" | "tabIndex">) {
  const button = <BlockButton {...rest} block={block} label={label || !block.time} onOpen={() => actions.open(block.task)} />;
  return block.later || block.record ? button : <TaskMenu block={block} now={now} actions={actions}>{button}</TaskMenu>;
}

/** A block or a label; `rest`, where it goes and what a menu around it adds. */
function BlockButton({ block, label, onOpen, ...rest }: { block: Block; label: boolean; onOpen(): void } & ComponentProps<"button">) {
  const color = useTaskColor();
  const look = blockTint(`${label ? "tg-label" : "tg-block"} ${block.look}${block.theirs ? " theirs" : ""}`, color(block.task));
  return (
    <button
      {...rest}
      type="button"
      className={look.className}
      style={{ ...rest.style, ...look.style }}
      title={block.task.title}
      // Dragged to another day or time (docs/ui/drag.md): the task as it is, not another time of it.
      data-task={block.later || block.record ? undefined : block.task.id}
      onClick={(e) => (e.stopPropagation(), onOpen())}
    >
      <span key={block.task.title} ref={label ? undefined : fitTitle}>
        {block.task.title}
      </span>
    </button>
  );
}

/** A block's title in balanced lines when it fits in the two, else in lines as full as they go, cut
 * after the second: balanced over all its lines, the two shown would hold fewer characters. Again as
 * the block's size changes; a new title is a new `span`. */
function fitTitle(span: HTMLSpanElement) {
  const watch = new ResizeObserver(() => {
    span.classList.remove("cut");
    span.classList.toggle("cut", span.scrollHeight > span.clientHeight);
  });
  watch.observe(span.parentElement!);
  return () => watch.disconnect();
}

/** The task's menu around `children`, on a right click. */
function TaskMenu({ block, now, actions, children }: { block: Block; now: Date; actions: RowActions; children: React.ReactElement }) {
  const { menu, picker } = useTaskMenu(block.task, now, actions, {});
  return (
    <>
      <ContextMenu items={menu}>{children}</ContextMenu>
      {picker}
    </>
  );
}

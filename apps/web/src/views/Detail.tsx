// A task's details: title, folder, who is to do it, due date, description, attachments, what it
// waits for and what waits for it.

import { ArrowUpRight, Bell, Calendar, CalendarCheck, CalendarClock, Folder as FolderIcon, KeyRound, Tag as TagIcon, type LucideIcon, Plus, Repeat, Timer, User, Users, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import type { Attachment } from "../api/types/Attachment";
import type { Completion } from "../api/types/Completion";
import type { MutationId } from "../api/types/MutationId";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import type { TaskFields } from "../domain/apply";
import type { Board } from "../domain/board";
import { completionDateOps, completionTimeOps, lateness } from "../domain/calendar";
import { day, dueAfterLabel, dueIn, formatDay, formatDue, formatEnded, formatMoment, isoDate, isoTime, remindersLabel, startBeforeLabel, startLabel, took, upperFirst } from "../domain/dates";
import { reminderLabels } from "../domain/reminders";
import { daysBefore, doneToday, repeatText, skippable, usual } from "../domain/repeat";
import { draggingFiles, filesIn, reference } from "../attach";
import { checkDescription } from "../domain/text";
import { useCommit, useSession, useUndo, useView } from "../session";
import { Check } from "../ui/controls";
import { Modal, Tip, useFeedback } from "../ui/feedback";
import { useWide } from "../ui/hooks";
import { Icon } from "../ui/icons";
import { tint } from "../ui/tint";
import { useTaskActions } from "./actions";
import { useAddFiles, useAttachments } from "./attachments";
import { Calendar as DatePicker, DueEditor, StartEditor, TimeRow } from "./due";
import { FolderGlyph, styled, useTaskColor } from "./folder-look";
import { useMarks } from "./marks";
import { folderUrl, useSelection } from "./nav";
import { FolderPicker, TaskPicker } from "./pickers";
import { ReminderRow } from "./remind";
import { dueClass } from "./rows";
import { AssigneePicker, Avatars, namesOf } from "./share";
import { TagChips, TagPicker } from "./tags";
import { startTipSeen } from "./start-tip";
import { source, Title, DescriptionSection, DescriptionView } from "./detail-text";
import { tr } from "../i18n";

const STATUS = { ready: tr("可做"), waiting: tr("等待中"), done: tr("已完成"), dropped: tr("已放弃") };

type Panel = "folder" | "tags" | "assignees" | "start" | "due" | "pred" | "succ" | "completions" | "doneAt" | null;

/** Who made a change, followed by a space before the Chinese. */
/** `创建于 11月2日 10:29`, `Bob 创建于 …`: when, and by whom when not the user themselves. */
function made(board: Board, user: string, via: string | null, at: number, now: Date) {
  const who = source(board, user, via);
  const when = formatMoment(at, now);
  return who ? tr("{{who}} 创建于 {{when}}", { who, when }) : tr("创建于 {{when}}", { when });
}

/** `，修改于 …`, `，Bob 修改于 …`. */
function edited(board: Board, user: string, via: string | null, at: number, now: Date) {
  const who = source(board, user, via);
  const when = formatMoment(at, now);
  return who ? tr("，{{who}} 修改于 {{when}}", { who, when }) : tr("，修改于 {{when}}", { when });
}

/** `closing`: the desktop pane is sliding away with this task still in it. Its panels close at once,
 * so their focus trap does not hold on to focus that has moved on, such as to a quick add. */
export function Detail({ id, now, closing, onClose }: { id: TaskId; now: Date; closing?: boolean; onClose?: () => void }) {
  const { board } = useView();
  const t = board.task(id);
  const actions = useTaskActions();
  const color = useTaskColor();
  const commit = useCommit();
  const { snack } = useFeedback();
  const { pop } = useMarks();
  const { select } = useSelection();
  const [location] = useLocation();
  const wide = useWide();
  const [panel, setPanel] = useState<Panel>(null);
  const update = (fields: TaskFields) => commit([{ op: "task.update", id, ...fields }]);
  const { store } = useSession();
  const undo = useUndo();
  /** Puts text where the description is being edited, while it is. */
  const editing = useRef<((text: string) => void) | null>(null);
  const refer = (a: Attachment) => {
    const ref = reference(a);
    if (editing.current) editing.current(ref);
    else {
      // On a line of its own after what is there.
      const description = store.getView().board.task(id)!.description.trimEnd();
      const c = checkDescription(description ? `${description}\n\n${ref}` : ref);
      if (!c.ok) return snack(c.error);
      if (!update({ description: c.value })) return;
    }
    snack(tr("已在描述中引用"));
  };
  const addFiles = useAddFiles();
  const add = (files: File[]) => addFiles(id, files);
  // In a folder shared with the user only to view: everything shows, nothing changes; a panel open
  // when it came to be so closes.
  const viewing = !!t && !board.editable(t.folder_id);
  if ((closing || viewing) && panel) setPanel(null);
  const attachments = useAttachments(id, refer, add, !viewing);
  const dropping = useFileDrop(id, viewing ? null : add);
  if (!t) return <div className="detail-empty">{tr("该事项已删除")}</div>;
  const status = board.status(t);
  const shared = board.sharedRoot(t.folder_id);
  const countdown = t.due && t.done_at === null ? dueIn(t.due, now) : null;
  // The deadline of a task after it that it is to make (docs/design/dates.md#后续的截止).
  const by = board.dueBy().get(t.id);
  const spent = took(t);
  const found = t.completions && store.completedAt(t.id, t.completions.count);
  // While it repeats, or done for good by that last time itself; not once the repeat ended otherwise,
  // it was given up, or it was reopened and done again, which taking back an earlier time would undo
  // too.
  const takesBack = t.done_at === null ? t.due?.repeat !== undefined : !t.dropped && found !== undefined && found === store.doneBy(t.id);
  const lastDone = takesBack ? found : undefined;
  const undoLastDone = (m: MutationId) => {
    const r = commit([{ op: "undo", mutation: m }]);
    if (r) snack({ text: tr("已撤销上一次完成"), action: tr("撤销"), onAction: () => undo(r.id) });
  };

  return (
    <div className="detail" {...dropping.handlers}>
      {dropping.on && <div className="drop-cover">{tr("松开添加附件")}</div>}
      <div className="d-head" data-drag>
        <Check status={status} color={color(t)} large pop={pop === t.id} onToggle={viewing ? undefined : () => actions.toggle(t)} />
        <div className="d-title-wrap">
          {viewing ? <h2 className="d-title">{t.title}</h2> : <Title key={t.id} task={t} onSave={(title) => update({ title })} />}
          <div className="d-status">
            <span className={`pill ${status}`}>{STATUS[status]}</span>
            {/* What it waits for. */}
            {status === "waiting" && board.waitingOn(t) > 0 && <span>{tr("还有 {{count}} 项前置未完成", { count: board.waitingOn(t) })}</span>}
            {status === "waiting" && board.notStarted(t) && <span>{upperFirst(startLabel(t.start!, t.start_time, now))}</span>}
            {t.number > 0 && <span className="tabular-nums">{board.label(t)}</span>}
          </div>
        </div>
        {onClose && (
          <Tip label={tr("关闭")}>
            <button className="icon-btn" onClick={onClose}>
              <Icon of={X} />
            </button>
          </Tip>
        )}
      </div>

      <div className="group">
        <Prop
          icon={FolderIcon}
          label={tr("文件夹", { context: "single" })}
          value={
            <>
              {t.folder_id && styled(board, t.folder_id) && <FolderGlyph board={board} id={t.folder_id} size={14} />}
              {board.place(t.folder_id)}
            </>
          }
          onClick={viewing ? undefined : () => setPanel("folder")}
          side={
            // On a phone, not while the folder is the page under the details.
            (wide || location !== folderUrl(t.folder_id)) && (
              <Tip label={tr("在文件夹中显示")}>
                <button className="prop-side" onClick={() => actions.reveal(t)}>
                  <Icon of={ArrowUpRight} size={18} />
                </button>
              </Tip>
            )
          }
        />
        <Prop
          icon={TagIcon}
          label={tr("标签")}
          value={t.tags?.length ? <TagChips tags={t.tags} /> : viewing ? tr("无") : tr("添加标签")}
          cls={t.tags?.length ? "tag-chips" : "muted"}
          onClick={viewing ? undefined : () => setPanel("tags")}
        />
        {shared && (
          <Prop
            icon={Users}
            label={tr("负责人")}
            value={
              t.assignees.length > 1 ? (
                <>
                  <Avatars board={board} ids={t.assignees} size={22} max={3} />
                  {namesOf(board, t.assignees)}
                </>
              ) : t.assignees.length ? (
                board.name(t.assignees[0])
              ) : (
                tr("未指定（所有成员）")
              )
            }
            cls={t.assignees.length ? "" : "muted"}
            onClick={viewing ? undefined : () => setPanel("assignees")}
          />
        )}
        <Prop
          icon={CalendarClock}
          label={tr("开始")}
          value={
            !t.start
              ? tr("未设置")
              : t.due?.repeat
                ? startBeforeLabel(daysBefore(t.start, t.due.date), t.start_time)
                : upperFirst(formatDue({ date: t.start, time: t.start_time }, now))
          }
          cls={t.start ? "" : "muted"}
          onClick={viewing ? undefined : () => setPanel("start")}
        />
        <Prop
          icon={Calendar}
          label={tr("截止")}
          value={
            t.due ? (
              <>
                {upperFirst(formatDue(t.due, now))}
                {t.due_after && <span className="muted">{tr("（{{v1}}）", { v1: dueAfterLabel(t.due_after) })}</span>}
                {countdown && <span className={dueClass(t, now) === "overdue" ? "" : "muted"}> · {countdown}</span>}
              </>
            ) : t.due_after ? (
              dueAfterLabel(t.due_after)
            ) : (
              tr("未设置")
            )
          }
          note={
            by &&
            (t.due ? (
              <span className="m-warn">
                {tr("晚于后续“{{title}}”的截止（{{v1}}）", { title: by.title, v1: formatDue(by.due, now) })}
              </span>
            ) : (
              by.due.time ? tr("后续“{{title}}”{{when}} 截止", { title: by.title, when: formatDue(by.due, now) }) : tr("后续“{{title}}”{{when}}截止", { title: by.title, when: formatDue(by.due, now) })
            ))
          }
          cls={t.due ? dueClass(t, now) : t.due_after ? "" : "muted"}
          onClick={viewing ? undefined : () => setPanel("due")}
        />
        {t.done_at === null &&
          (viewing ? (
            <Prop icon={Bell} label={tr("提醒")} value={remindersLabel(reminderLabels(t, now))} cls={reminderLabels(t, now).length ? "" : "muted"} />
          ) : (
            <ReminderRow task={t} now={now} update={update} />
          ))}
        {t.due?.repeat ? (
          <Prop
            icon={Repeat}
            label={tr("重复")}
            value={repeatText(t.due.repeat, usual(t.due), now)}
            note={t.due.repeat.moved_from && tr("只改这一次，原为{{v1}}", { v1: formatDue({ date: t.due.repeat.moved_from }, now) })}
            onClick={viewing ? undefined : () => setPanel("due")}
          />
        ) : (
          // Set in the due date's panel, which offers no repeat for one some days after the prerequisites.
          t.done_at === null &&
          !t.due_after && <Prop icon={Repeat} label={tr("重复")} value={tr("不重复")} cls="muted" onClick={viewing ? undefined : () => setPanel("due")} />
        )}
        {(t.due?.repeat || t.completions) && (
          <Prop
            icon={CalendarCheck}
            label={tr("已完成")}
            value={completionsLabel(t, now)}
            cls={t.completions ? "" : "muted"}
            onClick={t.completions && !viewing ? () => setPanel("completions") : undefined}
          />
        )}
        {t.done_at !== null && (
          <Prop icon={CalendarClock} label={t.dropped ? tr("放弃于") : tr("完成于")} value={upperFirst(formatEnded(t.done_at, now))} onClick={viewing ? undefined : () => setPanel("doneAt")} />
        )}
        {spent && <Prop icon={Timer} label={tr("用时")} value={spent} />}
      </div>

      {viewing ? (
        <DescriptionView task={t} attachments={board.attachments(t.id)} onAttachment={attachments.open} />
      ) : (
        <DescriptionSection
          key={t.id}
          task={t}
          attachments={board.attachments(t.id)}
          onEditing={(insert) => (editing.current = insert)}
          onSave={(description) => update({ description })}
          onFiles={add}
          onAttachment={attachments.open}
        />
      )}
      {attachments.section}

      <Links
        title={tr("前置")}
        note={tr("以下事项完成后，才能开始此项")}
        board={board}
        list={board.before(t)}
        onOpen={(o) => select(o.id)}
        edit={!viewing && { remove: (o) => actions.unlink(o.id, t.id), add: () => setPanel("pred"), label: tr("添加前置") }}
      />
      <Links
        title={tr("后续")}
        note={tr("此项完成后，才能开始以下事项")}
        board={board}
        list={board.after(t)}
        onOpen={(o) => select(o.id)}
        edit={!viewing && { remove: (o) => actions.unlink(t.id, o.id), add: () => setPanel("succ"), label: tr("添加后续") }}
      />

      <p className="provenance">
        <Icon of={t.created_via ? KeyRound : User} size={14} />
        {made(board, t.created_by, t.created_via, t.created_at, now)}
        {t.updated_at !== t.created_at && edited(board, t.updated_by, t.updated_via, t.updated_at, now)}
      </p>
      {!viewing && (
        <div className="group detail-actions">
          <button className="row end-repeat" onClick={() => actions.copy(t)}>
            <div className="row-inner">{tr("复制一份")}</div>
          </button>
          {lastDone && (
            <button className="row end-repeat" onClick={() => undoLastDone(lastDone)}>
              <div className="row-inner">{tr("撤销上一次完成")}</div>
            </button>
          )}
          {skippable(t, isoDate(now)) && (
            <button className="row end-repeat" onClick={() => actions.skip(t)}>
              <div className="row-inner">{tr("跳过这一次")}</div>
            </button>
          )}
          {t.due?.repeat && (
            <button className="row end-repeat" onClick={() => actions.endRepeat(t)}>
              <div className="row-inner">{tr("结束重复并完成")}</div>
            </button>
          )}
          {t.done_at === null && (
            <button className="row end-repeat" onClick={() => actions.drop(t)}>
              <div className="row-inner">{tr("放弃事项")}</div>
            </button>
          )}
          <button className="row danger" onClick={() => actions.remove(t)}>
            <div className="row-inner">{tr("删除事项")}</div>
          </button>
        </div>
      )}

      {panel === "folder" && (
        <FolderPicker
          mode="move"
          current={t.folder_id}
          onPick={(f) => actions.move(t, f)}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === "tags" && <TagPicker tasks={[t]} onTag={(name, on) => !!update(on ? { tag: [name] } : { untag: [name] })} onClose={() => setPanel(null)} />}
      {panel === "assignees" && shared && (
        <AssigneePicker
          folder={shared}
          chosen={t.assignees}
          onToggle={(user, on) => update(on ? { assign: [user] } : { unassign: [user] })}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === "start" && (
        <StartEditor
          start={t.start}
          time={t.start_time}
          due={t.due}
          dueAfter={t.due_after}
          onSave={(s) => {
            if (!update(s ? { start: s.date, start_time: s.time ?? null } : { start: null }) || !s) return;
            startTipSeen(board.me);
          }}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === "due" && (
        <DueEditor
          due={t.due}
          dueAfter={t.due_after}
          start={t.start}
          startTime={t.start_time}
          endedAs={status === "done" || status === "dropped" ? STATUS[status] : null}
          others={(t.start_reminders?.length ?? 0) + (t.remind_at?.length ?? 0)}
          onSave={update}
          onClose={() => setPanel(null)}
        />
      )}
      {(panel === "pred" || panel === "succ") && (
        <TaskPicker
          task={t}
          dir={panel}
          onPick={(o) => (panel === "pred" ? actions.link(o.id, t.id) : actions.link(t.id, o.id))}
          onCreate={(title, folder) => actions.linkNew(t, panel, title, folder)}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === "doneAt" && t.done_at !== null && (
        <DoneAtEditor at={t.done_at} dropped={t.dropped} now={now} onClose={() => setPanel(null)} onSave={(done_at) => {
          if (done_at === t.done_at) return;
          const r = commit(completionTimeOps(board, t, done_at));
          if (r) snack({ text: t.dropped ? tr("已改放弃时间") : tr("已改完成时间"), action: tr("撤销"), onAction: () => undo(r.id) });
        }} />
      )}
      {panel === "completions" && t.completions && (
        <Completions records={board.completions(t.id)} count={t.completions.count} now={now} onClose={() => setPanel(null)} onSave={(c, done) => {
          if (c.done === done) return;
          const r = commit(completionDateOps(board, t, c, done));
          if (r) snack({ text: tr("已改完成日期"), action: tr("撤销"), onAction: () => undo(r.id) });
        }} />
      )}
    </div>
  );
}

function DoneAtEditor({ at, dropped, now, onSave, onClose }: { at: number; dropped: boolean; now: Date; onSave(at: number): void; onClose(): void }) {
  const [date, setDate] = useState(() => isoDate(new Date(at)));
  const [time, setTime] = useState(() => isoTime(new Date(at)));
  const today = isoDate(now);
  const [error, setError] = useState(false);
  const save = () => {
    const picked = new Date(`${date}T${time}`).getTime();
    if (picked > Date.now()) return setError(true);
    onSave(date === isoDate(new Date(at)) && time === isoTime(new Date(at)) ? at : picked);
    onClose();
  };
  return (
    <Modal title={dropped ? tr("放弃时间") : tr("完成时间")} onClose={onClose} footer={
      <>
        {error && <p className="form-error" role="alert">{tr("时间不能晚于现在")}</p>}
        <button className="filled-btn" onClick={save}>{tr("保存")}</button>
      </>
    }>
      <DatePicker value={date} max={today} onChange={(d) => {
        setDate(d);
        if (d === today && time > isoTime(now)) setTime(isoTime(now));
        setError(false);
      }} />
      <div className="group">
        <TimeRow value={time} max={date === today ? isoTime(now) : undefined} onChange={(t) => {
          if (date === today && t > isoTime(now)) return setError(true);
          setTime(t);
          setError(false);
        }} />
      </div>
    </Modal>
  );
}

/** The times a repeating task was done, the latest first, `count` in all: those done before there were
 * records are only counted. */
function Completions({ records, count, now, onClose, onSave }: { records: Completion[]; count: number; now: Date; onClose(): void; onSave(record: Completion, date: string): void }) {
  const [editing, setEditing] = useState<Completion | null>(null);
  const [date, setDate] = useState("");
  if (editing) {
    return (
      <Modal title={tr("完成日期")} onClose={() => setEditing(null)}>
        <DatePicker value={date} max={isoDate(now)} onChange={setDate} onPicked={(picked) => {
          onSave(editing, picked);
          setEditing(null);
        }} />
      </Modal>
    );
  }
  const unrecorded = count - records.length;
  return (
    <Modal title={tr("完成记录")} onClose={onClose}>
      <div className="group">
        {records.map((c) => (
          <button key={`${c.due} ${c.again}`} className="row prop" onClick={() => { setEditing(c); setDate(c.done); }}>
            <div className="row-inner controls">
              <span className="row-name">{upperFirst(formatDay(day(c.done).getTime(), now))}</span>
              <span className="row-value">
                {tr("截止{{v1}} · {{v2}}", { v1: formatDue({ date: c.due }, now), v2: lateness(c) })}
              </span>
            </div>
          </button>
        ))}
      </div>
      {unrecorded > 0 && <p className="group-note">{tr("更早的 {{count}} 次没有记录", { count: unrecorded })}</p>}
    </Modal>
  );
}

/** A property of the task; one without `onClick` is only shown. `side` is a button of its own at the
 * end, beside the part that takes the click. */
export function Prop({
  icon,
  label,
  value,
  note,
  cls = "",
  onClick,
  side,
}: {
  icon: LucideIcon;
  label: string;
  value: ReactNode;
  /** A line under the value, smaller. */
  note?: ReactNode;
  cls?: string;
  onClick?(): void;
  side?: ReactNode;
}) {
  const parts = (
    <>
      <Icon of={icon} />
      <span className="row-name">{label}</span>
      <span className={`row-value long ${cls}`}>
        {value}
        {note && <small className="prop-note">{note}</small>}
      </span>
    </>
  );
  if (side)
    return (
      <div className="row prop prop-split">
        <div className="row-inner">
          {onClick ? (
            <button className="prop-main" onClick={onClick}>
              {parts}
            </button>
          ) : (
            <span className="prop-main">{parts}</span>
          )}
          {side}
        </div>
      </div>
    );
  const inner = <div className="row-inner">{parts}</div>;
  return onClick ? (
    <button className="row prop" onClick={onClick}>
      {inner}
    </button>
  ) : (
    <div className="row prop">{inner}</div>
  );
}

/** `共 12 次，上次是昨天`, `共 12 次，今天已完成`. */
function completionsLabel(t: Task, now: Date): string {
  if (!t.completions) return tr("暂无完成记录");
  const { count, last } = t.completions;
  return tr("共 {{count}} 次，{{v1}}", { count, v1: doneToday(t, isoDate(now)) ? tr("今天已完成") : tr("上次是{{v1}}", { v1: formatDay(day(last).getTime(), now) }) });
}

/** Files dropped on the details are added to the task; while they are dragged over, `on`. One dropped
 * in the description's editor is added there, which also refers to it. Files pasted while nothing
 * that takes text has the focus are added too. None of it without `add`, where the task can only be viewed. */
function useFileDrop(task: TaskId, add: ((files: File[]) => unknown) | null) {
  const [on, setOn] = useState(false);
  // Entering a child of the details leaves the one before.
  const depth = useRef(0);
  const latest = useRef(add);
  useEffect(() => {
    latest.current = add;
  });
  const taking = add !== null;
  useEffect(() => {
    if (!taking) return;
    const paste = (e: ClipboardEvent) => {
      const files = filesIn(e.clipboardData);
      if (!files.length || (e.target as Element).closest("input, textarea, [contenteditable]")) return;
      e.preventDefault();
      latest.current?.(files);
    };
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, [task, taking]);
  // Not those over a dialog opened from here, which come by React's tree too: they are the quick add's.
  const ours = (e: React.DragEvent) => draggingFiles(e) && e.target instanceof Node && e.currentTarget.contains(e.target);
  const handlers = {
    onDragEnter: (e: React.DragEvent) => {
      if (!ours(e)) return;
      depth.current++;
      setOn(true);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (ours(e) && --depth.current === 0) setOn(false);
    },
    onDragOver: (e: React.DragEvent) => ours(e) && e.preventDefault(),
    onDrop: (e: React.DragEvent) => {
      if (!ours(e)) return;
      depth.current = 0;
      setOn(false);
      // The description's editor has taken them.
      if (e.defaultPrevented) return;
      e.preventDefault();
      latest.current?.(filesIn(e.dataTransfer));
    },
  };
  return { on, handlers: taking ? handlers : {} };
}

/** A task's prerequisites or the tasks after it, under `title`. `edit`: removing and adding them, unless
 * the task can only be viewed; then the section is there only with some. */
export function Links({
  title,
  note,
  board,
  list,
  onOpen,
  edit,
}: {
  title: string;
  note: string;
  board: Board;
  list: Task[];
  onOpen(t: Task): void;
  edit: false | { remove(t: Task): void; add(): void; label: string };
}) {
  const color = useTaskColor();
  if (!edit && !list.length) return null;
  return (
    <>
      <div className="d-sec">
        <div>
          <h3>{title}</h3>
          <p>{note}</p>
        </div>
      </div>
      <div className="group">
        {list.map((o) => {
          const status = board.status(o);
          return (
            <div key={o.id} className={`row dep ${status}`} onClick={() => onOpen(o)}>
              <div className="row-inner">
                <span {...tint(`dot ${status}`, color(o))} />
                <button type="button" className="dep-main">
                  <span className="dep-title">{o.title}</span>
                  <span className="dep-path">{board.place(o.folder_id)}</span>
                </button>
                {edit && (
                  <Tip label={tr("移除此依赖")}>
                    <button
                      className="icon-btn sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        edit.remove(o);
                      }}
                    >
                      <Icon of={X} size={16} />
                    </button>
                  </Tip>
                )}
              </div>
            </div>
          );
        })}
        {edit && (
          <button className="row add-row" onClick={edit.add}>
            <div className="row-inner">
              <Icon of={Plus} />
              {edit.label}
            </div>
          </button>
        )}
      </div>
    </>
  );
}

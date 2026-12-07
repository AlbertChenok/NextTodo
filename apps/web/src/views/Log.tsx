// The change log (docs/ui/history.md): the batches the user sees, newest first, of the last week until
// asked for more, today's, yesterday's and those before apart, each opened to be undone; or only those
// that delete something. As the `log` tool gives them, fetched from the top again as changes come in,
// and undone by the `undo` tool: the local log has only the latest.

import { ArrowRight, Ban, Check, ChevronDown, type LucideIcon, Pencil, Plus, Repeat, RotateCcw, Sparkles, Trash2, Undo2 } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocation, useSearchParams } from "wouter";
import { api } from "../api/http";
import type { ChangedField } from "../api/types/ChangedField";
import type { LogBatch } from "../api/types/LogBatch";
import type { LogItem } from "../api/types/LogItem";
import { dateOf, formatMoment, isoDate, isoTime, upperFirst } from "../domain/dates";
import { useSession, useView } from "../session";
import { Seg } from "../ui/controls";
import { Modal, forUser, useFeedback } from "../ui/feedback";
import { Fold, FoldTitle } from "../ui/fold";
import { useNow } from "../ui/hooks";
import { Icon } from "../ui/icons";
import { type LogGroup, setGroupClosed, useClosedGroups } from "./closed-groups";
import { LookValue } from "./folder-look";
import { tr } from "../i18n";

const PAGE = 50;

/** How far back the list goes until asked for more. */
const RECENT_MS = 7 * 24 * 3600_000;
/** How soon after each other the same change to one task after another goes with the last. */
const BURST_MS = 10 * 60_000;

const log = async (args: { limit?: number; deleted?: boolean; before?: number; batch?: number }) =>
  (await api<{ data: LogBatch[] }>("POST", "/tools/log", args)).data;

const page = (deleted: boolean, before?: number) => log({ limit: PAGE, deleted, before });

export function LogPage() {
  const { store } = useSession();
  const seq = useSyncExternalStore(store.subscribe, () => store.since);
  const { snack } = useFeedback();
  const now = useNow();
  const { board } = useView();
  const closed = useClosedGroups(board.me);
  const [deleted, setDeleted] = useState(false);
  /** Whether those older than a week show too. */
  const [older, setOlder] = useState(false);
  /** The batches shown and whether there are older ones; none while the first page comes. */
  const [shown, setShown] = useState<{ batches: LogBatch[]; more: boolean } | null>(null);
  const batches = shown?.batches ?? null;
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [undoing, setUndoing] = useState<ReadonlySet<number>>(new Set());
  /** The batches in runs gone together that are opened: a run stays open as more join it. */
  const [unfolded, setUnfolded] = useState<ReadonlySet<number>>(new Set());
  /** The batch whose details are open. */
  const [open, setOpen] = useState<number | null>(null);
  // `?batch=12`, as 查看 on a snackbar of what was added has it: that batch open.
  const [params] = useSearchParams();
  const [location, navigate] = useLocation();
  const linked = Number(params.get("batch") ?? NaN);
  if (Number.isInteger(linked) && linked !== open) setOpen(linked);
  useEffect(() => {
    if (Number.isInteger(linked)) navigate(location, { replace: true });
  }, [linked, location, navigate]);
  /** Answers to what was asked for another list are dropped: before the filter changed, changes
   * came in or the first page came. */
  const asked = useRef(0);
  /** The oldest batch shown: changes coming in fetch the list again as far back, keeping the place. */
  const oldest = useRef<number>(undefined);
  useEffect(() => {
    oldest.current = batches?.at(-1)?.batch;
  }, [batches]);

  useEffect(() => {
    const at = ++asked.current;
    const back = oldest.current;
    void (async () => {
      let list = await page(deleted);
      let full = list.length === PAGE;
      while (full && back !== undefined && list[list.length - 1].batch > back && at === asked.current) {
        const next = await page(deleted, list[list.length - 1].batch);
        list = [...list, ...next];
        full = next.length === PAGE;
      }
      const fresh = back === undefined ? list : list.filter((b) => b.batch >= back);
      return { fresh, more: full || fresh.length < list.length };
    })().then(
      ({ fresh, more }) => {
        if (at !== asked.current) return;
        asked.current++;
        // A page loaded meanwhile stays, and whether there are more after it.
        setShown((s) =>
          back !== undefined && s?.batches.length && s.batches[s.batches.length - 1].batch < back
            ? { batches: [...fresh, ...s.batches.filter((b) => b.batch < back)], more: s.more }
            : { batches: fresh, more },
        );
        setFailed(null);
      },
      (e: unknown) => at === asked.current && setFailed(forUser(tr("读取改动记录"), e)),
    );
  }, [deleted, seq, tries]);

  const loadMore = (list: LogBatch[]) => {
    const at = asked.current;
    setLoading(true);
    page(deleted, list[list.length - 1].batch)
      .then(
        (next) => {
          if (at !== asked.current) return;
          setShown((s) => s && { batches: [...s.batches, ...next], more: next.length === PAGE });
        },
        (e: unknown) => at === asked.current && snack(forUser(tr("读取改动记录"), e)),
      )
      .finally(() => setLoading(false));
  };

  /** Whether it changed something. */
  const undo = (batch: number) => {
    setUndoing((s) => new Set(s).add(batch));
    // Its changes (docs/agent.md#输出): none when what the batch changed is gone or changed back.
    return api<{ data: { changes: unknown[] } }>("POST", "/tools/undo", { batch })
      .then(
        ({ data }) => {
          const changed = data.changes.length > 0;
          if (changed) setShown((s) => s && { ...s, batches: s.batches.map((b) => (b.batch === batch ? { ...b, undone: true } : b)) });
          snack(changed ? tr("已撤销") : tr("没有变化"));
          return changed;
        },
        (e: unknown) => {
          snack(forUser(tr("撤销"), e));
          return false;
        },
      )
      .finally(() =>
        setUndoing((s) => {
          const left = new Set(s);
          left.delete(batch);
          return left;
        }),
      );
  };

  const recent = older ? batches : batches?.filter((b) => b.created_at >= now.getTime() - RECENT_MS);
  const hidden = recent && batches && recent.length < batches.length;
  const today = isoDate(now);
  const yesterday = isoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const groupOf = (b: LogBatch): LogGroup => {
    const day = isoDate(new Date(b.created_at));
    return day === today ? "log-today" : day === yesterday ? "log-yesterday" : "log-earlier";
  };
  const groups: [LogGroup, string][] = [
    ["log-today", tr("今天")],
    ["log-yesterday", tr("昨天")],
    ["log-earlier", tr("更早")],
  ];
  const when = (b: LogBatch) => (groupOf(b) === "log-earlier" ? dateOf(new Date(b.created_at), now) : isoTime(new Date(b.created_at)));
  return (
    <>
      <div style={{ marginInline: 16, marginBottom: 8 }}>
        <Seg<"all" | "deleted">
          label={tr("显示哪些")}
          items={[
            ["all", tr("全部")],
            ["deleted", tr("已删除")],
          ]}
          value={deleted ? "deleted" : "all"}
          onChange={(v) => {
            setShown(null);
            setOlder(false);
            setDeleted(v === "deleted");
          }}
        />
      </div>
      {failed ? (
        <p className="empty">
          {failed}
          <br />
          <button className="text-btn" onClick={() => setTries((n) => n + 1)}>
            {tr("重试")}
          </button>
        </p>
      ) : (
        recent &&
        !recent.length && (
          <p className="empty">{hidden ? (deleted ? tr("7 天内暂无删除") : tr("7 天内暂无改动")) : deleted ? tr("90 天内暂无删除") : tr("90 天内暂无改动")}</p>
        )
      )}
      {groups.map(([group, label]) => {
        const list = recent?.filter((b) => groupOf(b) === group) ?? [];
        const open = !closed.has(group);
        return (
          list.length > 0 && (
            <section key={group}>
              <FoldTitle label={label} open={open} folded={tr("{{count}} 条", { count: list.length })} onToggle={() => setGroupClosed(board.me, group, open)} />
              <Fold open={open}>
                <div className="group log-list">
                  {bursts(list).map((run) =>
                    run.length === 1 ? (
                      <LogRow key={run[0].batch} batch={run[0]} when={when(run[0])} onOpen={() => setOpen(run[0].batch)} />
                    ) : (
                      <Burst
                        key={run[0].batch}
                        run={run}
                        open={run.some((b) => unfolded.has(b.batch))}
                        onToggle={(open) =>
                          setUnfolded((s) => {
                            const now = new Set(s);
                            for (const b of run) if (open) now.add(b.batch);
                            else now.delete(b.batch);
                            return now;
                          })
                        }
                        when={when}
                        onOpen={setOpen}
                      />
                    ),
                  )}
                </div>
              </Fold>
            </section>
          )
        );
      })}
      {hidden ? (
        <button className="text-btn log-more" onClick={() => setOlder(true)}>
          {tr("查看 7 天前的改动")}
        </button>
      ) : (
        shown?.more && (
          <button className="text-btn log-more" disabled={loading} onClick={() => loadMore(shown.batches)}>
            {tr("加载更多")}
          </button>
        )
      )}
      {open !== null && (
        <LogDetail
          key={open}
          batch={open}
          listed={batches?.find((b) => b.batch === open)}
          undoing={undoing.has(open)}
          undo={() => undo(open)}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

/** What a batch did, as its icon, and how that looks. */
function iconOf(kind: string): [LucideIcon, string] {
  if (kind === "undo") return [Undo2, ""];
  if (kind === "task_done") return [Check, "done"];
  if (kind === "task_repeated") return [Repeat, ""];
  if (kind === "task_reopened") return [RotateCcw, ""];
  if (kind === "task_dropped") return [Ban, ""];
  if (kind.startsWith("job_")) return [Sparkles, ""];
  if (/_(created|added)$/.test(kind)) return [Plus, ""];
  if (/_(deleted|removed)$/.test(kind)) return [Trash2, "deleted"];
  if (/_(moved|sorted)$/.test(kind)) return [ArrowRight, ""];
  return [Pencil, ""];
}

/** `list` in runs: one source doing the same to one task after another, each soon after the last, goes
 * as one; the same task again begins another. */
function bursts(list: LogBatch[]): LogBatch[][] {
  const runs: LogBatch[][] = [];
  for (const b of list) {
    const run = runs.at(-1);
    const last = run?.at(-1);
    const joins =
      run &&
      last &&
      last.source === b.source &&
      last.head.kind === b.head.kind &&
      last.head.kind.startsWith("task_") &&
      last.head.task !== null &&
      b.head.task !== null &&
      !run.some((r) => r.head.task === b.head.task) &&
      !last.undone &&
      !b.undone &&
      last.created_at - b.created_at <= BURST_MS;
    if (joins) run.push(b);
    else runs.push([b]);
  }
  return runs;
}

/** A batch in the list: what it did to what, then how and who, and when. */
function LogRow({ batch: b, when, onOpen }: { batch: LogBatch; when: string; onOpen(): void }) {
  const [of, look] = iconOf(b.head.kind);
  return (
    <div className={`row log-row${b.undone ? " undone" : ""}`}>
      <button className="row-inner" onClick={onOpen}>
        <span className={`log-icon ${look}`}>
          <Icon of={of} size={16} />
        </span>
        <span className="log-main">
          <span className="log-title">{b.head.title}</span>
          <span className="log-sub">{[b.undone && tr("已撤销"), b.head.detail, b.source].filter(Boolean).join(" · ")}</span>
        </span>
        <span className="log-time">{when}</span>
      </button>
    </div>
  );
}

/** Batches that went together, as one row that opens into them. */
function Burst({ run, open, onToggle, when, onOpen }: { run: LogBatch[]; open: boolean; onToggle(open: boolean): void; when(b: LogBatch): string; onOpen(batch: number): void }) {
  const [first] = run;
  const [of, look] = iconOf(first.head.kind);
  const names = run
    .slice(0, 3)
    .map((b) => b.head.title)
    .join(tr("、"));
  return (
    <>
      <div className="row log-row">
        <button className="row-inner" aria-expanded={open} onClick={() => onToggle(!open)}>
          <span className={`log-icon ${look}`}>
            <Icon of={of} size={16} />
          </span>
          <span className="log-main">
            <span className="log-title">{upperFirst(tr("{{verb}} {{count}} 项", { count: run.length, verb: first.head.verb }))}</span>
            <span className="log-sub">{[run.length > 3 ? tr("{{items}} 等", { items: names }) : names, first.source].join(" · ")}</span>
          </span>
          <span className="log-time">
            {when(first)}
            <Icon of={ChevronDown} size={14} />
          </span>
        </button>
      </div>
      <Fold open={open}>
        {run.map((b) => (
          <LogRow key={b.batch} batch={b} when={when(b)} onOpen={() => onOpen(b.batch)} />
        ))}
      </Fold>
    </>
  );
}

/** A batch in full: who, when and every change, to be undone here too; as listed while it comes, if it is. */
function LogDetail({ batch, listed, undoing, undo, onClose }: { batch: number; listed?: LogBatch; undoing: boolean; undo(): Promise<boolean>; onClose(): void }) {
  const { store } = useSession();
  const seq = useSyncExternalStore(store.subscribe, () => store.since);
  const now = useNow();
  const [full, setFull] = useState<LogBatch | null>(null);
  /** No longer in the log: older than it keeps. */
  const [gone, setGone] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    log({ batch }).then(
      (found) => {
        if (!live) return;
        setFull(found.length ? found[0] : null);
        setGone(!found.length);
        setFailed(null);
      },
      (e: unknown) => live && setFailed(forUser(tr("读取改动详情"), e)),
    );
    return () => {
      live = false;
    };
  }, [batch, seq, tries]);
  const b = full ?? listed;
  // A server older than the app gives a line for each kind of change only.
  const items = full && (full.items ?? full.changes.map((text): LogItem => ({ text, change: "updated", fields: [] })));
  const fact = (name: string, value: string) => (
    <div className="row prop">
      <div className="row-inner controls">
        <span className="row-name">{name}</span>
        <span className="row-value">{value}</span>
      </div>
    </div>
  );
  return (
    <Modal
      title={tr("改动详情")}
      onClose={onClose}
      footer={
        <button className="text-btn" disabled={!b || b.undone || undoing || gone} onClick={() => void undo().then((changed) => changed && setFull((f) => f && { ...f, undone: true }))}>
          {b?.undone ? tr("已撤销") : tr("撤销")}
        </button>
      }
    >
      <div className="group">
        {b && fact(tr("来源"), b.source)}
        {b && fact(tr("时间"), formatMoment(b.created_at, now))}
        {fact(tr("批次"), String(batch))}
        {full?.undoes != null && fact(tr("撤销的批次"), String(full.undoes))}
      </div>
      <h2 className="group-title">{tr("改动")}</h2>
      {items ? (
        items.length ? (
          items.map((item, i) => <Changed key={i} item={item} />)
        ) : (
          <div className="group">
            <div className="row prop">
              <div className="row-inner">{tr("没有变化")}</div>
            </div>
          </div>
        )
      ) : gone ? (
        <p className="empty">{tr("这个批次已不在改动记录里")}</p>
      ) : failed ? (
        <p className="empty">
          {failed}
          <br />
          <button className="text-btn" onClick={() => setTries((n) => n + 1)}>
            {tr("重试")}
          </button>
        </p>
      ) : (
        <p className="empty">{tr("正在读取…")}</p>
      )}
    </Modal>
  );
}

/** What a change did to one thing: its line, then each field, as it was, struck through, and as it became;
 * of one added or deleted, as it was added or deleted. */
function Changed({ item }: { item: LogItem }) {
  return (
    <div className="group log-item">
      <div className="row prop">
        <div className="row-inner">{item.text}</div>
      </div>
      {item.fields.map((f) => (
        <div key={f.field} className="row prop">
          {f.field === "order" ? (
            <div className="row-inner">{tr("调整了顺序")}</div>
          ) : (
            <div className="row-inner log-field">
              <span className="log-name">{f.name}</span>
              {item.change !== "created" && <FieldValue field={f.field} value={f.before} was={item.change === "updated"} />}
              {item.change !== "deleted" && <FieldValue field={f.field} value={f.after} />}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function FieldValue({ field, value, was = false }: { field: ChangedField; value: string | null; was?: boolean }) {
  const className = `log-value${was ? " was" : ""}`;
  if (value === null) return <span className={className}>{tr("无")}</span>;
  if (field === "color" || field === "icon") {
    return (
      <span className={className}>
        <LookValue field={field} code={value} />
      </span>
    );
  }
  if (field === "description") return <Clamped text={value} className={className} />;
  if (field === "done_at") return <span className={className}>{formatMoment(Number(value), new Date())}</span>;
  return <span className={className}>{value}</span>;
}

/** A description as it was or became: 4 lines, the rest a tap away. */
function Clamped({ text, className }: { text: string; className: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  // Measured cut short, as wide as it is now: a narrower dialog wraps it to more lines.
  useLayoutEffect(() => {
    if (open) return;
    const el = ref.current!;
    const measure = () => setLong(el.scrollHeight > el.clientHeight);
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(el);
    return () => resized.disconnect();
  }, [text, open]);
  return (
    <>
      <span ref={ref} className={`${className}${open ? "" : " clamped"}`}>
        {text}
      </span>
      {long && (
        <button type="button" className="text-btn log-open" onClick={() => setOpen(!open)}>
          {open ? tr("收起") : tr("展开")}
        </button>
      )}
    </>
  );
}

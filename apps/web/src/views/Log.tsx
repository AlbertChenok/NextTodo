// The change log (docs/ui/history.md): the batches the user sees, newest first, by day, each to be
// undone; or only those that delete something. As the `log` tool gives them, fetched from the top
// again as changes come in, and undone by the `undo` tool: the local log has only the latest.

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocation, useSearchParams } from "wouter";
import { api } from "../api/http";
import type { ChangedField } from "../api/types/ChangedField";
import type { LogBatch } from "../api/types/LogBatch";
import type { LogItem } from "../api/types/LogItem";
import { formatDay, formatMoment, isoTime, upperFirst } from "../domain/dates";
import { useSession } from "../session";
import { Seg } from "../ui/controls";
import { Modal, forUser, useFeedback } from "../ui/feedback";
import { useNow } from "../ui/hooks";
import { LookValue } from "./folder-look";
import { tr } from "../i18n";

const PAGE = 50;

const log = async (args: { limit?: number; deleted?: boolean; before?: number; batch?: number }) =>
  (await api<{ data: LogBatch[] }>("POST", "/tools/log", args)).data;

const page = (deleted: boolean, before?: number) => log({ limit: PAGE, deleted, before });

export function LogPage() {
  const { store } = useSession();
  const seq = useSyncExternalStore(store.subscribe, () => store.since);
  const { snack } = useFeedback();
  const now = useNow();
  const [deleted, setDeleted] = useState(false);
  /** The batches shown and whether there are older ones; none while the first page comes. */
  const [shown, setShown] = useState<{ batches: LogBatch[]; more: boolean } | null>(null);
  const batches = shown?.batches ?? null;
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [undoing, setUndoing] = useState<ReadonlySet<number>>(new Set());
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

  const days = new Map<string, LogBatch[]>();
  for (const b of batches ?? []) {
    const day = upperFirst(formatDay(b.created_at, now));
    days.set(day, [...(days.get(day) ?? []), b]);
  }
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
        batches &&
        !batches.length && <p className="empty">{deleted ? tr("90 天内暂无删除") : tr("90 天内暂无改动")}</p>
      )}
      {[...days].map(([day, list]) => (
        <section key={day}>
          <h2 className="group-title">{day}</h2>
          <div className="group">
            {list.map((b) => (
              <div className="row" key={b.batch}>
                <div className="row-inner">
                  <button className="folder-main" onClick={() => setOpen(b.batch)}>
                    <span>{b.summary}</span>
                    <span className="folder-sub log-sub">
                      <span>{b.source}</span>
                      <span>{tr(" · {{v1}} · 批次 {{batch}}", { v1: isoTime(new Date(b.created_at)), batch: b.batch })}</span>
                    </span>
                  </button>
                  {b.undone ? (
                    <span className="folder-sub">{tr("已撤销")}</span>
                  ) : (
                    <button className="text-btn" disabled={undoing.has(b.batch)} onClick={() => void undo(b.batch)}>
                      {tr("撤销")}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}
      {shown?.more && (
        <button className="text-btn log-more" disabled={loading} onClick={() => loadMore(shown.batches)}>
          {tr("加载更多")}
        </button>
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

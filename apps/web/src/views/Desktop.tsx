// The desktop layout: folders on the left, which can be folded away, the list in the middle, and the
// open task's details on the right.

import { CalendarDays, ChevronLeft, ChevronRight, ChevronsDownUp, ChevronsUpDown, CircleCheck, History, ListChecks, Lock, PanelLeft, RefreshCw, Search } from "lucide-react";
import { Fragment, type MouseEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { Link, Redirect, useLocation, useSearchParams } from "wouter";
import type { FolderId } from "../api/types/FolderId";
import { formatToday } from "../domain/dates";
import { lockNow, usePrivacyLock } from "../lock";
import { useConnection, useSession, useView } from "../session";
import { back, useBack } from "../ui/back";
import { Tip } from "../ui/feedback";
import { Fold } from "../ui/fold";
import { useNow } from "../ui/hooks";
import { Icon } from "../ui/icons";
import { inSelection } from "../ui/menu";
import { BatchTools, batchTitle, useBatch } from "./batch";
import { useColumns } from "./columns";
import { Crumbs } from "./crumbs";
import { Detail } from "./Detail";
import { useTreeDrag } from "./drag";
import { FolderContextMenu, FolderMenu, usePlaceFolder } from "./FolderMenu";
import { CalendarBody, CalendarViewSeg, useCalendarPick, useCalendarView, useMonthTitles } from "./calendar";
import { setClosedFolders, setFolderClosed, useClosedFolders } from "./closed-folders";
import { DoneBody, FolderBody, FolderGraph, FolderViewSeg, NextBody, SearchResults } from "./lists";
import { FilterButton } from "./filter";
import { QuickAdd } from "./quick-add";
import { readyIn, useFilter } from "../next-filter";
import { folderUrl, settingsUrl, useFolderView, useRevealRequest, useSelection } from "./nav";
import { SettingsHome, SettingsPage, settingsTitle, useSectionAt } from "./Settings";
import { FolderGlyph, styled } from "./folder-look";
import { FolderName, SharedWith, sharer } from "./share";
import { useSyncNow } from "./DriveSync";
import * as local from "../local";
import { tr } from "../i18n";

/** What a click in the middle column is meant for; anywhere else there it closes the details. The
 * time grid's blank half hours and the month's days written with titles are picked, the column edges
 * dragged. */
const MEANT = "button, a, input, textarea, select, label, form, [role], [tabindex], .row, .tg, .cal-titles, .col-edge, svg";

export function Desktop({ onSignOut }: { onSignOut(): void }) {
  const [location, navigate] = useLocation();
  const { board } = useView();
  const [sideOpen, setSideOpen] = useState(true);
  const { selected, close } = useSelection();
  // As on phones, a task not here (yet) shows nothing: one opened from outside may still be on its way.
  const open = selected !== null && board.task(selected) !== undefined;
  const columns = useColumns({ sidebar: sideOpen, pane: open });
  useBack("panel", open ? close : null);
  // In the column itself: not on what a dialog opened from it puts over the page.
  const blank = (e: MouseEvent<HTMLElement>) => open && e.currentTarget.contains(e.target as Node) && !(e.target as Element).closest(MEANT);
  // Esc closes what is open over the page, the latest first, as back does on Android: the details, the
  // graph's linking, which then leaves Esc alone. Not what a field, a dialog or a menu takes.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !(e.target as Element).closest("input, textarea") && back("panel")) e.preventDefault();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);
  // The pane keeps showing the task it was closed on while it slides away, and lets go of it after.
  const [shown, setShown] = useState(open ? selected : null);
  if (open && selected !== shown) setShown(selected);
  const now = useNow();
  const batch = useBatch();
  const [query, setQuery] = useState("");
  // Searching leaves the page the tasks were being chosen on.
  const search = (q: string) => {
    setQuery(q);
    batch.end();
  };
  // Quick add (`/?add`) is on the page of what to do next, the calendar on a day (`/calendar?view=`) and
  // a batch's details (`?batch=`) on theirs, which a search covers.
  const [params] = useSearchParams();
  if ((params.has("add") || params.has("batch") || (location === "/calendar" && params.has("view"))) && query) setQuery("");
  // And a task to show, on its folder's: each time it is asked, a search made while it waits staying.
  const request = useRevealRequest();
  const [asked, setAsked] = useState(request);
  if (request !== asked) {
    setAsked(request);
    if (request) setQuery("");
  }
  const [view] = useFolderView();
  const folder = location.match(/^\/folders\/([^/]+)$/)?.[1] ?? null;
  const section = useSectionAt(location);
  const at =
    location === "/done"
      ? "done"
      : location === "/calendar"
        ? "calendar"
        : location.startsWith("/folders")
          ? (folder ?? "root")
          : location.startsWith("/settings")
            ? "settings"
            : "next";

  let main: ReactNode;
  if (query.trim()) {
    main = (
      <Page title={tr("搜索")}>
        <SearchResults query={query} now={now} />
      </Page>
    );
  } else if (at === "next") {
    main = (
      <Page
        title={tr("接下来")}
        crumbs={formatToday(now)}
        actions={
          <div className="head-actions">
            <FilterButton page="next" />
          </div>
        }
        add={<QuickAdd key="next" />}
      >
        <NextBody now={now} />
      </Page>
    );
  } else if (at === "settings") {
    main =
      section === undefined ? (
        <Redirect to={settingsUrl()} replace />
      ) : (
        <Page
          title={section ? settingsTitle(section) : tr("设置")}
          crumbs={
            section && (
              <Link className="crumb-back" to={settingsUrl()}>
                <Icon of={ChevronLeft} size={16} />
                {tr("设置")}
              </Link>
            )
          }
          narrow="settings"
        >
          {section ? <SettingsPage section={section} onSignOut={onSignOut} /> : <SettingsHome />}
        </Page>
      );
  } else if (at === "done") {
    const any = board.snapshot.tasks.some((t) => t.done_at !== null && board.mine(t));
    const actions = batch.on ? (
      <BatchTools />
    ) : (
      any && (
        <div className="head-actions">
          <Tip label={tr("批量操作")}>
            <button className="icon-btn" onClick={() => batch.start()}>
              <Icon of={ListChecks} />
            </button>
          </Tip>
        </div>
      )
    );
    main = (
      <Page title={batch.on ? batchTitle(batch.tasks.length) : tr("已完成")} actions={actions}>
        <DoneBody now={now} />
      </Page>
    );
  } else if (at === "calendar") {
    main = <CalendarPage now={now} />;
  } else if (at !== "root" && !board.folder(at)) {
    main = <Redirect to="/folders" replace />;
  } else {
    const f = at === "root" ? null : board.folder(at)!;
    const id = f?.id ?? null;
    const title = batch.on ? batchTitle(batch.tasks.length) : board.folderName(id);
    const actions = batch.on ? (
      <BatchTools />
    ) : (
      <div className="head-actions">
        <SharedWith folder={id} />
        <FolderViewSeg />
        <FolderMenu folder={id} />
      </div>
    );
    const by = f && sharer(board, f.id);
    const viewing = !board.editable(id) && tr(" · 只能看");
    const crumbs = by ? (
      tr("{{v1}} 共享{{v2}}", { v1: board.name(by), v2: viewing || "" })
    ) : (
      f && (
        <>
          <Crumbs board={board} folder={f.parent_id} go={(to) => navigate(folderUrl(to))} />
          {viewing}
        </>
      )
    );
    const icon = !batch.on && styled(board, id) && <FolderGlyph board={board} id={id} size={24} className="title-ic" />;
    main =
      view === "graph" ? (
        <Page title={title} icon={icon} crumbs={crumbs} actions={actions} scroll={false}>
          <FolderGraph folder={id} across now={now} />
        </Page>
      ) : (
        <Page title={title} icon={icon} crumbs={crumbs} actions={actions} add={!batch.on && !viewing && <QuickAdd key={at} folder={id} />}>
          <FolderBody key={at} folder={id} now={now} />
        </Page>
      );
  }

  const label = tr("{{v1}}左侧栏", { v1: sideOpen ? tr("收起") : tr("展开") });
  return (
    <div
      className={`desk-cols${sideOpen ? "" : " side-closed"}${open ? "" : " pane-closed"}${columns.dragging ? " resizing" : ""}`}
      style={{ "--sidebar": `${columns.shown.sidebar}px`, "--pane": `${columns.shown.pane}px` }}
      onTransitionEnd={(e) => e.target === e.currentTarget && !open && setShown(null)}
    >
      <Sidebar at={query.trim() ? null : at} query={query} setQuery={search} />
      <main
        className={`main${batch.on ? " choosing" : ""}`}
        onClick={(e) => blank(e) && close()}
        onContextMenu={(e) => blank(e) && !inSelection(e.target as Node) && close()}
      >
        {sideOpen && <div className="col-edge sidebar-edge" {...columns.edge("sidebar")} />}
        {open && <div className="col-edge pane-edge" {...columns.edge("pane")} />}
        <div className="main-tools" data-tauri-drag-region="deep">
          <Tip label={label}>
            <button className="icon-btn" onClick={() => setSideOpen(!sideOpen)} aria-pressed={sideOpen}>
              <Icon of={PanelLeft} />
            </button>
          </Tip>
        </div>
        {/* Each place a page of its own, which fades in. */}
        <Fragment key={query.trim() ? "search" : `${at} ${section} ${view}`}>{main}</Fragment>
      </main>
      <aside className="detail-pane" inert={!open}>
        <div className="pane-inner">{shown && <Detail key={shown} id={shown} now={now} closing={!open} onClose={close} />}</div>
      </aside>
    </div>
  );
}

function CalendarPage({ now }: { now: Date }) {
  const [view, setView] = useCalendarView();
  const pick = useCalendarPick(now, view);
  const [titled] = useMonthTitles();
  // Where the month and the buttons beside it go: the title row, the month the title, to leave the
  // calendar the height.
  const [head, setHead] = useState<HTMLDivElement | null>(null);
  return (
    <Page
      actions={
        <>
          <div ref={setHead} className="head-bar" />
          <div className="head-actions">
            <CalendarViewSeg />
          </div>
        </>
      }
      add={<QuickAdd key="calendar" on={pick.picked} at={pick.at} writing={pick.writing} hide={view === "year"} onDay={pick.pick} />}
      narrow={view !== "time" && !(view === "month" && titled) ? "calendar" : undefined}
    >
      <CalendarBody now={now} view={view} onView={setView} pick={pick} head={head} />
    </Page>
  );
}

/** A page in the middle column; `narrow`, its title above the one column of the settings, or of the
 * calendar, a little wider. With no `title`, its `actions` hold one. */
function Page(p: {
  title?: string;
  /** Before the title: a folder's, when it has a colour or icon chosen. */
  icon?: ReactNode;
  crumbs?: ReactNode;
  actions?: ReactNode;
  add?: ReactNode;
  scroll?: boolean;
  narrow?: "settings" | "calendar";
  children: ReactNode;
}) {
  const { title, icon, crumbs, actions, add, scroll = true, children } = p;
  return (
    <>
      <header className={`main-head${p.narrow ? " narrow" : ""}${p.narrow === "calendar" ? " cal-narrow" : ""}`} data-tauri-drag-region="deep">
        {title !== undefined && (
          <div>
            <div className="crumbs">{crumbs}</div>
            <h1 className="main-title">
              {icon}
              {title}
            </h1>
          </div>
        )}
        {actions}
      </header>
      {add}
      {scroll ? <div className="main-scroll">{children}</div> : children}
    </>
  );
}

function Sidebar({ at, query, setQuery }: { at: FolderId | "next" | "done" | "calendar" | "root" | "settings" | null; query: string; setQuery(q: string): void }) {
  const { board } = useView();
  const listed = useFilter(board, "next");
  const [, navigate] = useLocation();
  const collapsed = useClosedFolders(board.me);
  // Folded all the way, whether or not the root is: folding them all leaves it open, showing the first level.
  const nested = board.folderTree().filter((f) => f !== null && board.subfolders(f).length > 0);
  const folded = nested.every((f) => collapsed.has(f));
  const go = (to: string) => {
    setQuery("");
    navigate(to);
  };
  const scroll = useRef<HTMLDivElement>(null);
  const place = usePlaceFolder();
  useTreeDrag(scroll, {
    canPlace: (folder, parent) => board.canMove(folder, parent),
    place,
    unfold: (id) => setFolderClosed(board.me, id, false),
  });
  // The root first, with the folders inside it; then each folder others share with the user, which
  // stays where it is, with who shares it.
  const tree = (id: FolderId | null, parent: FolderId | null, depth: number): ReactNode => {
    const kids = board.subfolders(id);
    const open = !collapsed.has(id);
    const count = board.within(id).filter((t) => t.done_at === null).length;
    const theirs = id && sharer(board, id);
    return (
      <div key={id ?? "root"}>
        <FolderContextMenu folder={id}>
          <button
            className={`sb-item${at === (id ?? "root") ? " on" : ""}`}
            style={{ paddingLeft: 10 + depth * 18 }}
            data-into={id ?? ""}
            data-parent={parent ?? ""}
            data-depth={depth}
            data-fixed={theirs || !board.editable(id) ? "" : undefined}
            data-closed={kids.length && !open ? "" : undefined}
            onClick={() => go(folderUrl(id))}
          >
            <span
              className={`tw${kids.length && open ? " open" : ""}`}
              onClick={(e) => {
                if (!kids.length) return;
                e.stopPropagation();
                setFolderClosed(board.me, id, open);
              }}
            >
              {kids.length > 0 && <Icon of={ChevronRight} size={14} width={2.2} />}
            </span>
            <FolderGlyph board={board} id={id} />
            <span className="truncate">
              <FolderName board={board} id={id} />
            </span>
            <span className="count">{count || ""}</span>
          </button>
        </FolderContextMenu>
        {kids.length > 0 && <Fold open={open}>{kids.map((f) => tree(f.id, id, depth + 1))}</Fold>}
      </div>
    );
  };
  return (
    <nav className="sidebar">
      <div className="sb-inner">
        <div className="sb-head" data-tauri-drag-region="deep">
          <span className="brand">
            <img className="brand-mark" src={`${import.meta.env.BASE_URL}icon.svg`} alt="" />
            NextTodo
          </span>
        </div>
        <label className="search">
          <Icon of={Search} size={18} />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("搜索")} autoComplete="off" />
        </label>
        <div className="sb-scroll" ref={scroll}>
          <button className={`sb-item${at === "next" ? " on" : ""}`} onClick={() => go("/")}>
            <span className="tw" />
            <Icon of={CircleCheck} size={18} />
            <span>{tr("接下来")}</span>
            <span className="count">{readyIn(board, listed).length}</span>
          </button>
          <button className={`sb-item${at === "done" ? " on" : ""}`} onClick={() => go("/done")}>
            <span className="tw" />
            <Icon of={History} size={18} />
            <span>{tr("已完成")}</span>
          </button>
          <button className={`sb-item${at === "calendar" ? " on" : ""}`} onClick={() => go("/calendar")}>
            <span className="tw" />
            <Icon of={CalendarDays} size={18} />
            <span>{tr("日历")}</span>
          </button>
          <div className="sb-label">
            {tr("文件夹")}
            {nested.length > 0 && (
              <Tip label={folded ? tr("全部展开") : tr("全部收起")}>
                <button className="icon-btn sb-fold" onClick={() => setClosedFolders(board.me, folded ? [] : nested)}>
                  <Icon of={folded ? ChevronsUpDown : ChevronsDownUp} size={16} />
                </button>
              </Tip>
            )}
          </div>
          {tree(null, null, 0)}
          {board.sharedWithMe().length > 0 && (
            <div data-theirs>
              <div className="sb-label">{tr("共享给我")}</div>
              {board.sharedWithMe().map((f) => tree(f.id, null, 0))}
            </div>
          )}
        </div>
        <div className="sb-foot">
          {local.inLocalMode() ? <LocalFoot on={at === "settings"} go={go} /> : <Foot on={at === "settings"} go={go} sub={null} />}
        </div>
      </div>
    </nav>
  );
}

/** The sidebar's bottom row: the user, who opens the settings, and the lock. */
function Foot({ on, go, sub, children }: { on: boolean; go(to: string): void; sub: { text: string; warn: boolean } | null; children?: ReactNode }) {
  const { pending } = useView();
  const { user } = useSession();
  const connection = useConnection();
  const lock = usePrivacyLock();
  return (
    <>
      <button className={`sb-user${on ? " on" : ""}`} onClick={() => go(settingsUrl())}>
        <span className="avatar">{[...user.display_name][0]}</span>
        <span className="folder-main">
          <span>{user.display_name}</span>
          {connection === "offline" ? (
            <span className="folder-sub">{pending ? tr("离线，{{count}} 项改动待同步", { count: pending }) : tr("离线")}</span>
          ) : (
            <span className={`folder-sub${sub?.warn ? " warn" : ""}`}>{sub?.text ?? tr("设置和令牌")}</span>
          )}
        </span>
      </button>
      {children}
      {lock && (
        <Tip label={tr("锁定")}>
          <button className="icon-btn" onClick={lockNow}>
            <Icon of={Lock} size={18} />
          </button>
        </Tip>
      )}
    </>
  );
}

/** In local mode, how syncing through a drive goes, under the name, and syncing now (docs/ui.md#同步状态);
 * apart, as it is looked at every few seconds. */
function LocalFoot({ on, go }: { on: boolean; go(to: string): void }) {
  const shown = useSyncNow();
  return (
    <Foot on={on} go={go} sub={shown}>
      {shown && !shown.stopped && (
        <Tip label={tr("立即同步")}>
          <button className={`icon-btn${shown.busy ? " spin" : ""}`} onClick={() => void shown.sync()}>
            <Icon of={RefreshCw} size={18} />
          </button>
        </Tip>
      )}
    </Foot>
  );
}

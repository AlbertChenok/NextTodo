// The phone layout: one page at a time with a tab bar, details in a bottom sheet.

import { CalendarDays, ChevronLeft, CircleCheck, Folder as FolderIcon, History, ListChecks, Search } from "lucide-react";
import { type ReactNode, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Redirect, useLocation, useSearchParams } from "wouter";
import type { FolderId } from "../api/types/FolderId";
import { formatToday } from "../domain/dates";
import { useConnection, useSession, useView } from "../session";
import { useBack } from "../ui/back";
import { useKeyboardUp } from "../ui/keyboard";
import { RootContext, Tip } from "../ui/feedback";
import { useNow } from "../ui/hooks";
import { Icon } from "../ui/icons";
import { Sheet } from "../ui/Sheet";
import { app } from "../api/http";
import { NextTodo } from "../mobile";
import { BackgroundTip } from "./Background";
import { BatchBar, BatchHead, useBatch } from "./batch";
import { CalendarBody, useCalendarPick, useCalendarView, useMonthTitles } from "./calendar";
import { Detail } from "./Detail";
import { FolderMenu } from "./FolderMenu";
import { FolderGlyph, styled } from "./folder-look";
import { SharedWith, sharer } from "./share";
import { DoneBody, FolderBody, FolderGraph, FolderViewSeg, NextBody, SearchResults } from "./lists";
import { FilterButton } from "./filter";
import { QuickAdd } from "./quick-add";
import { readyIn, useFilter } from "../next-filter";
import { folderUrl, type SettingsSection, settingsUrl, useFolderView, useRevealRequest, useSelection } from "./nav";
import { SettingsHome, SettingsPage, settingsTitle, useSectionAt } from "./Settings";
import { ConnectionNote } from "./status";
import { SyncLine } from "./DriveSync";
import * as local from "../local";
import { tr } from "../i18n";

export function Phone({ onSignOut }: { onSignOut(): void }) {
  const [location, navigate] = useLocation();
  const { board } = useView();
  const { user } = useSession();
  const { selected, close } = useSelection();
  const batch = useBatch();
  const now = useNow();
  const keyboard = useKeyboardUp();
  const [searching, setSearching] = useState(false);
  const folder = location.match(/^\/folders\/([^/]+)$/)?.[1] ?? null;
  const section = useSectionAt(location);
  const tab = location.startsWith("/folders")
    ? "folders"
    : location.startsWith("/settings")
      ? "settings"
      : location === "/calendar"
        ? "calendar"
        : "next";

  // Going deeper in a tab (into a folder, to what is done, to a section of the settings) slides the
  // new page in from the right; going back, the other way.
  const depth =
    tab === "next" ? Number(location === "/done") : tab === "settings" ? Number(!!section) : folder && board.folder(folder) ? board.depth(folder) : 0;
  const [page, setPage] = useState({ tab, depth, anim: "" });
  if (page.tab !== tab || page.depth !== depth) {
    const anim = tab === page.tab ? (depth > page.depth ? " anim-push" : " anim-pop") : "";
    setPage({ tab, depth, anim });
  }
  const anim = page.anim;

  let screen: ReactNode;
  if (location === "/done") screen = <DoneScreen key="done" anim={anim} now={now} />;
  else if (tab === "calendar") screen = <CalendarScreen key="calendar" anim={anim} now={now} />;
  else if (tab === "settings") {
    screen = section === undefined ? <Redirect to={settingsUrl()} replace /> : <SettingsScreen key={section ?? "home"} section={section} anim={anim} onSignOut={onSignOut} />;
  } else if (tab === "next") screen = <NextScreen key="next" anim={anim} now={now} />;
  else if (folder && !board.folder(folder)) screen = <Redirect to="/folders" replace />;
  else screen = <FolderScreen key={folder ?? "root"} anim={anim} folder={folder} now={now} onSearching={setSearching} />;

  const tabButton = (id: string, label: string, icon: typeof FolderIcon, to: string) => (
    <button className={`tab${tab === id ? " on" : ""}`} onClick={() => navigate(to)}>
      <span className="tab-ic">
        <Icon of={icon} size={22} />
      </span>
      {label}
    </button>
  );
  // The keyboard up, or a search going on, has the bottom of the page to itself: what sat on the tab bar,
  // the snackbar too, goes down to it.
  const away = !batch.on && (keyboard || searching);
  const root = useContext(RootContext);
  useLayoutEffect(() => {
    if (!root || !away) return;
    root.style.setProperty("--tabbar-h", "var(--safe-bottom)");
    return () => void root.style.removeProperty("--tabbar-h");
  }, [root, away]);
  return (
    <>
      {screen}
      {batch.on ? (
        <BatchBar />
      ) : away ? null : (
        <nav className="tabbar">
          {tabButton("next", tr("接下来"), CircleCheck, "/")}
          {tabButton("calendar", tr("日历"), CalendarDays, "/calendar")}
          {tabButton("folders", tr("文件夹"), FolderIcon, "/folders")}
          <button className={`tab${tab === "settings" ? " on" : ""}`} onClick={() => navigate(settingsUrl())}>
            <span className="tab-ic">
              <span className="avatar">{[...user.display_name][0]}</span>
            </span>
            {tr("设置")}
          </button>
        </nav>
      )}
      {selected && board.task(selected) && (
        <Sheet label={tr("事项详情")} onClose={close}>
          <Detail id={selected} now={now} onClose={close} />
        </Sheet>
      )}
    </>
  );
}

/** A page with a large title that gives way to a small one in a frosted bar once scrolled past.
 * With `fill`, the page doesn't scroll and its last child takes the height left, as the graph does.
 * With `pinned`, the large title stays at the top, and the bar stays empty. With `choosing`, its
 * tasks are being chosen, and the bar is for that. A page with no way back has a lower bar. */
function Screen(p: {
  title: string;
  nav?: ReactNode;
  anim?: string;
  fill?: boolean;
  pinned?: boolean;
  choosing?: boolean;
  children: ReactNode;
  after?: ReactNode;
}) {
  const { title, nav, anim = "", fill, pinned, choosing, children, after } = p;
  const [scrolled, setScrolled] = useState(false);
  return (
    <section className={`screen${nav ? "" : " top"}${scrolled && !pinned ? " scrolled" : ""}${pinned ? " pinned" : ""}${choosing ? " choosing" : ""}${anim}`}>
      <header className="nav" data-tauri-drag-region="deep">
        {choosing ? (
          <BatchHead />
        ) : (
          <>
            {nav ?? <span />}
            <span className="nav-title">{title}</span>
            <span />
          </>
        )}
      </header>
      <div className={`scroll${fill ? " fill" : ""}`} onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 36)}>
        {children}
      </div>
      {after}
    </section>
  );
}

/** The top bar's way back to the page above, which Android's back button takes too. */
function Back({ to, label }: { to: string; label: string }) {
  const [, navigate] = useLocation();
  const up = () => navigate(to);
  useBack("page", up);
  return (
    <button className="back-btn" onClick={up}>
      <Icon of={ChevronLeft} size={22} />
      <span>{label}</span>
    </button>
  );
}

function NextScreen({ anim, now }: { anim: string; now: Date }) {
  const { board } = useView();
  const listed = useFilter(board, "next");
  const connection = useConnection();
  const [, navigate] = useLocation();
  return (
    <Screen title={tr("接下来")} anim={anim} after={<QuickAdd floats />}>
      <div className="hero">
        <h1 className="large-title">{tr("接下来")}</h1>
        <span className="hero-actions">
          <Tip label={tr("搜索")}>
            <button className="icon-btn" onClick={() => navigate("/folders?search")}>
              <Icon of={Search} />
            </button>
          </Tip>
          <FilterButton page="next" />
          <Tip label={tr("已完成")}>
            <button className="icon-btn" onClick={() => navigate("/done")}>
              <Icon of={History} />
            </button>
          </Tip>
        </span>
      </div>
      <p className="subtitle">
        {tr("{{v1}}，{{count}} 项可做", { v1: formatToday(now), count: readyIn(board, listed).length })}
      </p>
      {local.inLocalMode() && <SyncLine />}
      <ConnectionNote connection={connection} />
      {app === "android" && <BackgroundTip />}
      <NextBody now={now} />
    </Screen>
  );
}

function CalendarScreen({ anim, now }: { anim: string; now: Date }) {
  const [view, setView] = useCalendarView();
  const [titled] = useMonthTitles();
  const pick = useCalendarPick(now, view);
  return (
    <Screen title={tr("日历")} anim={anim} pinned={view === "time" || (view === "month" && titled)} after={<QuickAdd key="calendar" on={pick.picked} at={pick.at} writing={pick.writing} hide={view === "year"} floats onDay={pick.pick} />}>
      <CalendarBody now={now} view={view} onView={setView} pick={pick} hero />
    </Screen>
  );
}

/** The settings' home page, or a section of them. */
function SettingsScreen({ section, anim, onSignOut }: { section: SettingsSection | null; anim: string; onSignOut(): void }) {
  const title = section ? settingsTitle(section) : tr("设置");
  return (
    <Screen title={title} nav={section && <Back to={settingsUrl()} label={tr("设置")} />} anim={anim}>
      <div className="hero">
        <h1 className="large-title">{title}</h1>
      </div>
      {section ? <SettingsPage section={section} onSignOut={onSignOut} /> : <SettingsHome />}
    </Screen>
  );
}

function DoneScreen({ anim, now }: { anim: string; now: Date }) {
  const { board } = useView();
  const batch = useBatch();
  const any = board.snapshot.tasks.some((t) => t.done_at !== null && board.mine(t));
  return (
    <Screen title={tr("已完成")} nav={<Back to="/" label={tr("接下来")} />} anim={anim} choosing={batch.on}>
      <div className="hero">
        <h1 className="large-title">{tr("已完成")}</h1>
        {any && !batch.on && (
          <Tip label={tr("批量操作")}>
            <button className="icon-btn" onClick={() => batch.start()}>
              <Icon of={ListChecks} />
            </button>
          </Tip>
        )}
      </div>
      <DoneBody now={now} />
    </Screen>
  );
}

/** A folder, or the root (`null`). The list and the graph share the page, so switching between them
 * changes only what is under the switch. The root is where the folders are reached from, so it is
 * always a list, with the search over all tasks. */
function FolderScreen({ folder, anim, now, onSearching }: { folder: FolderId | null; anim: string; now: Date; onSearching(on: boolean): void }) {
  const { board } = useView();
  const [view] = useFolderView();
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const searching = folder === null && (focused || query !== "");
  useEffect(() => {
    onSearching(searching);
    return () => onSearching(false);
  }, [searching, onSearching]);
  // From the search button of “接下来”: on Android with the keyboard up, which focusing alone does not bring.
  const field = useRef<HTMLInputElement>(null);
  const [params] = useSearchParams();
  const [location, navigate] = useLocation();
  const toSearch = params.has("search");
  useEffect(() => {
    if (!toSearch) return;
    field.current?.focus();
    if (app === "android") void NextTodo.showKeyboard();
    navigate(location, { replace: true });
  }, [toSearch, location, navigate]);
  // A task to show is on the root's list, which the search covers: ended each time it is asked, a
  // search made while it waits staying.
  const request = useRevealRequest();
  const [asked, setAsked] = useState(request);
  if (request !== asked) {
    setAsked(request);
    if (request) setQuery("");
  }
  const f = folder ? board.folder(folder)! : null;
  const title = f ? f.name : tr("文件夹");
  const nav = f && <Back to={folderUrl(f.parent_id)} label={f.parent_id ? board.folderName(f.parent_id) : tr("文件夹")} />;
  const batch = useBatch();
  const graph = f !== null && view === "graph";
  // Only to view: said over its subfolders' titles too (docs/ui/sharing.md).
  const viewing = !board.editable(folder);
  const by = f && (sharer(board, f.id) ?? (viewing ? board.ownerOf(f.id) : null));
  return (
    <Screen title={title} nav={nav} anim={anim} fill={graph} choosing={batch.on} after={!graph && !batch.on && !viewing && !searching && <QuickAdd folder={folder} floats />}>
      {by && (
        <p className="over-title">
          {tr("{{v1}} 共享", { v1: board.name(by) })}{viewing && tr(" · 只能看")}
        </p>
      )}
      <div className="hero">
        <h1 className="large-title">
          {styled(board, folder) && <FolderGlyph board={board} id={folder} size={28} className="title-ic" />}
          {title}
        </h1>
        {!batch.on && (
          <span className="hero-actions">
            <SharedWith folder={folder} />
            <FolderMenu folder={folder} />
          </span>
        )}
      </div>
      {batch.on ? null : f ? (
        <div className="view-seg">
          <FolderViewSeg />
        </div>
      ) : (
        <div className="search-row">
          <label className="search">
            <Icon of={Search} size={18} />
            <input
              ref={field}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              placeholder={tr("搜索全部事项")}
              autoComplete="off"
            />
          </label>
          {searching && (
            <button
              className="text-btn"
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => {
                setQuery("");
                field.current?.blur();
              }}
            >
              {tr("取消")}
            </button>
          )}
        </div>
      )}
      {graph ? (
        <FolderGraph folder={f.id} across={false} now={now} />
      ) : query.trim() && !batch.on ? (
        <SearchResults query={query} now={now} />
      ) : (
        <FolderBody folder={folder} now={now} />
      )}
    </Screen>
  );
}

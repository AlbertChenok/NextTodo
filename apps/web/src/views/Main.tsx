// The signed-in app: the layout for the screen size, the desktop app's panel, or Android's quick add
// card; and what the session reports.

import { useEffect } from "react";
import { useLocalRunner } from "../ai";
import { useLocation, useSearchParams } from "wouter";
import { app, webLocal } from "../api/http";
import { fetchServerSettings, serverSettings } from "../attach";
import type { LogEntry } from "../api/types/LogEntry";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import type { Board } from "../domain/board";
import { startLabel } from "../domain/dates";
import { inPanel } from "../desktop";
import { inCard } from "../mobile";
import { takeUnlockedBy } from "../devices";
import { type Session, SessionContext, useSession, useUndo } from "../session";
import { forUser, useFeedback } from "../ui/feedback";
import { useWide } from "../ui/hooks";
import { Root } from "../ui/Root";
import { followPrefs, systemLanguageHere, zoneHere } from "../prefs";
import { SERVER_EVERY_MS, checkServer, useServerVersions } from "../server-update";
import { EVERY_MS, check, install, newer, restart, useDownload, usePending } from "../updates";
import { BatchProvider } from "./batch";
import { Card } from "./Card";
import { WhatsNew } from "./Changelog";
import { Desktop } from "./Desktop";
import { AI_ACTOR, actorName } from "./detail-text";
import { MarksProvider } from "./marks";
import { Panel } from "./Panel";
import { Phone } from "./Phone";
import { settingsUrl, useSelection } from "./nav";
import { Tidied } from "./suggestions";
import { WebBanners } from "./WebLocal";
import { tr } from "../i18n";

export function Main({ session, onSignedOut }: { session: Session; onSignedOut(notice?: string): void }) {
  const wide = useWide();
  // Opened from outside the app: quick add from the widget or the panel opening (`?add`); a task from
  // the widget or a reminder, on the page of what to do next, or from the panel, on the page it shows
  // (`?open=<task>`); the calendar on a day from a widget or the panel (`?view=`). Dialogs make way.
  const [params] = useSearchParams();
  const [location, navigate] = useLocation();
  const open = params.get("open");
  const outside = !!open || params.has("add") || (location === "/calendar" && params.has("view"));
  useEffect(() => followPrefs(session), [session]);
  // On top of the page without details, which closing them goes back to: there may be no page before.
  useEffect(() => {
    if (!open) return;
    navigate(location, { replace: true });
    navigate(`${location}?t=${open}`, { state: { sheet: true } });
  }, [open, location, navigate]);
  const signOut = async () => {
    await session.signOut();
    onSignedOut();
  };
  const className = inPanel ? "app phone panel" : inCard ? "app phone card" : wide ? "app desk" : "app phone";
  return (
    <SessionContext value={session}>
      <MarksProvider>
        <Root className={className} outside={outside}>
          {webLocal && <WebBanners />}
          <Events onSignedOut={onSignedOut} />
          {/* The main window's, done once; the card hands AI jobs over itself. */}
          {!inPanel && !inCard && (
            <>
              <LocalRunner />
              <Tidied />
              <Updates />
              <WhatsNew outside={outside} />
              {(session.user.is_admin || app) && !session.user.local && <ServerVersions admin={session.user.is_admin} />}
            </>
          )}
          <BatchProvider>{inPanel ? <Panel /> : inCard ? <Card /> : wide ? <Desktop onSignOut={signOut} /> : <Phone onSignOut={signOut} />}</BatchProvider>
        </Root>
      </MarksProvider>
    </SessionContext>
  );
}

/** How long ago an agent's change may be to still be announced when it arrives. */
const RECENT_MS = 2 * 60_000;

/** Tells the user about changes the server turned down, changes their agents made, and changes
 * others made that concern them; and notices when the session has ended elsewhere. */
function Events({ onSignedOut }: { onSignedOut(notice?: string): void }) {
  const session = useSession();
  const { snack } = useFeedback();
  // Shown again, unlocked from another of the user's devices: by which.
  useEffect(() => {
    const by = takeUnlockedBy();
    if (by) snack(tr("已在 {{device}} 上解锁", { device: by }));
  }, [snack]);
  const undo = useUndo();
  const { select } = useSelection();
  const [, navigate] = useLocation();
  useEffect(() => {
    session.listen({
      signedOut: () => onSignedOut(tr("登录已失效，请重新登录")),
      rejected: (_, e) => snack(tr("保存失败：{{message}}", { message: e.message })),
      unsaved: () => snack(tr("无法保存到本机，关闭页面前请保持联网")),
      told: (text) => snack(text),
      appFailed: (e) => snack(forUser(app === "android" ? tr("更新提醒和小组件") : tr("更新提醒"), e)),
      arrived(entries) {
        const board = session.store.getView().board;
        // Not a job starting or failing: its row shows that; nor settings, which show as they are.
        // Nor the devices the privacy lock locks from elsewhere, which say so themselves.
        const told = (e: LogEntry) => e.effects.some((x) => !((x.kind === "ai_job" && x.before && x.after) || x.kind === "prefs" || x.kind === "device"));
        // The latest worth telling.
        for (const e of entries.filter((e) => e.created_at > Date.now() - RECENT_MS).reverse()) {
          if (e.user === board.me) {
            if (e.actor === null || !told(e)) continue;
            return snack({ text: describe(e, e.actor, board), action: tr("撤销"), onAction: () => undo(e.id), news: true });
          }
          const notice = concerning(e, board);
          if (notice) return snack({ text: notice.text, action: tr("查看"), onAction: () => (notice.open ? select(notice.open) : navigate("/")), news: true });
        }
      },
    });
  });
  useEffect(() => {
    void session.check();
    // As the app opens and comes back to the front, the last one in use: where the server sends email
    // reminders as it says now, or offline, as it said last; and the language the server writes in.
    const here = () => {
      systemLanguageHere(session);
      if (serverSettings().mail) zoneHere(session);
    };
    void fetchServerSettings().then(here);
    const back = () => {
      if (!document.hidden) here();
    };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [session]);
  return null;
}

/** Has AI organize, with what is set up on this device (ai.ts). */
function LocalRunner() {
  const session = useSession();
  const { snack } = useFeedback();
  useLocalRunner(session.store, session.user.id, (_, e) => snack(forUser(tr("开始 AI 整理"), e)));
  return null;
}

/** Looks for updates when the app opens, comes back to the front, and while it runs, and tells the
 * user once about one waiting. */
function Updates() {
  const { snack } = useFeedback();
  const pending = usePending();
  const download = useDownload();
  const { local } = useSession().user;
  useEffect(() => {
    const shown = () => document.visibilityState === "visible" && void check({ local });
    void check({ local });
    document.addEventListener("visibilitychange", shown);
    // The desktop app may stay open, or in the menu bar or tray, for days.
    const timer = setInterval(() => void check({ local }), EVERY_MS);
    return () => {
      document.removeEventListener("visibilitychange", shown);
      clearInterval(timer);
    };
  }, [local]);
  useEffect(() => {
    if (pending?.kind === "apk") snack({ text: tr("NextTodo {{version}} 可以安装", { version: pending.version }), action: tr("安装"), onAction: () => void install(pending.url, snack), news: true });
    if (pending?.kind === "restart") snack({ text: tr("新版本已准备好，重启后生效"), action: tr("重启"), onAction: () => void restart(snack), news: true });
    if (pending?.kind === "sidestore") snack({ text: tr("NextTodo {{version}} 已发布，在 SideStore 里更新", { version: pending.version }), news: true });
  }, [pending, snack]);
  // In a browser: it loads once downloaded, which would otherwise come out of the blue; nor is the user
  // left waiting for that when the download fails.
  useEffect(() => {
    if (download === "downloading") snack({ text: tr("正在下载新版本，完成后自动刷新"), news: true });
    if (download === "failed") snack({ text: tr("新版本没有下载完，稍后自动重试"), news: true });
  }, [download, snack]);
  return null;
}

/** The latest version told about for each server, and the server's own version told to be older than
 * the app, after these prefixes and the server's address. */
const SERVER_TOLD = "nexttodo.serverUpdateTold:";
const OLDER_TOLD = "nexttodo.olderServerTold:";

/** Looks at the server's version when the app opens, comes back to the front, and while it runs. For
 * its admin, beside the latest release, telling once about each newer (docs/design.md#部署); for
 * others, in an app, telling once of each server version older than the app, which may turn down what
 * the app sends (docs/design/updates.md). */
function ServerVersions({ admin }: { admin: boolean }) {
  const { snack } = useFeedback();
  const [, navigate] = useLocation();
  const versions = useServerVersions();
  useEffect(() => {
    const ask = () => void checkServer({ latest: admin });
    const shown = () => document.visibilityState === "visible" && ask();
    ask();
    document.addEventListener("visibilitychange", shown);
    const timer = setInterval(ask, SERVER_EVERY_MS);
    return () => {
      document.removeEventListener("visibilitychange", shown);
      clearInterval(timer);
    };
  }, [admin]);
  useEffect(() => {
    if (!versions) return;
    const tell = (key: string, version: string, text: string) => {
      if (localStorage.getItem(key + versions.of) === version) return;
      localStorage.setItem(key + versions.of, version);
      snack(admin ? { text, action: tr("查看"), onAction: () => navigate(settingsUrl("server")), news: true } : { text, news: true });
    };
    const latest = versions.latest;
    if (admin && latest && newer(latest, versions.server)) tell(SERVER_TOLD, latest, tr("服务器可升级到 {{latest}}", { latest }));
    if (!admin && newer(import.meta.env.WEB_VERSION, versions.server)) tell(OLDER_TOLD, versions.server, tr("服务器的版本比 App 旧，部分改动可能无法保存，请联系管理员升级服务器"));
  }, [versions, admin, snack, navigate]);
  return null;
}

/** What someone else did that concerns the user, which their other changes don't (docs/design/sharing.md):
 * assigning them a task, or completing tasks that leave some of the user's ready; and the task to
 * open, when it is one. */
function concerning(entry: LogEntry, board: Board): { text: string; open: TaskId | null } | null {
  const who = entry.actor ? tr("{{v1}} 的 {{actor}}", { v1: board.name(entry.user), actor: actorName(entry.actor) }) : board.name(entry.user);
  const changed = entry.effects.flatMap((x) => (x.kind === "task" && x.after ? [{ before: x.before, after: x.after }] : []));
  /** `“装灯具”`, or ` 3 项`; in English, after a space either way. */
  const which = (tasks: Task[]) => (tasks.length > 1 ? tr(" {{count}} 项", { count: tasks.length }) : tr("“{{title}}”", { title: tasks[0].title }));
  const open = (tasks: Task[]) => (tasks.length > 1 ? null : tasks[0].id);
  const assigned = changed.filter(({ before, after }) => after.assignees.includes(board.me) && !before?.assignees.includes(board.me)).map((c) => c.after);
  if (assigned.length) return { text: tr("{{who}} 将{{tasks}}指派给我", { who, tasks: which(assigned) }), open: open(assigned) };
  // Done, or a repeating task done this time, and so no longer holding up what follows.
  const done = changed
    .filter(({ before, after }) => before && board.holdsUp(before) && !board.holdsUp(after) && (after.done_at !== null || after.completions?.count !== before.completions?.count))
    .map((c) => c.after);
  const ready = new Map(
    done
      .flatMap((t) => board.after(t))
      .filter((t) => board.mine(t) && board.status(t) === "ready")
      .map((t) => [t.id, t]),
  );
  const unlocked = [...ready.values()];
  if (!unlocked.length) return null;
  const said = { who, tasks: which(done), unlocked: which(unlocked) };
  const text = done.every((t) => t.dropped) ? tr("{{who}} 放弃了{{tasks}}，解锁了{{unlocked}}", said) : tr("{{who}} 完成了{{tasks}}，解锁了{{unlocked}}", said);
  return { text, open: open(unlocked) };
}

/** `Claude Code 在“求职”中添加了 4 项`, of a change the user made `through`. */
function describe(entry: LogEntry, through: string, board: Board): string {
  const actor = actorName(through);
  const tasks = entry.effects.filter((e) => e.kind === "task");
  const created = tasks.filter((e) => !e.before).map((e) => e.after!);
  if (through === AI_ACTOR && created.length) {
    // One with a start to come stays out of 接下来 and looks never added: say when it shows.
    const later = created.filter((t) => board.notStarted(t));
    const [t] = later;
    if (created.length === 1 && t) return tr("AI 整理完成，添加了“{{title}}”，{{v1}}", { title: t.title, v1: startLabel(t.start!, t.start_time, new Date()) });
    return tr("AI 整理完成，添加了 {{count}} 项{{v1}}", { count: created.length, v1: later.length ? tr("，其中 {{count}} 项未到开始时间", { count: later.length }) : "" });
  }
  if (created.length && created.length === tasks.length) {
    const folders = new Set(created.map((t) => t.folder_id));
    const [only] = folders;
    const where = folders.size > 1 ? "" : tr("在“{{v1}}”中", { v1: only ? (board.folder(only)?.name ?? tr("文件夹", { context: "single" })) : board.folderName(null) });
    return tr("{{actor}} {{where}}添加了 {{count}} 项", { actor, where, count: created.length });
  }
  const ended = tasks.filter((e) => e.before && e.after && e.before.done_at === null && e.after.done_at !== null);
  const [dropped, done] = [ended.filter((e) => e.after!.dropped), ended.filter((e) => !e.after!.dropped)];
  if (done.length && done.length === tasks.length) return tr("{{actor}} 完成了 {{count}} 项", { actor, count: done.length });
  if (dropped.length && dropped.length === tasks.length) return tr("{{actor}} 放弃了 {{count}} 项", { actor, count: dropped.length });
  return tr("{{actor}} 进行了 {{count}} 处改动", { actor, count: entry.effects.length });
}

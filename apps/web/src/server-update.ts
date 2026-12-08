// Whether the server signed in to runs the latest release, for its admin to upgrade it
// (docs/design.md#部署): its version, from the app updates it serves, beside the latest on GitHub;
// and upgrading it from the settings.

import { useSyncExternalStore } from "react";
import { api, app, fetchServer, serverUrl } from "./api/http";
import type { UpgradeStatus } from "./api/types/UpgradeStatus";
import { check, newer } from "./updates";
import { tr } from "./i18n";

/** The latest release, which GitHub's API gives pages from any origin. */
const LATEST = "https://api.github.com/repos/JunieXD/NextTodo/releases/latest";

/** How often to ask again, while the app stays open. */
export const SERVER_EVERY_MS = 24 * 3600_000;

/** The server's version and the latest release's, asked `at`; `latest` null when GitHub could not be
 * asked. `of`: the server they are about, as the app may sign in to another. */
export type ServerVersions = { of: string; server: string; latest: string | null; at: number };

/** The oldest server this app takes (docs/design/updates.md): older ones' answers it may not read. */
export const MIN_SERVER = "0.1.625";

/** The versions last heard, for the next start to know the server's before asking it again. */
const KEPT = "nexttodo.serverVersions";

let versions: ServerVersions | null = JSON.parse(localStorage.getItem(KEPT) ?? "null");

/** The server asked in this run: what is kept from before is asked again as the app opens. */
let asked: string | null = null;

const listeners = new Set<() => void>();
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => listeners.delete(f);
};

export const useServerVersions = () => useSyncExternalStore(subscribe, () => (versions?.of === serverUrl() ? versions : null));

async function json<T>(res: Promise<Response>): Promise<T> {
  const r = await res;
  if (!r.ok) throw new Error(`${r.url}：${r.status}`);
  return r.json();
}

/** How long the server's version is waited for: a server restarting can leave it unanswered. */
const WAIT_MS = 20_000;

/** The version the server runs, from the apps' updates it serves, given up on after `WAIT_MS`. */
async function serverVersion(): Promise<string> {
  // Not `AbortSignal.timeout`, and cleared once answered, as `api` does.
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), WAIT_MS);
  try {
    return (await json<{ version: string }>(fetchServer("/app/desktop.json", { signal: timeout.signal }, WAIT_MS))).version;
  } finally {
    clearTimeout(timer);
  }
}

/** Asks for the server's version, and with `latest` the latest release's, unless it did lately and it is
 * not `now`. Only its admin asks GitHub; others want the server's alone, to know whether it is older
 * than the app (docs/design/updates.md). A failure, offline say, is tried again next time; it bothers
 * no one: the row in the settings says the latest is not known. */
export async function checkServer({ now = false, latest: withLatest = true } = {}) {
  const of = serverUrl();
  if (!now && asked === of && versions?.of === of && (versions.latest !== null || !withLatest) && Date.now() - versions.at < SERVER_EVERY_MS) return;
  const latest = withLatest
    ? json<{ tag_name: string }>(fetch(LATEST)).then(
        (r) => r.tag_name.replace(/^v/, ""),
        (e) => (console.warn("latest release not fetched", e), null),
      )
    : null;
  const [asking] = await Promise.allSettled([serverVersion()]);
  // A server without the apps' updates, a development one say, has no version to tell.
  if (asking.status === "rejected") console.warn("server version not fetched", asking.reason);
  // One left meanwhile for another, no use.
  if (asking.status === "rejected" || serverUrl() !== of) return;
  asked = of;
  // At once, for the app to know whether it can read this server: GitHub may take its time.
  heard({ of, server: asking.value, latest: versions?.of === of ? versions.latest : null, at: Date.now() });
  if (!latest) return;
  const release = await latest;
  // Onto what is known by now: another check may have heard from the server since.
  if (versions?.of === of) heard({ ...versions, latest: release });
}

function heard(v: ServerVersions) {
  versions = v;
  localStorage.setItem(KEPT, JSON.stringify(v));
  for (const f of listeners) f();
}

/** Asks for the server's version as `checkServer` does, as the app opens, comes back to the front and
 * every day it runs; returns how to stop. */
export function watchServer(latest: boolean): () => void {
  const ask = () => void checkServer({ latest });
  const shown = () => document.visibilityState === "visible" && ask();
  ask();
  document.addEventListener("visibilitychange", shown);
  const timer = setInterval(ask, SERVER_EVERY_MS);
  return () => {
    document.removeEventListener("visibilitychange", shown);
    clearInterval(timer);
  };
}

/** In an app, the version of the server it opens, when older than the app takes. */
export function tooOld(): string | null {
  const v = versions?.of === serverUrl() ? versions.server : null;
  return app && v !== null && newer(MIN_SERVER, v) ? v : null;
}

/** Whether the server keeps devices without the privacy lock on the list: those after 0.1.625 do
 * (docs/design.md#远程锁定和解锁). An app's, as far as it has said; the web app's is the one it comes from. */
export function keepsNoPin(): boolean {
  const v = versions?.of === serverUrl() ? versions.server : null;
  return !app || v === null || newer(v, "0.1.625");
}

export function useTooOld(): string | null {
  useServerVersions();
  return tooOld();
}

/** Before an app opens a server's data: its version, unless known to be one it takes (docs/design/updates.md). */
export async function heardFrom() {
  if (app && (versions?.of !== serverUrl() || tooOld())) await checkServer({ now: true, latest: false });
}

/** Why the app won't open the server's data, in a sentence. */
export const tooOldText = (version: string) => tr("服务器版本过旧（{{version}}），App 需要 {{min}} 或更新的版本。", { version, min: MIN_SERVER });

/** Upgrading from the settings, as the server tells it, and after the switch as far as this side
 * can tell: `restarting` while the server does not answer, since `since`; `upgraded` once the new
 * version does, when the browser loads the new web app after a moment to read it, and the apps ask
 * for their updates at once; `lost` when none has for too long. */
export type Upgrading = { of: string } & (
  | UpgradeStatus
  | { state: "restarting"; version: string; since: number }
  | { state: "upgraded"; version: string }
  | { state: "lost"; version: string }
);

let upgrading: Upgrading | null = null;

export const useUpgrading = () => useSyncExternalStore(subscribe, () => (upgrading?.of === serverUrl() ? upgrading : null));

/** How long the server may take to come back after a switch: it starts in seconds, going back to the
 * version before too. */
const RESTART_MS = 3 * 60_000;
const POLL_MS = 1000;

const ongoing = (u: Upgrading | null) => !!u && ["downloading", "switching", "restarting"].includes(u.state);

function setUpgrading(u: Upgrading) {
  upgrading = u;
  for (const f of listeners) f();
}

/** Asks the server how upgrading goes, and follows it while it goes on. */
export async function followUpgrade() {
  const of = serverUrl();
  const status = await api<UpgradeStatus>("GET", "/admin/upgrade");
  // A switch seen here ends as seen, with the new version or the failure it tells.
  if (serverUrl() !== of || (upgrading?.of === of && ongoing(upgrading))) return;
  setUpgrading({ of, ...status });
  void poll(of);
}

/** Upgrades the server to `version`. */
export async function upgrade(version: string) {
  const of = serverUrl();
  const status = await api<UpgradeStatus>("POST", "/admin/upgrade", { version });
  if (serverUrl() !== of) return;
  setUpgrading({ of, ...status });
  void poll(of);
}

/** The server followed: one at a time for each. */
let polling: string | null = null;

async function poll(of: string) {
  if (polling === of) return;
  polling = of;
  // Checked after each wait: what comes after another server was signed in to is no longer of use.
  const ours = () => serverUrl() === of && upgrading?.of === of;
  try {
    while (ours() && ongoing(upgrading)) {
      await new Promise((r) => setTimeout(r, POLL_MS));
      const before = upgrading;
      if (!ours() || !before || (before.state !== "downloading" && before.state !== "switching" && before.state !== "restarting")) break;
      try {
        const status = await api<UpgradeStatus>("GET", "/admin/upgrade");
        // Idle is a new process: the new version, or the old one again, the switch stopped short. It
        // may come before this side saw the switch, fast as it is.
        const server = status.state === "idle" ? await serverVersion() : null;
        if (!ours()) break;
        if (server === before.version) {
          if (versions?.of === of) versions = { ...versions, server };
          setUpgrading({ of, state: "upgraded", version: before.version });
          // Upgraded from its admin's settings: a server, not local mode.
          if (app) await check({ local: false, now: true });
          else setTimeout(() => location.reload(), 2000);
        } else if (server !== null) {
          setUpgrading({ of, state: "failed", version: before.version, message: tr("升级到 {{version}} 失败：新版本未能启用，服务器仍是 {{server}}，原因见服务器的日志（docker compose logs）", { version: before.version, server }) });
        } else setUpgrading({ of, ...status });
      } catch {
        if (!ours()) break;
        // Not answering: on the way to the new version, the switch unseen too, until it is too long.
        // Should it answer still downloading, the network was gone a moment.
        if (before.state !== "restarting") setUpgrading({ of, state: "restarting", version: before.version, since: Date.now() });
        else if (Date.now() - before.since > RESTART_MS) setUpgrading({ of, state: "lost", version: before.version });
      }
    }
  } finally {
    if (polling === of) polling = null;
  }
}

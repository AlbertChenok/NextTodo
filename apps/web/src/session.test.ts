// Signing in and out with several tabs open. Each tab loads its own copy of the app, as a browser
// would; they share the device's storage, Web Locks and BroadcastChannel, and a server that knows
// which session the browser's cookie is.

import "fake-indexeddb/auto";
import { openDB } from "idb";
import { beforeEach, expect, test, vi } from "vitest";
import type { Device } from "./api/types/Device";
import type { User } from "./api/types/User";
import type { Session } from "./session";

vi.stubGlobal("location", { protocol: "http:", host: "localhost" });
vi.stubGlobal("document", { documentElement: {}, visibilityState: "visible", addEventListener() {}, removeEventListener() {} });
vi.stubGlobal("addEventListener", () => {});
vi.stubGlobal("removeEventListener", () => {});

/** The connections the tabs opened, newest last. */
const sockets: FakeSocket[] = [];
class FakeSocket {
  /** Set by the app; a test calls it to play the server. */
  onmessage?: (e: { data: string }) => void;
  constructor() {
    sockets.push(this);
  }
  send() {}
  close() {}
}
vi.stubGlobal("WebSocket", FakeSocket);

/** A session on the server, which the cookie stands for. */
interface Cookie {
  user: User;
}

/** The browser's cookie, the sessions ended on the server, and requests held back. */
const server = {
  cookie: null as Cookie | null,
  ended: new Set<Cookie>(),
  held: undefined as { path: string; enter(): void; until: Promise<void> } | undefined,
  /** A server from before attachments, whose snapshot has none. */
  old: false,
  /** The app's own server syncing through a drive: the last change it has once it has read the drive in. */
  drive: undefined as number | undefined,
  /** Changes up to it no longer kept, as after reading in a snapshot of the drive's. */
  pruned: 0,
  /** The last change in the snapshot it gives. */
  snapshot: 0,
  /** The user's devices for remote locking, from a server that keeps them. */
  devices: undefined as Device[] | undefined,
  /** The devices taken off that list. */
  removed: [] as string[],
  /** The paths asked, in order. */
  asked: [] as string[],
};
async function answer(url: string, init: RequestInit) {
  const path = url.replace("/api/v1", "");
  server.asked.push(path);
  // The cookie goes with the request as it is sent.
  const sent = server.cookie;
  if (server.held?.path === path) {
    server.held.enter();
    await server.held.until;
  }
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  if (!sent || server.ended.has(sent)) return json({ code: "unauthenticated", message: "请先登录" }, 401);
  if (path === "/auth/logout" && init.method === "POST") {
    server.ended.add(sent);
    server.cookie = null;
    return new Response(null, { status: 204 });
  }
  if (path === "/me") return json(sent.user);
  if (path === "/mutations" && init.method === "POST") {
    const { ops } = JSON.parse(String(init.body)) as { ops: { op: string; id: string }[] };
    server.removed.push(...ops.filter((o) => o.op === "device.remove").map((o) => o.id));
    return json({});
  }
  if (path === "/local/sync/now" && init.method === "POST") return json({ drive: server.drive === undefined ? null : {}, status: null, stopped: null });
  if (path.startsWith("/changes?since=") && server.drive !== undefined) {
    if (Number(path.split("=")[1]) < server.pruned) return json({ code: "resync", message: "本地数据已过期，需要重新下载" }, 410);
    return json({ seq: server.drive, changes: [] });
  }
  if (path === "/snapshot") {
    const snapshot = { user: sent.user.id, seq: server.snapshot, folders: [], tasks: [], dependencies: [], ai_jobs: [], shares: [], people: [] };
    return json(server.old ? snapshot : { ...snapshot, attachments: [], completions: [], ...(server.devices && { devices: server.devices }) });
  }
  throw new Error(`${init.method} ${path}`);
}
vi.stubGlobal("fetch", answer);
// What the page reaches the app's own server with, on Android.
vi.stubGlobal("window", { CapacitorWebFetch: answer });

/** Holds back requests to `path`: `entered` once one has come, until `release`. */
function hold(path: string) {
  let enter!: () => void;
  let release!: () => void;
  const entered = new Promise<void>((r) => (enter = r));
  server.held = { path, enter, until: new Promise((r) => (release = r)) };
  return { entered, release };
}

/** The sign-in request, as the server answers it. */
const as = (u: User) => async () => {
  server.cookie = { user: u };
  return u;
};

const user = (n: number): User => ({ id: `019a4b2c-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`, username: `u${n}`, display_name: "", is_admin: false, local: false, email: null, email_reminders: false });

/** The app as a new tab loads it. */
async function tab() {
  vi.resetModules();
  return (await import("./session")).Session;
}

/** Signs in as `u` in a new tab, and makes a change there that the server has not confirmed. */
async function signIn(u: User) {
  const s = await (await tab()).open(as(u));
  change(s);
  await vi.waitFor(async () => expect(await saved(u)).toEqual([1, 1]));
  return s;
}

const change = (s: Session) => s.store.commit([{ op: "task.create", id: crypto.randomUUID(), title: "交电费", sort_key: "a1" }]);

/** Ends the session as when the server stops accepting it. */
const kick = (socket: FakeSocket) => socket.onmessage!({ data: JSON.stringify({ type: "error", code: "unauthenticated", message: "请先登录" }) });

/** Whether the session's tab went back to signing in. */
function watch(s: Session) {
  const heard = { signedOut: false };
  s.listen({ rejected() {}, arrived() {}, unsaved() {}, appFailed() {}, told() {}, signedOut: () => (heard.signedOut = true) });
  return heard;
}

/** How many copies and pending changes of the user's are on the device. */
async function saved(u: User) {
  const db = await openDB("nexttodo", 3);
  const mine = IDBKeyRange.bound([u.id], [u.id, []]);
  return [await db.count("copies", mine), await db.count("outbox", mine)];
}

const login = () => JSON.parse(localStorage.getItem("nexttodo.login") ?? "null");
const marked = () => localStorage.getItem("nexttodo.signedOut") ?? undefined;

beforeEach(() => {
  localStorage.clear();
  server.cookie = null;
  server.held = undefined;
  server.old = false;
  server.drive = undefined;
  server.pruned = 0;
  server.snapshot = 0;
  server.asked = [];
  server.devices = undefined;
  server.removed = [];
});

test("a server from before attachments and completion records opens as one without any", async () => {
  server.old = true;
  const s = await (await tab()).open(as(user(9)));
  change(s);
  const { snapshot } = s.store.getView().board;
  expect([snapshot.attachments, snapshot.completions]).toEqual([[], []]);
});

test("a tab the server stops accepting leaves at once, also while another tab takes long to sign out", async () => {
  const u = user(1);
  const a = await signIn(u);
  const b = (await (await tab()).resume())!;
  const heard = watch(b);
  const logout = hold("/auth/logout");
  const out = a.signOut();
  kick(sockets.at(-1)!);
  const left = heard.signedOut;
  logout.release();
  await out;
  expect([left, await saved(u)]).toEqual([true, [0, 0]]);
});

test("signing out ends every tab of the user and deletes their data, also tabs no longer holding the sign-in", async () => {
  const u = user(2);
  const a = await signIn(u);
  // B hears from the server that the session has ended and drops the sign-in while A is still
  // signing out; C, offline, hears nothing from the server.
  await (await tab()).resume();
  const bSocket = sockets.at(-1)!;
  const c = (await (await tab()).resume())!;
  const heard = watch(c);
  const logout = hold("/auth/logout");
  const out = a.signOut();
  await logout.entered;
  kick(bSocket);
  logout.release();
  await out;
  await vi.waitFor(() => expect(heard.signedOut).toBe(true));
  change(c);
  await c.close();
  expect([await saved(u), login(), marked()]).toEqual([[0, 0], null, undefined]);
});

test("a window opening while the sign-in downloads keeps it, so that signing out ends both", async () => {
  const u = user(30);
  const snapshot = hold("/snapshot");
  const opening = (await tab()).open(as(u));
  await snapshot.entered;
  // A desktop widget loads meanwhile, as one does at every sign-in, with no copy saved yet.
  const loading = (await tab()).resume();
  snapshot.release();
  const [main, widget] = [await opening, (await loading)!];
  const cookie = server.cookie!;
  const heard = watch(widget);
  await main.signOut();
  await vi.waitFor(() => expect(heard.signedOut).toBe(true));
  expect(server.ended.has(cookie)).toBe(true);
  await widget.close();
});

test("signing out ends the user's tabs of an earlier sign-in too", async () => {
  const u = user(3);
  const a = await signIn(u);
  const heard = watch(a);
  const b = await (await tab()).open(as(u));
  await b.signOut();
  await vi.waitFor(() => expect(heard.signedOut).toBe(true));
  await a.close();
  expect(await saved(u)).toEqual([0, 0]);
});

test("signing out in a tab of an earlier sign-in ends the user's tabs of a later one too", async () => {
  const u = user(20);
  const a = await signIn(u);
  await (await tab()).open(as(u));
  const bSocket = sockets.at(-1)!;
  const c = (await (await tab()).resume())!;
  const heard = watch(c);
  // The server stops accepting B's sign-in, which drops it; C, offline, hears nothing.
  kick(bSocket);
  await vi.waitFor(() => expect(login()).toBeNull());
  await a.signOut();
  await vi.waitFor(() => expect(heard.signedOut).toBe(true));
  change(c);
  await c.close();
  expect(await saved(u)).toEqual([0, 0]);
});

test("a tab of an earlier sign-in that the server stops accepting leaves the latest sign-in alone", async () => {
  const u = user(4);
  await signIn(u);
  const [first, aSocket] = [server.cookie!, sockets.at(-1)!];
  const b = await (await tab()).open(as(u));
  // The earlier session is ended on another device, and A hears of it.
  server.ended.add(first);
  kick(aSocket);
  await vi.waitFor(async () => expect(await saved(u)).toEqual([1, 1]));
  expect(login().user.id).toBe(u.id);
  await b.signOut();
  expect([server.cookie, await saved(u)]).toEqual([null, [0, 0]]);
});

test("signing out while another tab signs in as the same user leaves that sign-in alone", async () => {
  const u = user(5);
  const a = await signIn(u);
  let release!: () => void;
  const answered = new Promise<void>((r) => (release = r));
  const opening = (await tab()).open(async () => {
    await answered;
    return as(u)();
  });
  const out = a.signOut();
  release();
  const b = await opening;
  await out;
  const cookie = server.cookie!;
  expect([server.ended.has(cookie), login().user.id, marked()]).toEqual([false, u.id, undefined]);
  await b.signOut();
  expect(server.ended.has(cookie)).toBe(true);
});

test("a sign-in or sign-out heard late leaves a later sign-in alone", async () => {
  const [u, v] = [user(17), user(18)];
  const b = await signIn(u);
  const heard = watch(b);
  const { id } = change(b);
  await vi.waitFor(() => expect(b.store.unconfirmed).toHaveLength(2));
  const late = new BroadcastChannel("nexttodo");
  late.postMessage({ signedOut: { id: 0, user: u } });
  late.postMessage({ signedIn: { id: 0, user: v } });
  // Messages come in order: once the change is dropped, the two before it have been heard.
  late.postMessage({ rejected: id });
  await vi.waitFor(() => expect(b.store.unconfirmed).toHaveLength(1));
  late.close();
  expect([heard.signedOut, login().user.id]).toEqual([false, u.id]);
});

test("a tab left open while the site's storage is cleared leaves a later sign-in alone", async () => {
  const u = user(21);
  const a = await signIn(u);
  localStorage.clear();
  server.cookie = null;
  const db = await openDB("nexttodo", 3);
  await Promise.all([db.clear("copies"), db.clear("outbox")]);
  // Signed in again a minute later.
  const now = Date.now;
  vi.spyOn(Date, "now").mockImplementation(() => now() + 60_000);
  await (await tab()).open(as(u));
  const cookie = server.cookie!;
  await a.signOut();
  vi.restoreAllMocks();
  expect([server.ended.has(cookie), login().user.id]).toEqual([false, u.id]);
});

test("signing out takes the device off the list for remote locking, also while that is still to be sent", async () => {
  const u = user(44);
  const device = (await import("./devices")).thisDevice(u.id);
  server.devices = [{ id: device, name: "Chrome · macOS", desktop: false, pin: true, locked: false }];
  const a = await (await tab()).open(as(u));
  // Taken off the list here, which the server has not heard yet.
  a.store.commit([{ op: "device.remove", id: device }]);
  await a.signOut();
  expect(server.removed).toEqual([device]);
});

test("a session ended before the UI listens tells it once it does", async () => {
  const a = await signIn(user(19));
  kick(sockets.at(-1)!);
  expect(watch(a).signedOut).toBe(true);
});

test("signing out after the server stopped accepting the session deletes the data after all", async () => {
  const u = user(6);
  const a = await signIn(u);
  kick(sockets.at(-1)!);
  await a.signOut();
  expect(await saved(u)).toEqual([0, 0]);
});

test("a session the server stops accepting keeps its data for when the same user signs in again", async () => {
  const u = user(7);
  await signIn(u);
  server.cookie = null;
  kick(sockets.at(-1)!);
  await vi.waitFor(() => expect(login()).toBeNull());
  expect(await saved(u)).toEqual([1, 1]);
  const Session = await tab();
  expect(await Session.resume()).toBeNull();
  const again = await Session.open(as(u));
  expect(again.store.unconfirmed).toHaveLength(1);
});

test("signing in as someone else ends the other user's tabs and deletes their data, also a tab's already leaving", async () => {
  const [u, v] = [user(8), user(9)];
  const a = await signIn(u);
  const heard = watch(a);
  // The server stops accepting A's session as B signs in: either way, A keeps nothing.
  kick(sockets.at(-1)!);
  await (await tab()).open(as(v));
  await vi.waitFor(async () => expect(await saved(u)).toEqual([0, 0]));
  expect(heard.signedOut).toBe(true);

  const c = await signIn(u);
  const cHeard = watch(c);
  await (await tab()).open(as(v));
  await vi.waitFor(() => expect(cHeard.signedOut).toBe(true));
  await c.close();
  expect(await saved(u)).toEqual([0, 0]);
});

test("a tab still downloading when the device signs in as someone else does not open", async () => {
  const [u, v] = [user(10), user(11)];
  const snapshot = hold("/snapshot");
  const a = (await tab()).open(as(u));
  await snapshot.entered;
  const b = (await tab()).open(as(v));
  await vi.waitFor(() => expect(login().user.id).toBe(v.id));
  snapshot.release();
  await expect(a).rejects.toThrow("登录状态已变更");
  expect((await b).user.id).toBe(v.id);
});

test("a sign-out is marked from its start until done", async () => {
  const u = user(12);
  const a = await signIn(u);
  const logout = hold("/auth/logout");
  const out = a.signOut();
  await logout.entered;
  const meanwhile = marked();
  logout.release();
  await out;
  expect([JSON.parse(meanwhile!).user.id, marked()]).toEqual([u.id, undefined]);
});

test("a sign-out cut short is finished when the app opens next, with what it left behind", async () => {
  const u = user(13);
  const a = await signIn(u);
  const heard = watch(a);
  // Signed out, and the tab closed before anything else.
  localStorage.setItem("nexttodo.signedOut", JSON.stringify(login()));
  expect(await (await tab()).resume()).toBeNull();
  expect([server.cookie, login(), marked(), await saved(u)]).toEqual([null, null, undefined, [0, 0]]);
  await vi.waitFor(() => expect(heard.signedOut).toBe(true));
});

test("a server's sign-out cut short is not finished on the app's own server, signed in to already", async () => {
  const u = user(22);
  await signIn(u);
  // Signed out offline, then into local mode: the page holds the session the app's server gave it.
  localStorage.setItem("nexttodo.signedOut", JSON.stringify(login()));
  const local = { user: user(23) };
  server.cookie = local;
  const Session = await tab();
  const http = await import("./api/http");
  http.connectLocal("", "the app's session");
  const s = await Session.open(() => http.api<User>("GET", "/me"));
  expect([s.user.id, server.ended.has(local), marked(), await saved(u)]).toEqual([local.user.id, false, undefined, [0, 0]]);
});

test("nothing goes to the app's own server until it is known to be at its address still", async () => {
  server.cookie = { user: user(24) };
  const Session = await tab();
  const http = await import("./api/http");
  http.connectLocal("", "the app's session");
  let checked!: () => void;
  http.holdLocal(new Promise<void>((resolve) => (checked = resolve)));
  const asked = vi.fn(answer);
  vi.stubGlobal("window", { CapacitorWebFetch: asked });
  const connections = sockets.length;
  const opening = Session.open(() => http.api<User>("GET", "/me"));
  // Hidden again before that check is done: the one after it is waited for.
  const first = checked;
  http.holdLocal(new Promise<void>((resolve) => (checked = resolve)));
  first();
  await new Promise((resolve) => setTimeout(resolve));
  expect(asked).not.toHaveBeenCalled();
  checked();
  const s = await opening;
  expect([s.user.id, sockets.length]).toEqual([user(24).id, connections + 1]);
  // Hidden again: connecting meanwhile, after the connection was lost say, waits for the check too.
  http.holdLocal(new Promise<void>((resolve) => (checked = resolve)));
  const { Socket } = await import("./sync/socket");
  const socket = new Socket(s.store, { url: "", user: s.user.id, resync: async () => {}, signedOut() {}, status() {} });
  socket.start();
  await new Promise((resolve) => setTimeout(resolve));
  expect(sockets.length).toBe(connections + 1);
  checked();
  await vi.waitFor(() => expect(sockets.length).toBe(connections + 2));
  socket.stop();
  vi.stubGlobal("window", { CapacitorWebFetch: answer });
});

test("a request waiting for the app's own server to be checked still ends at its time", async () => {
  await tab();
  const http = await import("./api/http");
  http.connectLocal("", "the app's session");
  http.holdLocal(new Promise<void>(() => {}));
  await expect(http.api("GET", "/me", undefined, 1)).rejects.toMatchObject({ code: http.OFFLINE });
});

test("finishing a sign-out deletes the user's data also when the sign-in is gone", async () => {
  const u = user(14);
  await signIn(u);
  const signedIn = login();
  // The sign-out was cut short after another tab, which the server stopped accepting, dropped the
  // sign-in and kept the data.
  kick(sockets.at(-1)!);
  await vi.waitFor(() => expect(login()).toBeNull());
  localStorage.setItem("nexttodo.signedOut", JSON.stringify(signedIn));
  expect(await (await tab()).resume()).toBeNull();
  expect([marked(), await saved(u)]).toEqual([undefined, [0, 0]]);
});

test("opening asks the server who is signed in only when no tab is signing in or out", async () => {
  const [u, v] = [user(15), user(16)];
  server.cookie = { user: u };
  const me = hold("/me");
  const resuming = (await tab()).resume();
  await me.entered;
  // Another tab signs in as someone else meanwhile: its request waits for the answer to be used.
  let asked = false;
  const opening = (await tab()).open(async () => ((asked = true), as(v)()));
  await vi.waitFor(async () => expect((await navigator.locks.query()).pending).toHaveLength(1)).finally(me.release);
  expect(asked).toBe(false);
  // The first tab may find the device signed in as someone else when it has downloaded.
  await Promise.allSettled([resuming]);
  expect((await opening).user.id).toBe(v.id);
  expect(login().user.id).toBe(v.id);
});

test("signing out in the desktop app goes on when the reminders can't be cleared, and tells of it", async () => {
  const u = user(40);
  vi.doMock("./api/http", async (real) => ({ ...(await real<typeof import("./api/http")>()), app: "desktop" }));
  vi.doMock("./desktop", () => ({ inPanel: false, desktopWidget: { list: async () => ({ labels: [] }) }, watch: () => () => Promise.reject(new Error("磁盘已满")) }));
  try {
    const a = await signIn(u);
    const failed: unknown[] = [];
    a.listen({ rejected() {}, arrived() {}, unsaved() {}, appFailed: (e) => failed.push(e), told() {}, signedOut() {} });
    await a.signOut();
    expect([failed.map(String), login(), await saved(u)]).toEqual([["Error: 磁盘已满"], null, [0, 0]]);
  } finally {
    vi.doUnmock("./api/http");
    vi.doUnmock("./desktop");
  }
});

/** Signs in in the desktop app in local mode, its server syncing through a drive; how the reminders' first
 * handover waits. */
async function signInLocal(u: User) {
  vi.doMock("./api/http", async (real) => ({ ...(await real<typeof import("./api/http")>()), app: "desktop", connectedLocally: () => true }));
  let settled!: Promise<void>;
  vi.doMock("./desktop", () => ({ inPanel: false, desktopWidget: { list: async () => ({ labels: [] }) }, watch: (_: unknown, s: Promise<void>) => ((settled = s), () => Promise.resolve()) }));
  try {
    await signIn(u);
  } finally {
    vi.doUnmock("./api/http");
    vi.doUnmock("./desktop");
  }
  const handing = { now: false };
  void settled.then(() => (handing.now = true));
  return handing;
}

test("the desktop app in local mode hands its reminders over once its server has read the drive in, and the page has what it read", async () => {
  const handing = await signInLocal(user(41));
  server.drive = 7;
  const socket = sockets.at(-1)!;
  // Caught up with the app's server, which has not read the drive in yet.
  socket.onmessage!({ data: JSON.stringify({ type: "changes", seq: 3, changes: [] }) });
  await vi.waitFor(() => expect(server.asked).toContain("/changes?since=3"));
  expect(server.asked).toContain("/local/sync/now");
  expect(handing.now).toBe(false);
  socket.onmessage!({ data: JSON.stringify({ type: "changes", seq: 7, changes: [] }) });
  await vi.waitFor(() => expect(handing.now).toBe(true));
});

test("the desktop app in local mode whose server read the drive in as a snapshot hands its reminders over once the page has it", async () => {
  const handing = await signInLocal(user(42));
  [server.drive, server.pruned, server.snapshot] = [7, 7, 7];
  const download = hold("/snapshot");
  const socket = sockets.at(-1)!;
  socket.onmessage!({ data: JSON.stringify({ type: "changes", seq: 3, changes: [] }) });
  await vi.waitFor(() => expect(server.asked).toContain("/changes?since=3"));
  // The server has the page download everything again.
  socket.onmessage!({ data: JSON.stringify({ type: "resync" }) });
  await download.entered;
  expect(handing.now).toBe(false);
  download.release();
  await vi.waitFor(() => expect(handing.now).toBe(true));
});

test("the desktop app in local mode whose server read more in after a snapshot hands its reminders over once the page has that too", async () => {
  const handing = await signInLocal(user(43));
  [server.drive, server.pruned, server.snapshot] = [9, 7, 7];
  const download = hold("/snapshot");
  sockets.at(-1)!.onmessage!({ data: JSON.stringify({ type: "changes", seq: 3, changes: [] }) });
  await vi.waitFor(() => expect(server.asked).toContain("/changes?since=3"));
  sockets.at(-1)!.onmessage!({ data: JSON.stringify({ type: "resync" }) });
  await download.entered;
  download.release();
  // The snapshot is in, the page reconnecting for what came after it.
  await vi.waitFor(() => expect(server.asked).toContain("/changes?since=7"));
  expect(handing.now).toBe(false);
  sockets.at(-1)!.onmessage!({ data: JSON.stringify({ type: "changes", seq: 9, changes: [] }) });
  await vi.waitFor(() => expect(handing.now).toBe(true));
});

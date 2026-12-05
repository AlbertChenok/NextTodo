// The privacy lock: when it locks, in every tab, and what unlocks it.

import { afterEach, beforeEach, expect, test, vi } from "vitest";

/** What the page listens to, on the window and the document. */
const heard = new Map<string, (e?: unknown) => void>();
vi.stubGlobal("addEventListener", (type: string, f: () => void) => heard.set(type, f));
vi.stubGlobal("document", { documentElement: {}, activeElement: null, addEventListener: (type: string, f: () => void) => heard.set(type, f) });
vi.stubGlobal("HTMLElement", class {});

const { checkPin, isCode, isLocked, lockNow, onLock, setCode, setIdle, setPin, privacyLock, tryPin, turnOff, turnOn, startLock, unlock, wrongTries } = await import("./lock");

const MINUTE = 60_000;
const CODE = "7KQ2-M9XD-4TPW-H3RC";

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval"] });
  vi.setSystemTime(new Date(2026, 10, 22, 9));
  turnOff();
  await turnOn("2580", CODE);
});

afterEach(() => vi.useRealTimers());

const input = () => heard.get("pointermove")!();

test("it locks after the time set without input, also as the app opens after that", () => {
  startLock();
  vi.advanceTimersByTime(4 * MINUTE);
  input();
  vi.advanceTimersByTime(4 * MINUTE);
  expect(isLocked()).toBe(false);
  vi.advanceTimersByTime(MINUTE);
  expect(isLocked()).toBe(true);
});

test("the first input after a long while finds the app locked, as does opening it", async () => {
  startLock();
  // The computer asleep for an hour: moving the mouse, before the time is looked at again.
  vi.setSystemTime(Date.now() + 60 * MINUTE);
  input();
  expect(isLocked()).toBe(true);
  expect(await tryPin(privacyLock()!, "2580")).toBe(true);
  setIdle(privacyLock()!, 1);
  // Closed, and opened again later.
  vi.setSystemTime(Date.now() + 2 * MINUTE);
  startLock();
  expect(isLocked()).toBe(true);
});

test("set never to lock by itself, it stays open however long without input", () => {
  setIdle(privacyLock()!, null);
  startLock();
  vi.advanceTimersByTime(24 * 60 * MINUTE);
  startLock();
  expect(isLocked()).toBe(false);
});

test("set by an earlier version, the minutes as a string still count", () => {
  startLock();
  localStorage.setItem("nexttodo.lock", JSON.stringify({ ...privacyLock()!, idle: "15" }));
  heard.get("storage")!({ key: "nexttodo.lock" });
  vi.advanceTimersByTime(15 * MINUTE);
  expect([privacyLock()!.idle, isLocked()]).toEqual([15, true]);
});

test("each run of the desktop app starts locked, its windows opened later in it not again", async () => {
  setIdle(privacyLock()!, null);
  startLock(1);
  expect(isLocked()).toBe(true);
  expect(await tryPin(privacyLock()!, "2580")).toBe(true);
  // A widget added, the main window reloaded.
  startLock(1);
  expect(isLocked()).toBe(false);
  // Quit, and started again at login.
  startLock(2);
  expect(isLocked()).toBe(true);
});

test("a clock gone back counts from the time it shows", () => {
  startLock();
  input();
  vi.setSystemTime(Date.now() - 60 * MINUTE);
  // In use all along.
  for (let i = 0; i < 8; i++) {
    vi.advanceTimersByTime(MINUTE);
    input();
  }
  expect(isLocked()).toBe(false);
  vi.advanceTimersByTime(4 * MINUTE);
  expect(isLocked()).toBe(false);
  vi.advanceTimersByTime(2 * MINUTE);
  expect(isLocked()).toBe(true);
});

test("after five wrong PINs only the recovery code unlocks, typed as it may be", { timeout: 30_000 }, async () => {
  lockNow();
  const lock = privacyLock()!;
  for (const pin of ["1111", "2222", "0000", "2581", "8520"]) expect(await tryPin(lock, pin)).toBe(false);
  expect(await tryPin(lock, "2580")).toBe(false);
  expect([isLocked(), wrongTries()]).toEqual([true, 5]);
  expect(await isCode(lock, "7kq2 m9xd 4tpw h3rc")).toBe(true);
  expect(await isCode(lock, "7KQ2-M9XD-4TPW-H3RD")).toBe(false);
});

test("the PIN checked before the lock is changed counts with the lock screen's tries", { timeout: 30_000 }, async () => {
  const lock = privacyLock()!;
  expect(await checkPin(lock, "1111")).toBe(false);
  expect(await checkPin(lock, "2580")).toBe(true);
  expect(wrongTries()).toBe(0);
  for (const pin of ["1111", "2222", "0000", "2581", "8520"]) expect(await checkPin(lock, pin)).toBe(false);
  expect(await checkPin(lock, "2580")).toBe(false);
  lockNow();
  expect(await tryPin(lock, "2580")).toBe(false);
});

test("a PIN or code changed in another tab is no longer the lock's, before this one hears of it", { timeout: 30_000 }, async () => {
  const lock = privacyLock()!;
  localStorage.setItem("nexttodo.lock", JSON.stringify({ ...lock, pin: "another" }));
  expect(privacyLock()).toBe(lock);
  expect(await checkPin(lock, "2580")).toBe(false);
  expect(await isCode(lock, CODE)).toBe(false);
});

test("a new code for one changed meanwhile in another window is not saved, and says so", { timeout: 30_000 }, async () => {
  const old = privacyLock()!;
  await setCode(old, "AAAA-BBBB-CCCC-DDDD");
  await expect(setCode(old, "EEEE-FFFF-GGGG-HHHH")).rejects.toThrow("别的窗口");
  await expect(setPin(old, "1357")).resolves.toBeUndefined();
  expect(await isCode(privacyLock()!, "AAAA-BBBB-CCCC-DDDD")).toBe(true);
});

test("a PIN set after five wrong ones, the recovery code given, unlocks", { timeout: 30_000 }, async () => {
  const lock = privacyLock()!;
  for (const pin of ["1111", "2222", "0000", "2581", "8520"]) expect(await checkPin(lock, pin)).toBe(false);
  expect(await isCode(lock, CODE)).toBe(true);
  await setPin(lock, "1357");
  lockNow();
  expect(await tryPin(privacyLock()!, "1357")).toBe(true);
  expect(isLocked()).toBe(false);
});

test("a PIN or code checked as another tab sets the lock up anew counts for nothing", { timeout: 30_000 }, async () => {
  const lock = privacyLock()!;
  const right = checkPin(lock, "2580");
  const wrong = checkPin(lock, "1111");
  const code = isCode(lock, CODE);
  turnOff();
  await turnOn("2580", CODE);
  expect([await right, await wrong, await code, wrongTries()]).toEqual([false, false, false, 0]);
});

test("locked in another tab, it is locked here; and leaves what is being edited first", () => {
  startLock();
  const editing = Object.assign(new HTMLElement(), { blur: vi.fn() });
  vi.stubGlobal("document", { activeElement: editing, addEventListener() {} });
  const told = vi.fn();
  onLock(told);
  localStorage.setItem("nexttodo.locked", "1");
  heard.get("storage")!({ key: "nexttodo.locked", newValue: "1" });
  expect([isLocked(), told.mock.calls.length, editing.blur.mock.calls.length]).toEqual([true, 1, 1]);
});

test("a new PIN keeps what was changed while it was derived", async () => {
  const before = privacyLock()!;
  const setting = setPin(before, "1357");
  // Meanwhile, in another tab.
  setIdle(before, 30);
  await setCode(before, "AAAA-BBBB-CCCC-DDDD");
  await setting;
  const after = privacyLock()!;
  expect([after.idle, after.length]).toEqual([30, 4]);
  expect(await isCode(after, "AAAA-BBBB-CCCC-DDDD")).toBe(true);
  lockNow();
  expect(await tryPin(after, "1357")).toBe(true);
});

test("a PIN checked as another tab unlocks is no wrong try", async () => {
  lockNow();
  const checking = tryPin(privacyLock()!, "1111");
  // The right one, in the other tab, while this one is checked.
  unlock();
  expect(await checking).toBe(true);
  lockNow();
  expect(wrongTries()).toBe(0);
});

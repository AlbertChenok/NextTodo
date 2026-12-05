// Locked and unlocked from the user's other devices (docs/design.md#远程锁定和解锁).

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Device } from "./api/types/Device";
import type { Op } from "./api/types/Op";
import type { Session } from "./session";

vi.stubGlobal("addEventListener", () => {});
vi.stubGlobal("document", { documentElement: {}, activeElement: null, addEventListener: () => {} });
vi.stubGlobal("HTMLElement", class {});

const { isLocked, lockNow, lockedBy, turnOff, turnOn } = await import("./lock");
const { takeUnlockedBy, thisDevice, watchDevices } = await import("./devices");

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const settled = () => new Promise((resolve) => setTimeout(resolve));

const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

/** The user's session in a tab, with `devices` as the server has them, and what it is asked to change,
 * which goes in as the store has it: a request answered goes. */
function session(devices: Device[]) {
  const listeners = new Set<() => void>();
  const made: Op[] = [];
  const arrive = async (now: Device[]) => {
    devices = now;
    for (const f of listeners) f();
    await settled();
  };
  const store = {
    getView: () => ({ board: { snapshot: { devices } } }),
    subscribe: (f: () => void) => (listeners.add(f), () => listeners.delete(f)),
    commit(ops: Op[]) {
      made.push(...ops);
      for (const op of ops) {
        if (op.op === "device.set") void arrive([{ id: op.id, name: op.name, desktop: op.desktop, locked: op.locked }]);
        if (op.op === "device.remove") void arrive([]);
      }
    },
  };
  const tab = { user: { id: "u" }, store, leaving: false };
  const watch = async () => {
    stops.push(watchDevices(tab as unknown as Session));
    // Its name, and what each change brings back.
    await settled();
  };
  return { made, watch, arrive, tab };
}

const me = (fields: Partial<Device> = {}): Device => ({ id: thisDevice("u"), name: "Chrome · macOS", desktop: false, locked: false, ...fields });

beforeEach(async () => {
  turnOff();
  await turnOn("2580", "7KQ2-M9XD-4TPW-H3RC");
});

test("with the privacy lock on the device goes on the list, and off it as the lock is turned off", async () => {
  const s = session([]);
  await s.watch();
  expect(s.made).toMatchObject([{ op: "device.set", id: thisDevice("u"), locked: false }]);
  turnOff();
  await settled();
  expect(s.made.at(-1)).toEqual({ op: "device.remove", id: thisDevice("u") });
});

test("asked from another device it locks, names that one, and answers", async () => {
  const s = session([me({ request: { lock: true, by: "iPhone", at: 1 } })]);
  await s.watch();
  expect([isLocked(), lockedBy()]).toEqual([true, "iPhone"]);
  expect(s.made).toMatchObject([{ op: "device.set", locked: true, answered: 1 }]);
});

test("an unlock asked in the last two minutes unlocks it, one asked before does not", async () => {
  lockNow();
  const at = Date.now() - 3 * MINUTE;
  const s = session([me({ locked: true, request: { lock: false, by: "iPhone", at } })]);
  await s.watch();
  expect(isLocked()).toBe(true);
  expect(s.made).toMatchObject([{ op: "device.set", locked: true, answered: at }]);
  await s.arrive([me({ locked: true, request: { lock: false, by: "iPhone", at: Date.now() - MINUTE } })]);
  expect([isLocked(), takeUnlockedBy()]).toEqual([false, "iPhone"]);
  expect(s.made.at(-1)).toMatchObject({ op: "device.set", locked: false });
});

test("a request done in one tab is not done again in another that hears of it late", async () => {
  // Asked while this device was offline for two days.
  const lock = { lock: true, by: "iPhone", at: Date.now() - 2 * DAY };
  const first = session([me({ request: lock })]);
  await first.watch();
  expect(isLocked()).toBe(true);
  // Unlocked since, as asked from another device.
  await first.arrive([me({ locked: true, request: { lock: false, by: "iPad", at: Date.now() } })]);
  expect(isLocked()).toBe(false);
  const late = session([me({ request: lock })]);
  await late.watch();
  expect(isLocked()).toBe(false);
  expect(late.made).toMatchObject([{ op: "device.set", locked: false, answered: lock.at }]);
});

test("signing out, it does not come back on the list as it comes off", async () => {
  const s = session([]);
  await s.watch();
  s.tab.leaving = true;
  await s.arrive([]);
  expect(s.made).toMatchObject([{ op: "device.set" }]);
});

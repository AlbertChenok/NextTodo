// This web or desktop app among the user's devices, which their others lock and unlock
// (docs/design.md#远程锁定和解锁).

import { v7 as uuidv7 } from "uuid";
import { app, deviceName } from "./api/http";
import type { Device } from "./api/types/Device";
import type { DeviceId } from "./api/types/DeviceId";
import type { Op } from "./api/types/Op";
import { isLocked, lockFrom, onLock, privacyLock, unlock } from "./lock";
import { invoke } from "./native";
import { keepsNoPin } from "./server-update";
import type { Session } from "./session";
import type { Store } from "./sync/store";

/** As `UNLOCK_WITHIN_MS` in crates/core/src/model/device.rs: an unlock not done by then is not done. */
export const UNLOCK_WITHIN_MS = 2 * 60_000;

/** This device's id in `user`'s list: one for each account, as another signed in here later has the
 * device anew. */
export function thisDevice(user: string): DeviceId {
  const key = `nexttodo.device.${user}`;
  let id = localStorage.getItem(key);
  if (!id) localStorage.setItem(key, (id = uuidv7()));
  return id;
}

/** The user's devices, none from a server too old to keep them. */
export const devicesOf = (store: Store): Device[] | undefined => store.getView().board.snapshot.devices;

/** Asked to lock, and not done yet; or to unlock, and not done yet, nor too late. */
export const pending = (d: Device, now: number) => d.request && (d.request.lock || now - d.request.at < UNLOCK_WITHIN_MS) ? d.request : null;

let named: Promise<string> | undefined;

/** How this device shows up among the user's, also as the one asking another to lock: the desktop app
 * adds the computer's name, for the user's computers of one system to tell apart. */
export const thisDeviceName = () =>
  (named ??= app === "desktop" ? invoke<string | null>("computer_name").then((computer) => (computer ? `${deviceName()} · ${computer}` : deviceName())) : Promise.resolve(deviceName()));

/** The requests done here in the last day, as when each was asked and done: every tab and window does
 * each once, not again as one hears of it late. */
const DONE = "nexttodo.device.done";
const DAY_MS = 86_400_000;

/** The device that unlocked this one last, for the app to tell as it shows again. */
let unlockedBy: string | null = null;

export function takeUnlockedBy() {
  const by = unlockedBy;
  unlockedBy = null;
  return by;
}

/** How device `d` shows: by the name the user gave it among the devices signed in, if they did. */
export const shownName = (d: Device) => d.alias ?? d.name;

/** Asks device `d` from this one, `me` on the list as it is if it is there, to lock, or to unlock if it
 * is locked, as of now. */
export async function requestOf(d: Device, me: Device | undefined): Promise<Extract<Op, { op: "device.request" }>> {
  return { op: "device.request", id: d.id, lock: !d.locked, by: me ? shownName(me) : await thisDeviceName(), at: Date.now() };
}

/** Keeps this device on the user's list as it is, and does what its others ask of it. Not without the
 * privacy lock on for the local user, who has no password to unlock it by once locked, nor for a server
 * that keeps only those with it. One window of the desktop app does it, every tab of a browser. */
export function watchDevices(session: Session): () => void {
  const id = thisDevice(session.user.id);
  // Said once as it starts, for the server to know which session it is of, then as it changes: on the
  // list, it may go by the name the user gave that session instead.
  let said: string | null = null;
  const sync = (name: string) => {
    const devices = devicesOf(session.store);
    // Signing out, it is coming off the list.
    if (!devices || session.leaving) return;
    const mine = devices.find((d) => d.id === id);
    const pin = privacyLock() !== null;
    if (!pin && (session.user.local || !keepsNoPin())) {
      if (mine) session.store.commit([{ op: "device.remove", id }]);
      return;
    }
    const asked = mine?.request;
    const done: [asked: number, done: number][] = JSON.parse(localStorage.getItem(DONE) ?? "[]");
    if (asked && !done.some(([at]) => at === asked.at)) {
      const now = Date.now();
      localStorage.setItem(DONE, JSON.stringify([...done.filter(([, when]) => now - when < DAY_MS), [asked.at, now]]));
      if (asked.lock) {
        if (!isLocked()) lockFrom(asked.by);
      } else if (Date.now() - asked.at < UNLOCK_WITHIN_MS && isLocked()) {
        unlockedBy = asked.by;
        unlock();
      }
    }
    const locked = isLocked();
    if (asked || !mine || said !== name || (mine.pin !== false) !== pin || mine.locked !== locked) {
      // Without `pin` when on, as an older server takes it.
      session.store.commit([{ op: "device.set", id, name, desktop: app === "desktop", ...(!pin && { pin }), locked, ...(asked && { answered: asked.at }) }]);
      said = name;
    }
  };
  let stopped = false;
  let off = () => {};
  void thisDeviceName().then((name) => {
    if (stopped) return;
    // Later: what it does changes the data and the lock, which tell it again.
    const later = () => queueMicrotask(() => stopped || sync(name));
    const [offStore, offLock] = [session.store.subscribe(later), onLock(later)];
    off = () => (offStore(), offLock());
    sync(name);
  });
  return () => {
    stopped = true;
    off();
  };
}

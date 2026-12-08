// The privacy lock (docs/design.md#隐私锁): a PIN that hides the app after a while without input. Kept
// in this browser's storage, which its tabs and the desktop app's windows share: they lock and unlock
// together, and stay locked through a reload. It keeps others from looking, no more: what it hides is
// still on the device. Another of the user's devices locks this one also without a PIN, for the account's
// password to unlock (docs/design.md#远程锁定和解锁).

import { useSyncExternalStore } from "react";
import { UserError, tr } from "./i18n";

/** Minutes without input before it locks, as the settings offer them; any other from 1 to 1440 can be
 * typed in. */
export const IDLE = [1, 5, 15, 30, 60];

/** What the lock is set to. The PIN and the recovery code are kept only as PBKDF2 makes them, with a
 * salt of this device's (docs/design.md#哈希用途); all three in base64. */
export interface PrivacyLock {
  /** The PIN's length: it is tried as soon as that many digits are in. */
  length: number;
  /** Minutes without input before it locks; null for never. */
  idle: number | null;
  /** Whether the desktop app starts locked. */
  start: boolean;
  salt: string;
  pin: string;
  code: string;
}

const LOCK = "nexttodo.lock";
const LOCKED = "nexttodo.locked";
/** The device of the user's that locked it from elsewhere (docs/design.md#远程锁定和解锁). */
const BY = "nexttodo.lockedBy";
/** The run of the desktop app the pages last locked for as it started. */
const RUN = "nexttodo.run";
/** Wrong PINs since the last unlock. */
const TRIES = "nexttodo.lockTries";
/** When the last input was, in any tab or window. */
const ACTIVE = "nexttodo.active";

/** Wrong PINs after which only the recovery code or the account's password unlocks. */
export const MAX_TRIES = 5;

/** As OWASP has it for PBKDF2-HMAC-SHA256. */
const ITERATIONS = 600_000;

/** How often the time without input is looked at, and the last input written down. */
const CHECK_MS = 1000;
const NOTE_MS = 5000;

/** Browsers give the Web Crypto that derives the PIN's hash to secure pages only (docs/web.md#经-http-打开). */
export const canLock = () => isSecureContext;

const listeners = new Set<() => void>();

// The same object until it changes, as React wants of what it subscribes to.
let lock: PrivacyLock | null | undefined;

const changed = () => {
  lock = undefined;
  for (const l of listeners) l();
};

/** As stored now, also by another tab that has not been heard yet. */
function stored(): PrivacyLock | null {
  const l = JSON.parse(localStorage.getItem(LOCK) ?? "null");
  // Set by an earlier version, it has the minutes as a string, and starts locked.
  return l && { ...l, idle: l.idle === null ? null : Number(l.idle), start: l.start ?? true };
}

export const privacyLock = (): PrivacyLock | null => (lock !== undefined ? lock : (lock = stored()));

export const isLocked = () => localStorage.getItem(LOCKED) === "1";

export const wrongTries = () => Number(localStorage.getItem(TRIES) ?? 0);

export const lockedBy = () => localStorage.getItem(BY);

function save(l: PrivacyLock | null) {
  if (l) localStorage.setItem(LOCK, JSON.stringify(l));
  else localStorage.removeItem(LOCK);
  changed();
}

const base64 = (bytes: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(bytes)));

async function derive(secret: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), "PBKDF2", false, ["deriveBits"]);
  const salted = Uint8Array.from(atob(salt), (c) => c.charCodeAt(0));
  return base64(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salted, iterations: ITERATIONS }, key, 256));
}

/** Without the 0, O, 1, I, L and U that are read for one another. */
const CODE_LETTERS = "23456789ABCDEFGHJKMNPQRSTVWXYZ";

/** A new recovery code, such as `7KQ2-M9XD-4TPW-H3RC`. */
export function newCode(): string {
  const letters: string[] = [];
  while (letters.length < 16) {
    // Only bytes below the largest multiple of the letters' count, for each letter to be as likely.
    for (const b of crypto.getRandomValues(new Uint8Array(16))) if (b < 240 && letters.length < 16) letters.push(CODE_LETTERS[b % 30]);
  }
  return letters.join("").replace(/(.{4})(?!$)/g, "$1-");
}

/** A code as typed: in either case, with the dashes or without, spaced out or not. */
const plain = (code: string) => code.toUpperCase().replace(/[\s-]/g, "");

export async function turnOn(pin: string, code: string) {
  const salt = base64(crypto.getRandomValues(new Uint8Array(16)));
  const [p, c] = await Promise.all([derive(pin, salt), derive(plain(code), salt)]);
  localStorage.setItem(ACTIVE, String(Date.now()));
  localStorage.removeItem(LOCKED);
  localStorage.removeItem(TRIES);
  save({ length: pin.length, idle: 5, start: true, salt, pin: p, code: c });
}

export function turnOff() {
  localStorage.removeItem(LOCKED);
  localStorage.removeItem(TRIES);
  save(null);
}

/** Puts `part` in place in the lock as it is by then, if what it replaces is still as in `l`: another tab
 * may have changed the rest while the hash was derived, kept as it is, or that very part, or set up
 * another lock, with another salt. */
function update(l: PrivacyLock, part: Partial<PrivacyLock>) {
  const now = stored();
  if (now?.salt !== l.salt || (Object.keys(part) as (keyof PrivacyLock)[]).some((k) => now[k] !== l[k])) throw new UserError(tr("隐私锁已在别的窗口修改，请重新操作"));
  save({ ...now, ...part });
}

export const setIdle = (l: PrivacyLock, idle: number | null) => update(l, { idle });

export const setStart = (l: PrivacyLock, start: boolean) => update(l, { start });

/** With no wrong tries: those were of the old PIN. */
export async function setPin(l: PrivacyLock, pin: string) {
  update(l, { length: pin.length, pin: await derive(pin, l.salt) });
  localStorage.removeItem(TRIES);
  changed();
}

/** In place of the recovery code, which no longer unlocks. */
export const setCode = async (l: PrivacyLock, code: string) => update(l, { code: await derive(plain(code), l.salt) });

/** The edits being made are saved as what they are made in loses the focus, before the page goes. */
function leaveEdits() {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
}

function lockBy(by: string | null) {
  leaveEdits();
  if (by === null) localStorage.removeItem(BY);
  else localStorage.setItem(BY, by);
  localStorage.setItem(LOCKED, "1");
  changed();
}

/** With the PIN set: without it, only another device locks this one. */
export function lockNow() {
  if (privacyLock()) lockBy(null);
}

/** Locks as another of the user's devices asked, `by`, which the lock screen names; with no PIN set, for
 * the account's password to unlock. */
export const lockFrom = (by: string) => lockBy(by);

/** Unlocks every tab and window: the PIN was right, the user signed in, or proved who they are some
 * other way and set a new PIN, or with none set, gave the password. */
export function unlock() {
  localStorage.removeItem(LOCKED);
  localStorage.removeItem(TRIES);
  localStorage.removeItem(BY);
  localStorage.setItem(ACTIVE, String(Date.now()));
  changed();
}

/** Unlocks if `pin` is the PIN; after `MAX_TRIES` wrong ones, none is. */
export async function tryPin(l: PrivacyLock, pin: string): Promise<boolean> {
  const right = (await derive(pin, l.salt)) === l.pin;
  // Unlocked meanwhile, in another tab say: no try of this time.
  if (!isLocked()) return true;
  if (!counted(l, right)) return false;
  unlock();
  return true;
}

/** Whether `pin` is the PIN, as the lock screen counts it, before the lock is changed or turned off. */
export const checkPin = async (l: PrivacyLock, pin: string) => counted(l, (await derive(pin, l.salt)) === l.pin);

/** A PIN's answer, counted with the others: none once `MAX_TRIES` wrong ones have come, also while this
 * one was derived, or once `l` is no longer the lock. */
function counted(l: PrivacyLock, right: boolean) {
  if (!isCurrent(l) || wrongTries() >= MAX_TRIES) return false;
  if (right) localStorage.removeItem(TRIES);
  else localStorage.setItem(TRIES, String(wrongTries() + 1));
  changed();
  return right;
}

/** Whether `l` is still the lock: another tab may have changed, turned off or set up another while a
 * PIN or code was checked against it. */
export function isCurrent(l: PrivacyLock) {
  const now = stored();
  return now?.salt === l.salt && now.pin === l.pin && now.code === l.code;
}

export const isCode = async (l: PrivacyLock, code: string) => (await derive(plain(code), l.salt)) === l.code && isCurrent(l);

/** Locks the app once it has had no input for the time set, also when it opens: having been closed,
 * or the computer asleep, counts; and with the other tabs and windows. Started before the app shows
 * anything; in the desktop app with its `run`, which starts locked unless set not to, wherever the idle
 * time is. */
export function startLock(run?: number) {
  if (run !== undefined && localStorage.getItem(RUN) !== String(run)) {
    // Locked first: a window that finds this run noted finds it locked.
    if (privacyLock()?.start) lockNow();
    localStorage.setItem(RUN, String(run));
  }
  const check = () => {
    const l = privacyLock();
    if (!l || isLocked()) return;
    const now = Date.now();
    const active = Number(localStorage.getItem(ACTIVE));
    // From now instead, should the clock have gone back.
    if (active > now) localStorage.setItem(ACTIVE, String(now));
    else if (l.idle !== null && now - active >= l.idle * 60_000) lockNow();
  };
  let noted = 0;
  // Looked at before the input is noted: the first one after a long while finds the app locked.
  const input = () => {
    const now = Date.now();
    // Noted again at once should the clock have gone back.
    if (now >= noted && now - noted < NOTE_MS) return;
    check();
    if (!privacyLock() || isLocked()) return;
    noted = now;
    localStorage.setItem(ACTIVE, String(now));
  };
  for (const type of ["keydown", "pointerdown", "pointermove", "wheel", "touchstart"]) addEventListener(type, input, { capture: true, passive: true });
  document.addEventListener("visibilitychange", check);
  setInterval(check, CHECK_MS);
  check();
  // Locked, unlocked or set in another tab, or the desktop app's other window.
  addEventListener("storage", (e) => {
    if (e.key === LOCKED && e.newValue) leaveEdits();
    if (e.key === null || e.key === LOCK || e.key === LOCKED || e.key === TRIES) changed();
  });
}

/** Calls `f` each time the lock is set, locked or unlocked, or a PIN is wrong; returns how to stop. */
export function onLock(f: () => void): () => void {
  listeners.add(f);
  return () => void listeners.delete(f);
}

export const usePrivacyLock = () => useSyncExternalStore(onLock, privacyLock);
export const useLocked = () => useSyncExternalStore(onLock, isLocked);
export const useWrongTries = () => useSyncExternalStore(onLock, wrongTries);

// When the app page reminds of a backup (docs/local/web.md#到时候提醒).

import { expect, test } from "vitest";
import { DAY_MS, due } from "./backup";

const NOW = Date.UTC(2026, 11, 4, 9);
const ago = (days: number) => NOW - days * DAY_MS;

test("a week after the last backup, with a change made since", () => {
  expect(due({ backedUp: ago(8), changed: ago(1) }, 7, NOW)).toBe(8);
  expect(due({ backedUp: ago(6), changed: ago(1) }, 7, NOW)).toBeNull();
  expect(due({ backedUp: ago(30) }, 7, NOW)).toBeNull();
});

test("never backed up, a week after the first change", () => {
  expect(due({ changed: ago(7) }, 7, NOW)).toBe(7);
  expect(due({ changed: ago(6) }, 7, NOW)).toBeNull();
  expect(due({}, 7, NOW)).toBeNull();
});

test("put off for a day, and as often as set, or never", () => {
  expect(due({ changed: ago(8), later: NOW + 1 }, 7, NOW)).toBeNull();
  expect(due({ changed: ago(8), later: NOW }, 7, NOW)).toBe(8);
  expect(due({ changed: ago(1) }, 1, NOW)).toBe(1);
  expect(due({ changed: ago(100) }, 0, NOW)).toBeNull();
});

// The phone apps send writes by CapacitorHttp, which cannot be cancelled (docs/android.md): the request's
// deadline still ends the wait.

import { afterEach, expect, test, vi } from "vitest";
import { ApiError, OFFLINE, api, setServer } from "./http";

const request = vi.hoisted(() => vi.fn());

vi.mock("@capacitor/core", async (actual) => {
  const core = await actual<typeof import("@capacitor/core")>();
  return {
    ...core,
    Capacitor: { ...core.Capacitor, isNativePlatform: () => true, getPlatform: () => "android" },
    CapacitorHttp: { request },
  };
});

afterEach(() => vi.useRealTimers());

test("a write the server takes too long to answer is given up on, and its late answer is not taken", async () => {
  vi.useFakeTimers();
  let late: (answer: unknown) => void = () => {};
  request.mockReturnValue(new Promise((answer) => (late = answer)));
  setServer("https://todo.example.com");
  const said = api("POST", "/auth/login", { username: "alice" }).catch((e: unknown) => e);
  await vi.advanceTimersByTimeAsync(20_000);
  late({ status: 200, data: { secret: "late" }, headers: {} });
  const error = await said;
  expect(error).toBeInstanceOf(ApiError);
  expect((error as ApiError).code).toBe(OFFLINE);
});

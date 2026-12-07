import { expect, test, vi } from "vitest";
import { setServer } from "./api/http";
import { check, newer, useChecked as readChecked } from "./updates";

vi.mock("./api/http", async (actual) => ({
  ...await actual<typeof import("./api/http")>(),
  app: "desktop",
  desktopOs: "Windows",
}));
vi.mock("@tauri-apps/api/core", async (actual) => ({
  ...await actual<typeof import("@tauri-apps/api/core")>(),
  invoke: async () => null,
}));
vi.mock("react", async (actual) => ({
  ...await actual<typeof import("react")>(),
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
}));

test("versions compare by their numbers", () => {
  expect(newer("0.1.150", "0.1.145")).toBe(true);
  expect(newer("0.1.145", "0.1.145")).toBe(false);
  expect(newer("0.1.99", "0.1.100")).toBe(false);
  expect(newer("0.2.0", "0.1.999")).toBe(true);
});

test("a Windows update check reports its source even without a newer version", async () => {
  setServer("https://todo.example.test");
  await check({ local: false, now: true });
  expect(readChecked()).toMatchObject({ failure: null, server: true });

  await check({ local: true, now: true });
  expect(readChecked()).toMatchObject({ failure: null, server: false });
});

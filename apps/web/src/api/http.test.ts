// Where the sign-in page sends an address typed without a scheme (docs/design.md#直接用-http), and what
// another program at the address answers.

import { afterEach, expect, test, vi } from "vitest";
import { ApiError, FOREIGN, api, serverUrl, setServer } from "./http";

afterEach(() => vi.unstubAllGlobals());

test("an address on the local network means plain HTTP, any other HTTPS", () => {
  const nearby = ["192.168.1.10:8080", "10.0.0.2", "172.20.1.1:8080", "127.0.0.1:8080", "100.101.1.2", "169.254.1.1", "nas:8080", "localhost", "localhost.:8080", "nas.local", "nas.local.", "router.lan", "todo.home.arpa.:8080", "[fd00::1]:8080", "[::1]:8080", "[fe80::1]"];
  const far = ["todo.example.com", "203.0.113.10", "172.32.0.1", "100.128.0.1", "8.8.8.8:8443", "[2001:db8::1]", "[fd::1]", "local.example.com"];
  for (const address of nearby) {
    setServer(address);
    expect(serverUrl(), address).toBe(`http://${address}`);
  }
  for (const address of far) {
    setServer(address);
    expect(serverUrl(), address).toBe(`https://${address}`);
  }
  // As typed, when the scheme is.
  setServer("http://todo.example.com/");
  expect(serverUrl()).toBe("http://todo.example.com");
  setServer("https://192.168.1.10");
  expect(serverUrl()).toBe("https://192.168.1.10");
  setServer("HTTP://Todo.example.com");
  expect(serverUrl()).toBe("http://Todo.example.com");
});

test("a page another program answers with, even a successful one, is no answer of the server's", async () => {
  setServer("http://192.168.1.10:7878");
  for (const [status, body] of [[200, "<!doctype html><title>Router</title>"], [404, "Not Found"], [404, "null"]] as const) {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response(body, { status })));
    const said = await api("GET", "/auth/setup").catch((e: unknown) => e);
    expect(said, `${status}`).toBeInstanceOf(ApiError);
    expect((said as ApiError).code, `${status}`).toBe(FOREIGN);
  }
});

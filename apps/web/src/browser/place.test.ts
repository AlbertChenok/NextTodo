// Whether the app page's data stays where it is, and how to move it where it does
// (docs/local/web.md#放在可靠的地方).

import { expect, test } from "vitest";
import { type Seen, place } from "./place";

const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const IPAD = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";
const WECHAT = `${ANDROID} MicroMessenger/8.0.54.2760(0x28003637) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64`;
const QQ = `${IPHONE.replace(" Safari/604.1", "")} QQ/9.1.20.629 V1_IPH_SQ_9.1.20_1_APP_A Pixel/1179 Core/WKWebView`;

const seen = (s: Partial<Seen>): Seen => ({ userAgent: ANDROID, maxTouchPoints: 5, standalone: false, persisted: false, installable: false, installed: false, ...s });

test("from the home screen, or kept by the browser for good, the data stays", () => {
  expect(place(seen({ standalone: true })).reliable).toBe(true);
  expect(place(seen({ persisted: true })).reliable).toBe(true);
  expect(place(seen({})).reliable).toBe(false);
});

test("on an iPhone or iPad only the home screen keeps it: Safari's is cleared after a week", () => {
  for (const userAgent of [IPHONE, IPAD]) {
    expect(place(seen({ userAgent, persisted: true }))).toEqual({ reliable: false, iosHome: false, way: "ios" });
    expect(place(seen({ userAgent, standalone: true }))).toEqual({ reliable: true, iosHome: true, way: "ios" });
  }
  // A Mac without a touch screen is a Mac.
  expect(place(seen({ userAgent: IPAD, maxTouchPoints: 0, persisted: true })).reliable).toBe(true);
});

test("an app's browser loses it with its cache: out of it into the system's first", () => {
  for (const userAgent of [WECHAT, QQ]) {
    expect(place(seen({ userAgent, persisted: true, installable: true }))).toEqual({ reliable: false, iosHome: false, way: "inApp" });
  }
});

test("the browser's own install prompt where it has one, from where it put the page once accepted, else its menu", () => {
  expect(place(seen({ installable: true })).way).toBe("install");
  // The browser offers no prompt again.
  expect(place(seen({ installed: true })).way).toBe("installed");
  expect(place(seen({})).way).toBe("menu");
});

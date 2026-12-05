// Whether the app page's data stays where it is, and how to add the page to the home screen
// (docs/local/web.md#放在可靠的地方, docs/local/web.md#添加到主屏幕).

import { expect, test } from "vitest";
import { type Seen, place } from "./place";

const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const IPAD = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";
const WECHAT = `${ANDROID} MicroMessenger/8.0.54.2760(0x28003637) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64`;
const QQ = `${IPHONE.replace(" Safari/604.1", "")} QQ/9.1.20.629 V1_IPH_SQ_9.1.20_1_APP_A Pixel/1179 Core/WKWebView`;
const DOUYIN = `${ANDROID} aweme_310100 JsSdk/1.0 NetType/WIFI Channel/douyin_tencent_and1 app_version/31.1.0`;
const QQ_BROWSER = `${ANDROID} MQQBrowser/15.6`;
const EDGE = `${ANDROID} EdgA/131.0.2903.87`;
const SAMSUNG = "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36";
const FIREFOX = "Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0";
const HUAWEI = "Mozilla/5.0 (Phone; OpenHarmony 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Safari/537.36 ArkWeb/4.1.6.1 Mobile HuaweiBrowser/5.0.4.300";
const HARMONY_TABLET = "Mozilla/5.0 (Tablet; OpenHarmony 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Safari/537.36 ArkWeb/4.1.6.1 UCBrowser/17.0.0.1";
const IOS_CHROME = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1";
const IOS_EDGE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 EdgiOS/131.0.2903.68 Mobile/15E148 Safari/605.1.15";
const MAC_CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const seen = (s: Partial<Seen>): Seen => ({ userAgent: ANDROID, maxTouchPoints: 5, standalone: false, persisted: false, installable: false, installed: false, ...s });

test("from the home screen, or kept by the browser for good, the data stays", () => {
  expect(place(seen({ standalone: true })).reliable).toBe(true);
  expect(place(seen({ persisted: true })).reliable).toBe(true);
  expect(place(seen({})).reliable).toBe(false);
});

test("on an iPhone or iPad only the home screen keeps it: Safari's is cleared after a week", () => {
  for (const userAgent of [IPHONE, IPAD]) {
    expect(place(seen({ userAgent, persisted: true }))).toMatchObject({ reliable: false, iosHome: false, way: "ios" });
    expect(place(seen({ userAgent, standalone: true }))).toMatchObject({ reliable: true, iosHome: true, way: "ios" });
  }
  // A Mac without a touch screen is a Mac.
  expect(place(seen({ userAgent: IPAD, maxTouchPoints: 0, persisted: true })).reliable).toBe(true);
});

test("an app's browser loses it with its cache: out of it into the system's first", () => {
  for (const userAgent of [WECHAT, QQ, DOUYIN]) {
    expect(place(seen({ userAgent, persisted: true, installable: true }))).toMatchObject({ reliable: false, way: "inApp" });
  }
  // QQ's browser is a browser.
  expect(place(seen({ userAgent: QQ_BROWSER })).way).toBe("android");
});

test("the browser's own install prompt where it has one, from where it put the page once accepted", () => {
  expect(place(seen({ installable: true })).way).toBe("install");
  // The browser offers no prompt again.
  expect(place(seen({ installed: true })).way).toBe("installed");
});

test("else the steps of the browser, by the system first", () => {
  const ways = [EDGE, SAMSUNG, FIREFOX, ANDROID, QQ_BROWSER, HUAWEI, HARMONY_TABLET, IPHONE, IPAD, IOS_CHROME, IOS_EDGE].map((userAgent) => place(seen({ userAgent })).way);
  expect(ways).toEqual(["edge", "samsung", "firefox", "android", "android", "huawei", "harmony", "ios", "ios", "iosOther", "iosOther"]);
  expect(place(seen({ userAgent: MAC_CHROME, maxTouchPoints: 0 })).way).toBe("menu");
});

test("on a phone or tablet in a browser it is better added to the home screen; from there, or on a computer, not", () => {
  for (const userAgent of [ANDROID, HUAWEI, HARMONY_TABLET, IPHONE, IPAD, WECHAT]) {
    expect([place(seen({ userAgent })).addable, place(seen({ userAgent, standalone: true })).addable]).toEqual([true, false]);
  }
  expect(place(seen({ userAgent: MAC_CHROME, maxTouchPoints: 0 })).addable).toBe(false);
  expect(place(seen({ userAgent: IPAD, maxTouchPoints: 0 })).addable).toBe(false);
});

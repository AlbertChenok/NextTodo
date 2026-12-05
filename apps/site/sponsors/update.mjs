// Makes the sponsor page's list (docs/deploy.md#赞助页) from the record kept outside the repository:
// the QQ avatars into avatars/, numbered in the order their owners first gave, and sponsors.json. No QQ
// number goes into either. node apps/site/sponsors/update.mjs [record], by default ~/.config/nexttodo/sponsors.txt.

import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const here = import.meta.dirname;
const record = process.argv[2] ?? join(homedir(), ".config/nexttodo/sponsors.txt");
/** Where each size starts, by the sum given, in fen: added up in yuan, 0.1 + 0.2 is not 0.3. */
const SIZES = [0, 5000, 20000];

/** Each gift in the order it came: `qq` null when none was left. */
const gifts = [];
for (const [i, raw] of (await readFile(record, "utf8")).split("\n").entries()) {
  const line = raw.trim();
  if (!line || line.startsWith("#")) continue;
  // The note as written, spaces in it kept.
  const [, giver, amount, note] = /^(\S+)\s+(\S+)(?:\s+(.*))?$/.exec(line) ?? [];
  const qq = /^-?(\d{5,11})$/.exec(giver)?.[1];
  if (!(qq || giver === "-") || !/^\d+(\.\d{1,2})?$/.test(amount ?? "") || !(Number(amount) > 0)) throw new Error(`${record} 第 ${i + 1} 行应为“QQ 号 金额 备注”，金额如 20 或 9.9，备注可以不写`);
  gifts.push({ qq: qq ?? null, hidden: giver.startsWith("-"), fen: Math.round(Number(amount) * 100), note: note ?? null });
}

/** By QQ number, in the order they first gave; kept off the list if any of their lines says so. */
const people = new Map();
for (const g of gifts.filter((g) => g.qq)) {
  const p = people.get(g.qq) ?? { fen: 0, hidden: false };
  people.set(g.qq, { fen: p.fen + g.fen, hidden: p.hidden || g.hidden });
}
const listed = [...people].filter(([, p]) => !p.hidden);
const anonymous = gifts.filter((g) => !g.qq).length;

// All downloaded before anything is replaced: a list and avatars that do not match are never left.
const shown = new Map();
const files = [];
for (const [i, [qq, p]] of listed.entries()) {
  const res = await fetch(`https://q1.qlogo.cn/g?b=qq&nk=${qq}&s=140`);
  const ext = { "image/jpeg": "jpg", "image/png": "png" }[res.headers.get("content-type")];
  if (!res.ok || !ext) throw new Error(`QQ ${qq} 的头像下载失败：HTTP ${res.status} ${res.headers.get("content-type")}`);
  const avatar = `${i + 1}.${ext}`;
  files.push([avatar, Buffer.from(await res.arrayBuffer())]);
  shown.set(qq, { avatar, size: SIZES.findLastIndex((from) => p.fen >= from) + 1 });
}

// Each note where it came; one who never left any, once, where they first gave.
const noted = new Set(gifts.filter((g) => g.note).map((g) => g.qq));
const said = [];
for (const g of gifts) {
  const p = shown.get(g.qq);
  if (p && (g.note || !noted.has(g.qq))) {
    said.push({ ...p, note: g.note });
    noted.add(g.qq);
  }
}

const list = { said, friends: people.size + anonymous, gifts: gifts.length, unnamed: people.size - listed.length + anonymous };
await rm(join(here, "avatars"), { recursive: true, force: true });
await mkdir(join(here, "avatars"));
for (const [avatar, bytes] of files) await writeFile(join(here, "avatars", avatar), bytes);
await writeFile(join(here, "sponsors.json"), `${JSON.stringify(list, null, 2)}\n`);
console.log(`名单：${list.friends} 位朋友的 ${list.gifts} 份心意，${shown.size} 位上名单，${list.unnamed} 位不具名`);

// Makes the sponsor page's list (docs/deploy.md#赞助页) from the record kept outside the repository:
// the QQ avatars into avatars/, named by place in the list, and sponsors.json. No QQ number goes into
// either. node apps/site/sponsors/update.mjs [record], by default ~/.config/nexttodo/sponsors.txt.

import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const here = import.meta.dirname;
const record = process.argv[2] ?? join(homedir(), ".config/nexttodo/sponsors.txt");
/** Where each size of avatar starts, by the sum given, in fen: added up in yuan, 0.1 + 0.2 is not 0.3. */
const SIZES = [0, 5000, 20000];

/** By QQ number, in the order they first gave. */
const people = new Map();
let unnamed = 0;
for (const [i, raw] of (await readFile(record, "utf8")).split("\n").entries()) {
  const line = raw.trim();
  if (!line || line.startsWith("#")) continue;
  const [qq, amount, ...name] = line.split(/\s+/);
  if (!/^(\d{5,11}|-)$/.test(qq) || !/^\d+(\.\d{1,2})?$/.test(amount) || !(Number(amount) > 0) || !name.length) throw new Error(`${record} 第 ${i + 1} 行应为“QQ 号 金额 名字”，金额如 20 或 9.9`);
  if (qq === "-") unnamed++;
  else people.set(qq, { fen: (people.get(qq)?.fen ?? 0) + Math.round(Number(amount) * 100), name: name.join(" ") });
}

const named = [...people].filter(([, p]) => p.name !== "-");
unnamed += people.size - named.length;
// Bigger first; the sort keeps the order they came in otherwise.
const list = named.map(([qq, p]) => ({ qq, name: p.name, size: SIZES.findLastIndex((from) => p.fen >= from) + 1 })).sort((a, b) => b.size - a.size);

// All downloaded before anything is replaced: a list and avatars that do not match are never left.
const shown = [];
const files = [];
for (const [i, p] of list.entries()) {
  const res = await fetch(`https://q1.qlogo.cn/g?b=qq&nk=${p.qq}&s=140`);
  const ext = { "image/jpeg": "jpg", "image/png": "png" }[res.headers.get("content-type")];
  if (!res.ok || !ext) throw new Error(`第 ${i + 1} 位（${p.name}）的头像下载失败：HTTP ${res.status} ${res.headers.get("content-type")}`);
  const avatar = `${i + 1}.${ext}`;
  files.push([avatar, Buffer.from(await res.arrayBuffer())]);
  shown.push({ name: p.name, avatar, size: p.size });
}
await rm(join(here, "avatars"), { recursive: true, force: true });
await mkdir(join(here, "avatars"));
for (const [avatar, bytes] of files) await writeFile(join(here, "avatars", avatar), bytes);
await writeFile(join(here, "sponsors.json"), `${JSON.stringify({ people: shown, unnamed }, null, 2)}\n`);
console.log(`名单：${shown.length} 位具名，${unnamed} 位不具名`);

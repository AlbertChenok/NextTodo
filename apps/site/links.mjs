// Finds links between the site's pages to sections that don't exist (`vitepress build` checks the
// pages, not their sections), English pages missing, or naming their `{#id}` sections otherwise than
// the Chinese ones, and the app's links into the guide (`<Help to>`, apps/web/src/ui/help.tsx) to a
// section either language lacks. Sections are found by rendering each page as VitePress does. Prints
// what is wrong and exits 1. Run by check.sh.
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createMarkdownRenderer } from "vitepress";

process.chdir(import.meta.dirname);
const pages = globSync("**/*.md", { exclude: ["node_modules/**", ".vitepress/**"] });
const md = await createMarkdownRenderer(".", {}, "/");
const ids = new Map();
const links = [];
for (const page of pages) {
  const html = md.render(readFileSync(page, "utf8"), { relativePath: page, cleanUrls: true });
  ids.set(page, new Set([...html.matchAll(/<h\d id="([^"]+)"/g)].map((m) => m[1])));
  for (const [, href] of html.matchAll(/<a href="([^"]+)"/g)) {
    const url = new URL(href.replaceAll("&amp;", "&"), `http://site/${page}`);
    if (url.host === "site" && url.hash) links.push([page, href, `${url.pathname.replace(/\/$/, "/index").slice(1).replace(/\.(md|html)$/, "")}.md`, decodeURIComponent(url.hash.slice(1))]);
  }
}

const app = join("..", "web", "src");
for (const file of globSync("**/*.tsx", { cwd: app }))
  for (const [, to] of readFileSync(join(app, file), "utf8").matchAll(/<Help to="([^"]*)"/g)) {
    const [page, id] = to.split("#");
    if (id) for (const root of ["", "en/"]) links.push([`apps/web/src/${file}`, to, `${root}guide/${page || "index"}.md`, id]);
  }

const wrong = links.filter(([, , to, id]) => !ids.get(to)?.has(id)).map(([from, href, to]) => `${from}: ${href}（${to}）`);
const named = (page) => new Set([...readFileSync(page, "utf8").matchAll(/^#+ .*\{#([^}]+)\}\s*$/gm)].map((m) => m[1]));
for (const page of pages.filter((p) => !p.startsWith("en/"))) {
  const english = `en/${page}`;
  if (!ids.has(english)) {
    wrong.push(`${page}: 没有英文版 ${english}`);
    continue;
  }
  const [zh, en] = [named(page), named(english)];
  const differ = [...zh.symmetricDifference(en)];
  if (differ.length) wrong.push(`${english}: 和 ${page} 的 {#id} 不一样：${differ.join("、")}`);
}
if (wrong.length) {
  console.error(`官网这些链接指向的章节不存在，或者中英文页面对不上：\n${wrong.join("\n")}`);
  process.exit(1);
}

// Writes the Chinese of the Rust parts' `tr!` into crates/core/locales/<language>.json for each language the
// web app is translated into, as i18next-cli does for the web app's: what is translated stays, what the code
// no longer says goes, a new one starts as its Chinese (docs/design/languages.md#实现); one with a `context`
// goes by `key_context`. With `--ci`, writes nothing and fails if it would change anything. Fails on a `tr!`
// whose `count` or `context` is not its first argument, or that has both, which the macro would take as a
// plain one.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const sources = ["crates", "apps/desktop/src-tauri/src"].flatMap((dir) =>
  readdirSync(join(root, dir), { recursive: true })
    .filter((file) => file.endsWith(".rs") && !/(^|[\\/])(tests|benches|examples)([\\/]|\.rs$)/.test(file))
    .map((file) => join(root, dir, file)),
);

const ESCAPES = { n: "\n", t: "\t", r: "\r", 0: "\0", "\\": "\\", '"': '"', "'": "'" };

/** Rust's tokens, without whitespace and comments: string literals with their value, words, and single
 * characters of punctuation. */
function tokens(code) {
  const out = [];
  let i = 0;
  const string = (raw) => {
    let value = "";
    if (raw !== null) {
      const end = code.indexOf(`"${"#".repeat(raw)}`, i);
      value = code.slice(i, end);
      i = end + 1 + raw;
      return value;
    }
    while (code[i] !== '"') {
      if (code[i] !== "\\") value += code[i++];
      else if (code[i + 1] === "\n") i = code.slice(i + 2).search(/\S/) + i + 2;
      else if (code[i + 1] === "x") {
        value += String.fromCharCode(parseInt(code.slice(i + 2, i + 4), 16));
        i += 4;
      } else if (code[i + 1] === "u") {
        const end = code.indexOf("}", i);
        value += String.fromCodePoint(parseInt(code.slice(i + 3, end).replaceAll("_", ""), 16));
        i = end + 1;
      } else {
        value += ESCAPES[code[i + 1]];
        i += 2;
      }
    }
    i++;
    return value;
  };
  while (i < code.length) {
    const c = code[i];
    const word = /^[A-Za-z0-9_]+/.exec(code.slice(i, i + 64))?.[0];
    if (/\s/.test(c)) i++;
    else if (code.startsWith("//", i)) i = code.indexOf("\n", i) < 0 ? code.length : code.indexOf("\n", i);
    else if (code.startsWith("/*", i)) {
      for (let depth = 0; ; ) {
        if (code.startsWith("/*", i)) {
          depth++;
          i += 2;
        } else if (code.startsWith("*/", i)) {
          i += 2;
          if (--depth === 0) break;
        } else i++;
      }
    } else if (c === '"') {
      i++;
      out.push({ string: string(null) });
    } else if (/^b?r#*"/.test(code.slice(i, i + 32)) && word !== undefined && /^b?r$/.test(word)) {
      const [prefix] = /^b?r#*"/.exec(code.slice(i, i + 32));
      i += prefix.length;
      out.push({ string: string(prefix.length - word.length - 1) });
    } else if (word === "b" && code[i + 1] === '"') {
      i += 2;
      out.push({ string: string(null) });
    } else if (c === "'") {
      // A character, or a lifetime's quote.
      const one = String.fromCodePoint(code.codePointAt(i + 1));
      if (code[i + 1] === "\\") i = code.indexOf("'", i + 3) + 1;
      else if (code[i + 1 + one.length] === "'") i += 2 + one.length;
      else i++;
    } else if (word !== undefined) {
      out.push({ word });
      i += word.length;
    } else out.push({ punct: code[i++] });
  }
  return out;
}

/** The index of the token after the bracket that closes the one at `open`. */
function closing(list, open) {
  for (let i = open, depth = 0; i < list.length; i++) {
    if ("([{".includes(list[i].punct ?? "x")) depth++;
    else if (")]}".includes(list[i].punct ?? "x") && --depth === 0) return i + 1;
  }
  return list.length;
}

// The key of each `tr!`, with its context, and its Chinese and whether it takes a count.
const keys = new Map();
const errors = [];
for (const file of sources) {
  // rustc reads CRLF as LF.
  const list = tokens(readFileSync(file, "utf8").replaceAll("\r\n", "\n"));
  for (let i = 0; i < list.length; i++) {
    const at = (k, ...expected) => expected.every((e, j) => list[k + j]?.word === e || list[k + j]?.punct === e);
    // A test module: what it says is not the app's.
    if (at(i, "#", "[", "cfg", "(", "test", ")", "]", "mod") && list[i + 9]?.punct === "{") i = closing(list, i + 9) - 1;
    else if (at(i, "tr", "!", "(") && list[i + 3]?.string !== undefined) {
      const end = closing(list, i + 2) - 1;
      const names = [];
      let context;
      for (let k = i + 4, depth = 0; k < end; k++) {
        if ("([{".includes(list[k].punct ?? "x")) depth++;
        else if (")]}".includes(list[k].punct ?? "x")) depth--;
        else if (depth === 0 && list[k].punct === "," && list[k + 1]?.word && at(k + 2, "=") && !at(k + 3, "=")) {
          names.push(list[k + 1].word);
          if (list[k + 1].word === "context") context = list[k + 3]?.string;
        }
      }
      const key = list[i + 3].string;
      const where = `${relative(root, file)}：tr!("${key}")`;
      if (names.indexOf("count") > 0) errors.push(`${where} 的 count 要写在第一个`);
      if (names.includes("context") && (names.indexOf("context") > 0 || context === undefined)) errors.push(`${where} 的 context 要是字符串，写在第一个，不能和 count 一起`);
      const full = context === undefined ? key : `${key}_${context}`;
      keys.set(full, { chinese: key, counted: names[0] === "count" || keys.get(full)?.counted === true });
    }
  }
}
if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}

const check = process.argv.includes("--ci");
let stale = false;
for (const file of readdirSync(new URL("../src/locales", import.meta.url))) {
  const language = file.replace(/\.json$/, "");
  const path = join(root, "crates/core/locales", file);
  const before = existsSync(path) ? readFileSync(path, "utf8") : "";
  const old = before ? JSON.parse(before) : {};
  const forms = new Intl.PluralRules(language).resolvedOptions().pluralCategories;
  const entries = [...keys].flatMap(([key, { chinese, counted }]) => (counted ? forms.map((form) => `${key}_${form}`) : [key]).map((k) => [k, old[k] ?? chinese]));
  entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const after = `${JSON.stringify(Object.fromEntries(entries), null, 2)}\n`;
  if (after === before) continue;
  if (check) {
    console.error(`crates/core/locales/${file} 和 Rust 代码里的 tr! 不一致，在 apps/web 运行 pnpm i18n`);
    stale = true;
  } else writeFileSync(path, after);
}
if (stale) process.exit(1);

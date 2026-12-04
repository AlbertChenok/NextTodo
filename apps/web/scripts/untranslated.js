// Fails while the English text still has Chinese in it: a string added to the code and extracted, but
// not yet translated (docs/design/languages.md).
import { readFileSync } from "node:fs";

const en = JSON.parse(readFileSync("src/locales/en.json", "utf8"));
const left = Object.entries(en).filter(([, text]) => /\p{Script=Han}/u.test(text));
if (left.length) {
  console.error(`src/locales/en.json 里还有 ${left.length} 条没翻译：`);
  for (const [key] of left) console.error(`  ${key}`);
  process.exit(1);
}

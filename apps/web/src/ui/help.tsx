// Links out of the app: into the website's guide (apps/site), which explains at length what the app
// says briefly, to the QQ group, to the code, and to the page for sponsoring it. Opened outside the app: the desktop app and Android
// hand such links to the browser.

import type { ReactNode } from "react";
import { language } from "../i18n";

/** The website in Chinese, or else in English, whose pages and sections are named the same
 * (docs/design/languages.md#官网readme-和更新日志). */
const SITE = `https://juniexd.github.io/NextTodo/${language === "zh" ? "" : "en/"}`;

const GUIDE = `${SITE}guide/`;

/** Where users ask and report problems, as the README has it; the link opens QQ to join it. */
export const QQ_GROUP = { number: "1135479637", url: "https://qm.qq.com/q/yz6W1Q9NFS" };

/** The code, where users who like the app can star it. */
export const REPOSITORY = "https://github.com/JunieXD/NextTodo";

/** Where users can support the work with money, and the ones who have are thanked. */
export const SPONSOR = `${SITE}sponsor`;

/** A link to the page `to` of the guide, such as `ai` or `#modes` (the guide's first page). */
export function Help({ to, children }: { to: string; children: ReactNode }) {
  return (
    <a className="help" href={GUIDE + to} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { Description } from "./Markdown";

// Where elements were written is said for placing the cursor, not looked at here.
const shown = (source: string) =>
  renderToStaticMarkup(createElement(Description, { source, attachments: [], onChange() {}, onAttachment() {}, onPath() {} })).replace(/ data-(from|to)="\d+"/g, "");

test("a line break typed in a description is one shown, in lists and checklists too, not in code", () => {
  expect(shown("买菜\n做饭")).toBe("<p>买菜<br/>\n做饭</p>");
  expect(shown("买菜\r做饭")).toBe("<p>买菜<br/>\n做饭</p>");
  expect(shown("- 鸡蛋\n  两盒")).toContain("<li>鸡蛋<br/>\n两盒</li>");
  expect(shown("- [ ] 签合同\n  带上身份证")).toContain("签合同<br/>\n带上身份证</li>");
  expect(shown("```\na\nb\n```")).toContain("<code>a\nb\n</code>");
  // A blank line still starts a paragraph.
  expect(shown("一\n\n二")).toBe("<p>一</p>\n<p>二</p>");
});

test("a link to a path on a computer keeps it, for the desktop app to show; other links stay as they were", () => {
  expect(shown("[北京](D:\\资料\\北京)")).toContain('title="D:\\资料\\北京"');
  expect(shown("[共享](\\\\\\\\nas\\合同)")).toContain('title="\\\\nas\\合同"');
  expect(shown("[下载](~/Downloads)")).toContain('title="~/Downloads"');
  expect(shown("<file:///Users/me/a.pdf>")).toContain('href="file:///Users/me/a.pdf"');
  expect(shown("[官网](https://example.com)")).toContain('target="_blank"');
  expect(shown("[手册](//example.com/manual)")).toContain('target="_blank"');
  expect(shown("[坏的](javascript:alert(1))")).toContain('href=""');
  expect(shown("![图](file://nas/a.png)")).not.toContain("nas");
});

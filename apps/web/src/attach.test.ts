import { expect, test } from "vitest";
import cases from "../../../fixtures/ai-pictures.json";
import { filesPasted, isPicture, nameFor, reference, unseen } from "./attach";

test.each(cases)("pictures go with an AI job as the fixtures say: $name", ({ vision, attachments, seen }) => {
  // Ids in the order added, which is how the server takes them; given here the other way round.
  const files = attachments.map((a, i) => ({ id: `019a4b2c-0000-7000-8000-${String(i).padStart(12, "0")}`, name: "图", ...a })).reverse();
  const why = unseen(files, vision);
  expect(files.reverse().map((f) => isPicture(f.type) && !why.has(f.id))).toEqual(seen);
});

test("pictures with names a system made up are numbered, others keep theirs", () => {
  const named = (name: string, type = "image/jpeg", taken: string[] = []) => nameFor(name, type, taken);
  expect(
    [
      "image.png",
      "IMG_20261117_093212.jpg",
      "IMG_1234.JPG",
      "Screenshot_2026-11-17-09-32-12-345_com.tencent.mm.jpg",
      "Screenshot 2026-11-17 at 09.32.12.png",
      "截屏2026-11-17 09.32.12.png",
      "屏幕截图 2026-11-17 093212.png",
      "mmexport1699999999999.jpg",
      "1699999999999.jpg",
      "image (2).png",
    ].map((n) => named(n)),
  ).toEqual(["图片 1.png", "图片 1.jpg", "图片 1.JPG", "图片 1.jpg", "图片 1.png", "图片 1.png", "图片 1.png", "图片 1.jpg", "图片 1.jpg", "图片 1.png"]);
  expect(["images.png", "Imagine.jpg", "IMG_E1234.jpg", "发票.png", "2026 年报.jpg"].map((n) => named(n))).toEqual([
    "images.png",
    "Imagine.jpg",
    "IMG_E1234.jpg",
    "发票.png",
    "2026 年报.jpg",
  ]);
  // Only pictures: a made-up name says what kind of file anything else is.
  expect(named("IMG_1234.mov", "video/quicktime")).toBe("IMG_1234.mov");
  expect(named("image.png", "image/png", ["图片 1.png", "图片 3.jpg", "图片 a.png"])).toBe("图片 4.png");
  expect(named("", "image/png")).toBe("图片 1.png");
  expect(named("", "application/octet-stream", ["文件 1"])).toBe("文件 2");
  expect(named("a/b\\c.txt", "text/plain")).toBe("a_b_c.txt");
  expect([...named(`${"长".repeat(300)}.pdf`, "application/pdf")]).toHaveLength(200);
  expect(named(`${"长".repeat(300)}.pdf`, "application/pdf").endsWith(".pdf")).toBe(true);
});

test("a reference escapes what would end the link's text", () => {
  expect(reference({ id: "1", name: "a [b] \\c.png" })).toBe("[a \\[b\\] \\\\c.png](attachment:1)");
});

test("pasting text that comes with a picture of it pastes the text", () => {
  const clipboard = (files: File[], text = "", html = "") =>
    ({ files, getData: (type: string) => ({ "text/plain": text, "text/html": html })[type] ?? "" }) as unknown as DataTransfer;
  const cells = new File(["png"], "image.png", { type: "image/png" });
  // Cells copied from Excel: the text, and a picture of the cells; also when a cell names it.
  expect(filesPasted(clipboard([cells], "1月\t200\n2月\t300", "<table><tr><td>1月</td></tr></table>"))).toEqual([]);
  expect(filesPasted(clipboard([cells], "待办\t文件\n处理\timage.png"))).toEqual([]);
  // A screenshot; files copied in a file manager, which names them as the text; a picture copied in
  // Safari, which gives its address.
  expect(filesPasted(clipboard([cells]))).toEqual([cells]);
  const report = new File(["pdf"], "报告.pdf", { type: "application/pdf" });
  expect(filesPasted(clipboard([report, cells], "报告.pdf\nimage.png"))).toEqual([report, cells]);
  const url = "https://example.com/o'reilly.jpg?w=1&h=2";
  expect(filesPasted(clipboard([cells], url, `<meta charset="utf-8"><img src="https://example.com/o'reilly.jpg?w=1&#38;h=2" alt="">`))).toEqual([cells]);
  // As Word copies a picture alone.
  const word = `<html><head><style><!-- p.MsoNormal {margin:0} --></style></head><body><!--StartFragment--><p class=MsoNormal><img width=200 src="file:///a.png"><o:p>&nbsp;</o:p></p><!--EndFragment--></body></html>`;
  expect(filesPasted(clipboard([cells], " ", word))).toEqual([cells]);
  expect(filesPasted(clipboard([cells], "图 1", word))).toEqual([cells]);
  // Cells with text: one an address, another the picture at it.
  expect(filesPasted(clipboard([cells], url, `<table><tr><td>${url}</td><td><img src="${url}"></td></tr></table>`))).toEqual([]);
});

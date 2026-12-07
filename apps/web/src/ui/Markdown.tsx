// Markdown: descriptions, whose checklist items can be ticked in place, and whose references to the
// task's attachments are tags that open them (docs/ui/attachments.md). Raw HTML is not rendered. Loaded when
// first shown, being large and not needed to start (`lazyMarkdown`).

import { File as FileIcon, Image as ImageIcon } from "lucide-react";
import type { ReactNode } from "react";
import Markdown, { type Components, defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Attachment } from "../api/types/Attachment";
import { isPicture } from "../attach";
import { Box } from "./controls";
import { Icon } from "./icons";
import { positions } from "./md-caret";
import { tr } from "../i18n";

const TASK = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/;

/** The source with the checklist item on `line` (1-based) ticked or unticked. */
function toggleLine(source: string, line: number): string {
  const lines = source.split("\n");
  lines[line - 1] = lines[line - 1].replace(TASK, (_, open, mark, close) => `${open}${mark === " " ? "x" : " "}${close}`);
  return lines.join("\n");
}

/** Of the syntax tree, what turning line breaks into breaks needs. */
type Node = { type: string; value?: string; children?: Node[] };

/** Line endings, as Markdown has them. */
const LINE = /\r\n?|\n/;

/** A line break typed is one shown, as in GitHub's comments: Markdown takes a single one for a space. */
function breaks() {
  const within = (node: Node): Node[] => {
    if (node.type === "text" && LINE.test(node.value!)) {
      return node.value!.split(LINE).flatMap((line, i) => [...(i ? [{ type: "break" }] : []), { type: "text", value: line }]);
    }
    if (node.children) node.children = node.children.flatMap(within);
    return [node];
  };
  return (tree: Node) => void within(tree);
}

const REFERENCE = "attachment:";

/** The path on a computer a link goes to, as written: `D:\资料`, `\\server\share`, `/Users/…` (not `//`, a
 * website's), `~/…`, or a `file:` URL; none for other links. Written in the link, it comes percent-encoded. */
function localPath(href: string): string | null {
  if (/^file:/i.test(href)) return href;
  let written: string;
  try {
    written = decodeURIComponent(href);
  } catch {
    return null;
  }
  return /^(?:[A-Za-z]:[\\/]|\\\\|\/(?!\/)|~\/)/.test(written) ? written : null;
}

/** Links as react-markdown allows them, `http`, `https`, `mailto` and the like, references, and paths on
 * a computer: links only, a picture never loading from one. */
const urlTransform = (url: string, key: string) => (url.startsWith(REFERENCE) || (key === "href" && localPath(url)) ? url : defaultUrlTransform(url));

/** At most 16 characters of a name, shortened. */
const short = (name: string) => ([...name].length > 16 ? `${[...name].slice(0, 16).join("")}…` : name);

/** A reference: the attachment's name as it is now, which opens it; greyed out, with the name it was
 * written with, when it is not one of the task's. Written `from` `to` in the source (`positions`). */
function Reference({ a, written, from, to, onOpen }: { a: Attachment | undefined; written: ReactNode; from?: number; to?: number; onOpen(a: Attachment): void }) {
  if (!a) {
    return (
      <span className="ref-chip gone" data-from={from} data-to={to}>
        <Icon of={FileIcon} size={14} />
        <span>{written}</span>
      </span>
    );
  }
  return (
    <button type="button" className="ref-chip" title={a.name} data-from={from} data-to={to} onClick={() => onOpen(a)}>
      <Icon of={isPicture(a.type) ? ImageIcon : FileIcon} size={14} />
      <span>{short(a.name)}</span>
    </button>
  );
}

export function Description({
  source,
  attachments,
  onChange,
  onAttachment,
  onPath,
}: {
  source: string;
  /** The task's. */
  attachments: Attachment[];
  /** None where the task can't be changed: its checklist doesn't tick. */
  onChange?: (source: string) => void;
  onAttachment(a: Attachment): void;
  /** A path on a computer clicked (docs/desktop.md). */
  onPath(written: string): void;
}) {
  if (!source.trim()) return <p className="muted">{tr("暂无描述")}</p>;
  // Links open outside the app; paths on a computer as the app can show them.
  const link: Components["a"] = ({ node, href, children, ...props }) => {
    const path = href && localPath(href);
    return path ? (
      <a
        {...props}
        href={href}
        title={path}
        onClick={(e) => {
          e.preventDefault();
          onPath(path);
        }}
      >
        {children}
      </a>
    ) : href?.startsWith(REFERENCE) ? (
      <Reference
        a={attachments.find((a) => a.id === href.slice(REFERENCE.length))}
        written={children}
        from={node?.position?.start.offset}
        to={node?.position?.end.offset}
        onOpen={onAttachment}
      />
    ) : (
      <a {...props} href={href} target="_blank" rel="noreferrer">
        {children}
      </a>
    );
  };
  return (
    <Markdown
      remarkPlugins={[remarkGfm, breaks]}
      rehypePlugins={[positions]}
      urlTransform={urlTransform}
      components={{
        a: link,
        input: ({ checked }) => <Box checked={!!checked} />,
        li: ({ node, className, children, ...props }) => {
          if (!className?.includes("task-list-item")) return <li {...props}>{children}</li>;
          const checked = node!.children.some((c) => c.type === "element" && c.tagName === "input" && c.properties.checked);
          const line = node!.position!.start.line;
          return (
            <li
              {...props}
              className={`ck${checked ? " on" : ""}`}
              onClick={(e) => {
                // The box ticks it; the text is for editing, as the rest.
                if (!onChange || !(e.target instanceof Element && e.target.closest(".box"))) return;
                e.stopPropagation();
                onChange(toggleLine(source, line));
              }}
            >
              {children}
            </li>
          );
        },
      }}
    >
      {source}
    </Markdown>
  );
}

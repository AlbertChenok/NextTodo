// Where a click puts the cursor: in a title, and in a description shown as Markdown, whose elements say
// where they were written (docs/ui.md#其他).

/** The text node and offset in it where a click at (`x`, `y`) puts the cursor. */
export function caretAt(x: number, y: number): [Node, number] | null {
  // The standard one is new; older WebViews have only WebKit's own.
  if (typeof document.caretPositionFromPoint === "function") {
    const p = document.caretPositionFromPoint(x, y);
    return p && [p.offsetNode, p.offset];
  }
  const r = document.caretRangeFromPoint(x, y);
  return r && [r.startContainer, r.startOffset];
}

/** Of the HTML syntax tree, what saying where elements were written needs. */
type Html = {
  type: string;
  properties?: Record<string, unknown>;
  position?: { start: { offset?: number }; end: { offset?: number } };
  children?: Html[];
};

/** Each element says where in the source it was written: `data-from` to `data-to`. */
export function positions() {
  const within = (node: Html) => {
    if (node.type === "element" && node.position) {
      node.properties = { ...node.properties, dataFrom: node.position.start.offset, dataTo: node.position.end.offset };
    }
    node.children?.forEach(within);
  };
  return (tree: Html) => void within(tree);
}

const MARKER = /^[ \t]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]+\[[ xX]\](?=[ \t]|$))?[ \t]*/;
const FENCE = /^ {0,3}(?:`{3,}|~{3,})[^\n]*\n/;

/** How much of `n`'s source, `written`, it does not show at the start, which may hold the very
 * characters it shows first: a list item's marker and box, a fenced code block's first line (its
 * `code` starts where the block does). */
function lead(n: Element, written: string): number {
  const syntax = n.matches("li") ? MARKER : n.matches("pre, pre > code") ? FENCE : null;
  return syntax?.exec(written)?.[0].length ?? 0;
}

/** Where in `source`, shown in `root`, the cursor goes for a click at `offset` in the text `node`: before
 * the character clicked in front of, or after the last one, at the end of a line. What an element shows
 * is found in order in what it was written as, the Markdown around it skipped. Spaces are not looked
 * for: there are line breaks between the elements that were not written. A reference shows the
 * attachment's name now rather than what was written, and is passed over. */
export function sourceAt(source: string, root: Element, node: Node, offset: number): number {
  let i = 0;
  let found: number | null = null;
  const walk = (n: Node, end: number) => {
    if (n.nodeType === Node.TEXT_NODE) {
      const text = n.textContent!;
      const find = (c: string) => {
        const at = /\s/.test(c) ? -1 : source.indexOf(c, i);
        return at >= 0 && at < end ? at : -1;
      };
      for (const c of n === node ? text.slice(0, offset) : text) {
        const at = find(c);
        if (at >= 0) i = at + c.length;
      }
      if (n === node) {
        const at = offset < text.length ? find(text[offset]) : -1;
        found = at >= 0 ? at : i;
      }
      return;
    }
    if (!(n instanceof HTMLElement)) return;
    const { from, to } = n.dataset;
    if (from !== undefined && to !== undefined) {
      i = Number(from);
      end = Number(to);
      i += lead(n, source.slice(i, end));
    }
    if (n.classList.contains("ref-chip")) {
      if (n.contains(node)) found = i;
    } else {
      for (const child of n.childNodes) {
        walk(child, end);
        if (found !== null) return;
      }
    }
    if (to !== undefined) i = Number(to);
  };
  walk(root, source.length);
  return found ?? source.length;
}

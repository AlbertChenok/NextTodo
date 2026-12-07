// What unfolds into place and folds away: the completed tasks at the bottom of a folder, the folders
// in the tree (docs/ui.md#交互细节).

import { ChevronDown } from "lucide-react";
import { type HTMLAttributes, type ReactNode, useState } from "react";
import { Icon } from "./icons";

type State = "open" | "opening" | "closing" | "closed";

/** `children` while `open`: unfolding as it opens, folding away before they go. Open when it comes,
 * with the page say, or opened `instant`, to scroll into it at once, they are just there. */
export function Fold({ open, instant = false, children }: { open: boolean; instant?: boolean; children: ReactNode }) {
  const [state, setState] = useState<State>(open ? "open" : "closed");
  if (open && instant && state !== "open") setState("open");
  else if (open !== (state === "open" || state === "opening")) setState(open ? "opening" : "closing");
  if (state === "closed") return null;
  return (
    <div className={`fold ${state}`} onAnimationEnd={(e) => e.target === e.currentTarget && setState(open ? "open" : "closed")}>
      <div>{children}</div>
    </div>
  );
}

/** A group's title that folds it away and back, as “接下来”'s groups: when folded, `folded` after it, what
 * it holds; a `menu` before the arrow. */
export function FoldTitle({
  label,
  open,
  folded,
  className = "",
  menu,
  onToggle,
  ...rest
}: { label: string; open: boolean; folded?: string; className?: string; menu?: ReactNode; onToggle(): void } & HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h2 className={`group-title ${className}`} {...rest}>
      <button className="fold-title" aria-expanded={open} onClick={onToggle}>
        {label}
        {!open && folded && <span className="fold-count">{folded}</span>}
        <span className="chev">
          <Icon of={ChevronDown} size={16} />
        </span>
      </button>
      {menu}
    </h2>
  );
}

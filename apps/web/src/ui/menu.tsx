// Menus of actions, alike whether a "…" button or a right click opens them; and the browser's own menu
// only where it helps, on text.

import { Check, Ellipsis, type LucideIcon } from "lucide-react";
import { ContextMenu as Context, DropdownMenu } from "radix-ui";
import { type ReactElement, type ReactNode, useContext, useRef, useState } from "react";
import { useBack } from "./back";
import { RootContext, SafeAreaContext, Tip } from "./feedback";
import { Icon } from "./icons";

export interface MenuItem {
  icon: LucideIcon;
  label: string;
  danger?: boolean;
  /** Of items that are a choice, whether it is the one chosen: then it is ticked. */
  checked?: boolean;
  onSelect(): void;
}

const itemProps = (item: MenuItem) => ({
  className: `menu-item${item.danger ? " danger-text" : ""}`,
  onSelect: item.onSelect,
  ...(item.checked !== undefined && { role: "menuitemradio", "aria-checked": item.checked }),
});

const itemBody = (item: MenuItem) => (
  <>
    <Icon of={item.icon} />
    {item.label}
    {item.checked && (
      <span className="tick">
        <Icon of={Check} size={18} />
      </span>
    )}
  </>
);

/** Right-clicking `children` opens a menu of `items`. Only with a mouse, also on a computer with a
 * touch screen: a long press of a finger or pen picks a row up to drag it. */
/** `off`: right-clicking does what it does elsewhere, as while tasks are being chosen. */
export function ContextMenu({ items, off, children }: { items: MenuItem[]; off?: boolean; children: ReactElement }) {
  const root = useContext(RootContext);
  const safe = useContext(SafeAreaContext);
  // Radix opens the menu on a long press itself, and on the browser's menu that comes of one. Off
  // from a touch on, which also stops the long press begun (Radix 2.4); on again for a mouse, or for
  // the menu key.
  const [touched, setTouched] = useState(false);
  return (
    <Context.Root>
      <Context.Trigger
        asChild
        disabled={touched || off}
        onPointerDown={(e) => setTouched(e.pointerType !== "mouse")}
        onKeyDown={() => setTouched(false)}
      >
        {children}
      </Context.Trigger>
      <Context.Portal container={root}>
        <Context.Content className="menu" collisionBoundary={safe}>
          {items.map((item) => (
            <Context.Item key={item.label} {...itemProps(item)}>
              {itemBody(item)}
            </Context.Item>
          ))}
        </Context.Content>
      </Context.Portal>
    </Context.Root>
  );
}

/** Radix opens a menu as its button goes down. A finger's opens it, with `open`, once the tap is done,
 * as the system's menus do: the press shows, and a scroll or a long press begun on it opens nothing. A
 * click with no pointer behind it, from a screen reader say, opens it too. Props for the button and
 * for the menu. */
export function useTapOpens(open: () => void) {
  // A finger come down on the button, to open the menu once the tap is done.
  const tap = useRef(false);
  return {
    trigger: {
      onPointerDown(e: React.PointerEvent) {
        tap.current = e.pointerType !== "mouse";
        if (tap.current) e.preventDefault();
      },
      onClick(e: React.MouseEvent) {
        if (tap.current || !(e.nativeEvent as PointerEvent).pointerType) open();
        tap.current = false;
      },
    },
    // A tap on the button while the menu is open comes down outside it: it closes the menu, and its
    // click opens nothing.
    content: { onPointerDownOutside: () => (tap.current = false) },
  };
}

/** A button opening a menu of `items`: by default a "…" one, which `label` names. */
export function MenuButton({
  label,
  items,
  className = "icon-btn",
  align = "end",
  children = <Icon of={Ellipsis} />,
}: {
  label?: string;
  items: MenuItem[];
  className?: string;
  align?: "start" | "end";
  children?: ReactNode;
}) {
  const root = useContext(RootContext);
  const safe = useContext(SafeAreaContext);
  const [menu, setMenu] = useState(false);
  const tap = useTapOpens(() => setMenu(true));
  useBack("dialog", menu ? () => setMenu(false) : null);
  const trigger = (
    <DropdownMenu.Trigger
      className={className}
      onPointerDown={tap.trigger.onPointerDown}
      onClick={(e) => {
        e.stopPropagation();
        tap.trigger.onClick(e);
      }}
    >
      {children}
    </DropdownMenu.Trigger>
  );
  return (
    <DropdownMenu.Root open={menu} onOpenChange={setMenu}>
      {label ? <Tip label={label}>{trigger}</Tip> : trigger}
      <DropdownMenu.Portal container={root}>
        <DropdownMenu.Content
          className="menu"
          collisionBoundary={safe}
          align={align}
          sideOffset={4}
          {...tap.content}
          // Rendered elsewhere, its clicks still reach what holds the button in React, such as a row
          // that opens on a click.
          onClick={(e) => e.stopPropagation()}
        >
          {items.map((item) => (
            <DropdownMenu.Item key={item.label} {...itemProps(item)}>
              {itemBody(item)}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** Whether `target` is in the text selected, which the browser's menu copies. */
export function inSelection(target: Node) {
  const selection = getSelection();
  return !!selection && !selection.isCollapsed && selection.containsNode(target, true);
}

/** Keeps the browser's menu to what it is good for, copying and pasting: in text fields, on selected
 * text and on links. Elsewhere there is the app's menu or none. */
export function limitBrowserMenu() {
  addEventListener("contextmenu", (e) => {
    const target = e.target as Element;
    if (target.closest("input, textarea, [contenteditable], a[href]") || inSelection(target)) return;
    e.preventDefault();
  });
}

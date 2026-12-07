import { Check as CheckIcon, ChevronDown, ChevronRight, ChevronsUpDown, Copy, Eye, EyeOff, type LucideIcon, Minus, Plus, X } from "lucide-react";
import { Select as Choice, DropdownMenu, RadioGroup, Switch as Toggle } from "radix-ui";
import { type InputHTMLAttributes, type ReactNode, useContext, useState } from "react";
import type { Status } from "../domain/board";
import type { Hex } from "../domain/color";
import { useBack } from "./back";
import { useCopy } from "./clipboard";
import { RootContext, SafeAreaContext, Tip } from "./feedback";
import { Icon } from "./icons";
import { useTapOpens } from "./menu";
import { tint } from "./tint";
import { tr } from "../i18n";

/** The round check box of a task, in `color`, its folder's, or the theme's: solid ring when ready, dashed
 * while waiting, filled when done, and crossed when given up. */
export function Check({
  status,
  color,
  large,
  pop,
  left,
  onToggle,
}: {
  status: Status;
  color: Hex | null;
  large?: boolean;
  pop?: boolean;
  left?: number;
  /** None where the task can't be changed. */
  onToggle?: () => void;
}) {
  const look = tint(`check ${status}${large ? " lg" : ""}${pop ? " pop" : ""}`, color);
  return (
    <button
      className={look.className}
      style={left === undefined ? look.style : { ...look.style, left }}
      aria-label={status === "done" || status === "dropped" ? tr("标为待办") : tr("标为完成")}
      disabled={!onToggle}
      onClick={(e) => {
        e.stopPropagation();
        onToggle?.();
      }}
    >
      <Icon of={status === "dropped" ? X : CheckIcon} size={large ? 18 : 15} width={2.6} />
    </button>
  );
}

/** A round swatch to choose a colour by, ringed and ticked when chosen, the tick in `on`. Without a
 * colour, a hollow circle, for a default with none of its own; or, `rainbow`, every hue, for a colour
 * still to make. */
export function Swatch({
  label,
  color,
  on,
  rainbow = false,
  chosen,
  onChoose,
}: {
  label: string;
  color?: string;
  on?: string;
  rainbow?: boolean;
  chosen: boolean;
  onChoose(): void;
}) {
  return (
    <button type="button" className="color-choice" aria-label={label} aria-pressed={chosen} title={label} onClick={onChoose}>
      <span className={`swatch${color ? "" : rainbow ? " rainbow" : " none"}`} style={{ "--swatch": color, "--swatch-on": on }}>
        {chosen && <Icon of={CheckIcon} size={16} />}
      </span>
    </button>
  );
}

/** The square box of a checklist item, ticked or not, or `"mixed"` when what it stands for is so for
 * only some; what is clicked is the item around it. */
export function Box({ checked }: { checked: boolean | "mixed" }) {
  return (
    <span className="box" data-checked={checked}>
      <Icon of={checked === "mixed" ? Minus : CheckIcon} size={12} width={3} />
    </span>
  );
}

/** The whole row toggles it, as in the system's settings. */
export function Switch({ label, sub, on, disabled, onChange }: { label: string; sub: string; on: boolean; disabled?: boolean; onChange(on: boolean): void }) {
  return (
    <label className={`row${disabled ? " off" : ""}`}>
      <div className="row-inner">
        <span className="folder-main">
          <span>{label}</span>
          <span className="folder-sub full">{sub}</span>
        </span>
        <Toggle.Root className="switch" checked={on} disabled={disabled} onCheckedChange={onChange}>
          <Toggle.Thumb />
        </Toggle.Root>
      </div>
    </label>
  );
}

/** iOS-style segmented control: one of a few, picked as radio buttons are, arrow keys too. `label`
 * names the choice for screen readers. */
export function Seg<T extends string>({
  label,
  items,
  value,
  onChange,
  small,
  disabled,
}: {
  label: string;
  items: [T, string, LucideIcon?][];
  value: T;
  onChange(v: T): void;
  small?: boolean;
  /** Those that can't be picked now. */
  disabled?: T[];
}) {
  return (
    <RadioGroup.Root
      className={`seg${small ? " sm" : ""}`}
      style={{ "--n": items.length, "--i": items.findIndex(([v]) => v === value) }}
      aria-label={label}
      value={value}
      onValueChange={(v) => onChange(v as T)}
    >
      {items.map(([v, label, icon]) => (
        <RadioGroup.Item key={v} value={v} disabled={disabled?.includes(v)}>
          {icon && <Icon of={icon} size={16} />}
          {label}
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  );
}

/** One of `items`, too many for a `Seg`, from a menu like the "…" button's, the current one ticked; a
 * line between those `null` parts. A `row` of settings, `label` on the left and the value on the right;
 * `text`, the value and ▾ among the buttons of a title row; or a box like a text field's, labelled above
 * by the field. */
export function Select<T extends string>({
  label,
  look,
  items,
  value,
  onChange,
  disabled,
}: {
  label: string;
  look?: "row" | "text";
  items: ([T, string] | null)[];
  value: T;
  onChange(v: T): void;
  disabled?: boolean;
}) {
  const root = useContext(RootContext);
  const safe = useContext(SafeAreaContext);
  const [open, setOpen] = useState(false);
  useBack("dialog", open ? () => setOpen(false) : null);
  const text = items.find((i) => i?.[0] === value)![1];
  const chevron = <Icon of={ChevronsUpDown} size={16} />;
  return (
    <Choice.Root value={value} onValueChange={(v) => onChange(v as T)} open={open} onOpenChange={setOpen} disabled={disabled}>
      {look === "row" ? (
        <Choice.Trigger className="row pick" aria-label={label}>
          <div className="row-inner">
            {/* Its name already: what is read out after it is the value. */}
            <span className="row-name" aria-hidden>{label}</span>
            <span className="row-value long">{text}</span>
            {chevron}
          </div>
        </Choice.Trigger>
      ) : look === "text" ? (
        <Choice.Trigger className="text-btn select-text" aria-label={label}>
          {text}
          <Icon of={ChevronDown} size={16} />
        </Choice.Trigger>
      ) : (
        <Choice.Trigger className="select" aria-label={label}>
          {text}
          {chevron}
        </Choice.Trigger>
      )}
      <Choice.Portal container={root}>
        <Choice.Content className="menu choose" position="popper" align={look ? "end" : "start"} sideOffset={4} collisionBoundary={safe}>
          <Choice.Viewport>
            {items.map((i, n) =>
              i ? (
                <Choice.Item key={i[0]} value={i[0]} className="menu-item">
                  <Choice.ItemText>{i[1]}</Choice.ItemText>
                  <Choice.ItemIndicator className="tick">
                    <Icon of={CheckIcon} size={18} />
                  </Choice.ItemIndicator>
                </Choice.Item>
              ) : (
                <Choice.Separator key={n} className="menu-sep" />
              ),
            )}
          </Choice.Viewport>
        </Choice.Content>
      </Choice.Portal>
    </Choice.Root>
  );
}

/** An option of a `MultiSelect`; one with a `note` is greyed, the note after it, and can be ticked off
 * all the same. */
export interface Option<T> {
  value: T;
  text: string;
  note?: string;
}

/** A row whose menu ticks any number of options, in `groups`, and stays open meanwhile; `text` says what
 * is ticked. First is `none`, ticked while nothing else is, which takes the rest off; last may be `more`,
 * an action of its own that closes the menu, such as adding one not listed, which stays in view while
 * the rest scroll. With an `icon`, the row is a property of a task in its detail, `none` greyed there. */
export function MultiSelect<T extends string>({
  label,
  icon,
  text,
  groups,
  value,
  onChange,
  none,
  more,
}: {
  label: string;
  icon?: LucideIcon;
  text: string;
  groups: { label?: string; options: Option<T>[] }[];
  value: T[];
  onChange(v: T[]): void;
  none: string;
  more?: [string, () => void];
}) {
  const root = useContext(RootContext);
  const safe = useContext(SafeAreaContext);
  const [open, setOpen] = useState(false);
  const tap = useTapOpens(() => setOpen(true));
  useBack("dialog", open ? () => setOpen(false) : null);
  const tick = (
    <DropdownMenu.ItemIndicator className="tick">
      <Icon of={CheckIcon} size={18} />
    </DropdownMenu.ItemIndicator>
  );
  return (
    <DropdownMenu.Root open={open} onOpenChange={setOpen}>
      <DropdownMenu.Trigger className={icon ? "row prop" : "row pick"} aria-label={label} {...tap.trigger}>
        <div className="row-inner">
          {icon && <Icon of={icon} />}
          <span className="row-name" aria-hidden>
            {label}
          </span>
          <span className={icon && !value.length ? "row-value long muted" : "row-value long"}>{text}</span>
          {!icon && <Icon of={ChevronsUpDown} size={16} />}
        </div>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal container={root}>
        <DropdownMenu.Content className="menu choose multi" align="end" sideOffset={4} collisionBoundary={safe} {...tap.content}>
          <div className="menu-scroll">
            <DropdownMenu.CheckboxItem className="menu-item" checked={value.length === 0} onSelect={(e) => e.preventDefault()} onCheckedChange={() => onChange([])}>
              {none}
              {tick}
            </DropdownMenu.CheckboxItem>
            {groups.map((g, i) => (
              <DropdownMenu.Group key={g.label ?? i}>
                {g.label && <DropdownMenu.Label className="menu-label">{g.label}</DropdownMenu.Label>}
                {g.options.map((o) => (
                  <DropdownMenu.CheckboxItem
                    key={o.value}
                    className={o.note ? "menu-item noted" : "menu-item"}
                    checked={value.includes(o.value)}
                    onSelect={(e) => e.preventDefault()}
                    onCheckedChange={(on) => onChange(on ? [...value, o.value] : value.filter((x) => x !== o.value))}
                  >
                    {o.text}
                    {o.note && <span className="menu-note">{o.note}</span>}
                    {tick}
                  </DropdownMenu.CheckboxItem>
                ))}
              </DropdownMenu.Group>
            ))}
          </div>
          {more && (
            <>
              <DropdownMenu.Separator className="menu-sep" />
              <DropdownMenu.Item className="menu-item" onSelect={more[1]}>
                {more[0]}
              </DropdownMenu.Item>
            </>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** Typed out of range, it takes the nearest bound rather than refusing it. */
export function Stepper({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange(n: number): void }) {
  // While typing, what is typed, empty say.
  const [typed, setTyped] = useState<string | null>(null);
  const digits = String(max).length;
  return (
    <span className="stepper">
      <Tip label={tr("减少")}>
        <button disabled={value <= min} onClick={() => onChange(value - 1)}>
          <Icon of={Minus} size={16} />
        </button>
      </Tip>
      <input
        inputMode="numeric"
        aria-label={label}
        style={{ width: `${digits + 1}ch` }}
        value={typed ?? value}
        onChange={(e) => {
          const entered = e.target.value.replace(/\D/g, "");
          // Too many is the most there can be at once; too few may be the start of more.
          setTyped(Number(entered) > max ? String(max) : entered);
          if (entered) onChange(Math.min(max, Math.max(min, Number(entered))));
        }}
        onBlur={() => setTyped(null)}
      />
      <Tip label={tr("增加")}>
        <button disabled={value >= max} onClick={() => onChange(value + 1)}>
          <Icon of={Plus} size={16} />
        </button>
      </Tip>
    </span>
  );
}

/** Text to copy, such as a token or a command, with the button that copies it; `children` go next to
 * the label. */
export function Copyable({ label, hint, text, children }: { label: string; hint?: string; text: string; children?: ReactNode }) {
  const copy = useCopy();
  return (
    <div className="field">
      <div className="copy-head">
        <span>
          {label} {hint && <span className="hint">{hint}</span>}
        </span>
        {children}
      </div>
      <div className="secret">
        <span>{text}</span>
        <Tip label={tr("复制{{label}}", { label })}>
          <button className="icon-btn sm" onClick={() => copy(text, label)}>
            <Icon of={Copy} size={18} />
          </button>
        </Tip>
      </div>
    </div>
  );
}

/** A password's text box, with an eye at its end that shows what is typed, and hides it again. */
export function Password(props: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  const [shown, setShown] = useState(false);
  return (
    <span className="password">
      <input {...props} type={shown ? "text" : "password"} autoCapitalize="off" spellCheck={false} />
      <Tip label={shown ? tr("隐藏密码") : tr("显示密码")}>
        <button type="button" className="icon-btn sm" onClick={() => setShown(!shown)}>
          <Icon of={shown ? EyeOff : Eye} size={18} />
        </button>
      </Tip>
    </span>
  );
}

export function Action({ label, value, onClick }: { label: string; value?: string; onClick(): void }) {
  return (
    <button className="row" onClick={onClick}>
      <div className="row-inner">
        <span>{label}</span>
        <span className="row-value">{value}</span>
        <span className="chev">
          <Icon of={ChevronRight} size={18} />
        </span>
      </div>
    </button>
  );
}

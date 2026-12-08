// The widgets' settings: a preview on top, then how they look. On Android those of the home-screen
// widgets (docs/android/widgets.md#小组件的设置); in the desktop app the desktop widget's, shown or not, with the
// same colours (docs/desktop.md#桌面小组件).

import { ChevronRight, Plus, RefreshCw, X } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useContext, useEffect, useState } from "react";
import { app } from "../api/http";
import { desktopWidget, widgetPageKey } from "../desktop";
import { type Hex, parseHex, roles } from "../domain/color";
import { dueKind, dueLabel, upperFirst } from "../domain/dates";
import { type WidgetDue, type WidgetFolders, type WidgetLook, type WidgetTextSize, type WidgetWeek, nativePalettes, widgetColors } from "../domain/widget-look";
import { NextTodo, type PlacedWidget, type WidgetKind, setWidgetFilter } from "../mobile";
import { type NextFilter, chosenFilter, filterParts, readyIn, setFilter, useFilter, widgetFilter } from "../next-filter";
import { useKept } from "../kept";
import { useCountdown, usePrefs, useView, useWeekStart } from "../session";
import { useAccent, useDark } from "../theme";
import { ColorPicker } from "../ui/color-picker";
import { Seg, Switch } from "../ui/controls";
import { forUser, RootContext, SafeAreaContext, Tip, useFeedback } from "../ui/feedback";
import { useMedia } from "../ui/hooks";
import { Icon } from "../ui/icons";
import { useTapOpens } from "../ui/menu";
import { setDesktopLook, useDesktopLook } from "../widget";
import { setZoom, useZoom } from "../zoom";
import { useTimeGridOn } from "./calendar";
import { FilterPanel } from "./filter";
import { useTaskColor } from "./folder-look";
import { PAGES, PanelPageIcon, PanelPageName } from "./Panel";
import { tr } from "../i18n";
import type { Task } from "../api/types/Task";

const SCALES: Record<WidgetTextSize, number> = { small: 0.88, standard: 1, large: 1.15 };

const SIZES: [WidgetTextSize, string][] = [
  ["small", tr("小")],
  ["standard", tr("标准")],
  ["large", tr("大")],
];

type Choice = "system" | "auto" | "white" | "black" | "own";

const SHOWN: [Exclude<WidgetFolders, "auto">, string][] = [
  ["show", tr("显示")],
  ["hide", tr("不显示")],
];

/** The desktop widget's tasks are two lines whatever its size: there `SHOWN` only. */
const FOLDERS: [WidgetFolders, string][] = [["auto", tr("自动")], ...SHOWN];

/** What the colours are chosen from, the same for the Android and the desktop widgets. */
type ColorLook = Pick<WidgetLook, "background" | "opacity" | "text">;

/** Which of `first`, white, black or one's own colour `color` is. */
const choice = (color: string): Choice => (color === "system" || color === "auto" || color === "white" || color === "black" ? color : "own");

/** A colour of one's own to start from, the widgets' green. */
const OWN: Hex = "#1b6b51";

export function WidgetSettings() {
  return app === "desktop" ? <DesktopWidget /> : <AndroidWidgets />;
}

function DesktopWidget() {
  const { snack } = useFeedback();
  const look = useDesktopLook();
  const size = useZoom("widget");
  const [widgets, setWidgets] = useState<Awaited<ReturnType<typeof desktopWidget.list>> | null>(null);
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const widgets = await desktopWidget.list();
        if (active) setWidgets(widgets);
      } catch (e) {
        if (active) snack(forUser(tr("读取桌面小组件的设置"), e));
      }
    };
    const listening = desktopWidget.onChange(() => void refresh()).then(
      (unlisten) => {
        if (active) void refresh();
        return unlisten;
      },
      (e: unknown) => {
        if (active) snack(forUser(tr("监听桌面小组件的变动"), e));
      },
    );
    return () => {
      active = false;
      void listening.then((unlisten) => unlisten?.());
    };
  }, [snack]);
  const root = useContext(RootContext);
  const safe = useContext(SafeAreaContext);
  const grid = useTimeGridOn();
  const [menu, setMenu] = useState(false);
  const tap = useTapOpens(() => setMenu(true));
  const add = (page: string) => void desktopWidget.add(page).catch((e: unknown) => snack(forUser(tr("添加桌面小组件"), e)));
  const dock = (on: boolean) => {
    setWidgets((w) => w && { ...w, dock: on });
    void desktopWidget.dock(on).catch((e: unknown) => {
      setWidgets((w) => w && { ...w, dock: !on });
      snack(forUser(tr("设置贴边收起"), e));
    });
  };
  return (
    <>
      <h2 className="group-title">{tr("桌面上的小组件")}</h2>
      <div className="group settings widget-list">
        {widgets?.labels.map((label) => (
          <DesktopWidgetRow key={label} label={label} />
        ))}
        <DropdownMenu.Root open={menu} onOpenChange={setMenu}>
          <DropdownMenu.Trigger className="row" disabled={!widgets || widgets.full} {...tap.trigger}>
            <span className="row-inner">
              <Icon of={Plus} size={18} />
              <span className="row-name">{tr("添加小组件")}</span>
            </span>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal container={root}>
            <DropdownMenu.Content className="menu" align="start" sideOffset={4} collisionBoundary={safe} {...tap.content}>
              {PAGES.filter((p) => grid || p.path !== "/calendar/time").map((p) => (
                <DropdownMenu.Item key={p.path} className="menu-item" onSelect={() => add(p.path)}>
                  <Icon of={p.icon} />
                  {p.name}
                </DropdownMenu.Item>
              ))}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
      <div className="group settings">
        <Switch label={tr("贴边收起")} sub={tr("拖到屏幕边缘时收起，鼠标移过去展开")} on={widgets?.dock ?? true} disabled={!widgets} onChange={dock} />
      </div>
      <Preview look={look} dark={useDark()} size={size} head={{ title: true, refresh: false, add: false }} folders={look.folders === "show"} due={look.due} tags />
      <Colors look={look} change={(to) => setDesktopLook({ ...look, ...to })} />
      <TextSize value={size} onChange={(z) => void setZoom("widget", z).catch((e: unknown) => snack(forUser(tr("设置文字大小"), e)))} />
      <Rows folders={look.folders} items={SHOWN} due={look.due} change={(to) => setDesktopLook({ ...look, ...to })} />
    </>
  );
}

/** A desktop widget: what it shows, and what it lists, tapped to pick that; a folder's page lists the
 * folder, whatever a filter says. */
function DesktopWidgetRow({ label }: { label: string }) {
  const { board } = useView();
  const [kept] = useKept(widgetPageKey(label));
  const path = kept ?? "/";
  const filter = useFilter(board, "next", label);
  const [picking, setPicking] = useState(false);
  const { snack } = useFeedback();
  const remove = () => void desktopWidget.remove(label).catch((e: unknown) => snack(forUser(tr("移除桌面小组件"), e)));
  const name = (
    <span>
      <PanelPageName path={path} />
    </span>
  );
  return (
    <div className="row">
      <div className="row-inner">
        <PanelPageIcon path={path} />
        {PAGES.some((p) => p.path === path) ? (
          <button type="button" className="folder-main" onClick={() => setPicking(true)}>
            {name}
            <span className="folder-sub">{filterParts(board, filter).join(tr("、")) || tr("全部")}</span>
          </button>
        ) : (
          <span className="folder-main">{name}</span>
        )}
        <span className="row-value">
          <Tip label={tr("移除小组件")}>
            <button type="button" className="icon-btn sm" onClick={remove}>
              <Icon of={X} size={18} />
            </button>
          </Tip>
        </span>
      </div>
      {picking && <FilterPanel filter={filter} set={(to) => setFilter(board.me, "next", to, label)} onClose={() => setPicking(false)} />}
    </div>
  );
}

/** The look last chosen and its saving, a moment later: kept apart from the page, which may be left and
 * opened again before then. */
let chosen: WidgetLook | null = null;
let saving: number | undefined;

function AndroidWidgets() {
  const { snack } = useFeedback();
  const [look, setLook] = useState(chosen);
  const dark = useMedia("(prefers-color-scheme: dark)");
  const weekStart = useWeekStart();
  useEffect(() => {
    if (!chosen) NextTodo.widgetLook().then(setLook, (e: unknown) => snack(forUser(tr("读取小组件的外观"), e)));
  }, [snack]);
  if (!look) return null;
  // The preview at once, the widgets a moment after the last change: dragging redraws them once.
  const change = (to: Partial<WidgetLook>) => {
    const next = { ...look, ...to };
    chosen = next;
    setLook(next);
    clearTimeout(saving);
    saving = window.setTimeout(
      () =>
        void NextTodo.setWidgetLook(next).catch((e: unknown) => {
          // Opened again, the page shows what the widgets have.
          if (chosen === next) chosen = null;
          snack(forUser(tr("设置小组件的外观"), e));
        }),
      300,
    );
  };
  return (
    <>
      <PlacedWidgets />
      <Preview look={look} dark={dark} size={look.size} head={look} folders={look.folders === "show"} due={look.due} />
      <Colors look={look} change={change} />
      <h2 className="group-title">{tr("标题栏")}</h2>
      <div className="group settings">
        <Switch label={tr("标题")} sub={tr("点按打开 App")} on={look.title} onChange={(title) => change({ title })} />
        <Switch label={tr("刷新按钮")} sub={tr("关闭后仍会定时自动刷新")} on={look.refresh} onChange={(refresh) => change({ refresh })} />
        <Switch label={tr("添加按钮")} sub={tr("“日程”没有添加按钮")} on={look.add} onChange={(add) => change({ add })} />
      </div>
      <TextSize value={look.size} onChange={(size) => change({ size })} />
      <Rows folders={look.folders} items={FOLDERS} due={look.due} change={change} />
      <h2 className="group-title">{tr("“一周”的日子")}</h2>
      <div style={{ margin: "0 16px 16px" }}>
        <Seg<WidgetWeek>
          label={tr("“一周”的日子")}
          items={[
            ["today", tr("从今天起 7 天")],
            ["week", weekStart === "sunday" ? tr("本周日到周六") : tr("本周一到周日")],
          ]}
          value={look.week}
          onChange={(week) => change({ week })}
        />
      </div>
    </>
  );
}

/** The panel pages showing what each kind of widget does, for their names and icons. */
const PAGE_OF: Record<WidgetKind, (typeof PAGES)[number]> = { next: PAGES[0], agenda: PAGES[1], week: PAGES[2], month: PAGES[3], timeline: PAGES[4] };

/** The widgets on the home screen, a row each saying what it lists, tapped to pick that
 * (docs/android/widgets.md#小组件的设置); those of a kind numbered as they were put there. */
function PlacedWidgets() {
  const { board } = useView();
  const { snack } = useFeedback();
  const [widgets, setWidgets] = useState<PlacedWidget[] | null>(null);
  const [picking, setPicking] = useState<number | null>(null);
  // Read again as the app comes back, a widget put on the home screen or taken off meanwhile.
  const [round, setRound] = useState(0);
  useEffect(() => {
    let active = true;
    NextTodo.widgets().then(
      ({ widgets }) => active && setWidgets(widgets),
      (e: unknown) => snack(forUser(tr("读取桌面上的小组件"), e)),
    );
    const shown = () => document.visibilityState === "visible" && setRound((r) => r + 1);
    document.addEventListener("visibilitychange", shown);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", shown);
    };
  }, [snack, round]);
  if (!widgets) return null;
  const chosen = widgets.find((w) => w.id === picking);
  const pick = (w: PlacedWidget, to: Partial<NextFilter>) => {
    const filter = { ...widgetFilter(board, w.filter), ...to };
    setWidgets(widgets.map((x) => (x.id === w.id ? { ...x, filter: chosenFilter(filter) } : x)));
    setWidgetFilter(board, w.id, filter).catch((e: unknown) => {
      snack(forUser(tr("设置小组件的筛选"), e));
      setRound((r) => r + 1);
    });
  };
  return (
    <>
      <h2 className="group-title">{tr("桌面上的小组件", { context: "android" })}</h2>
      <div className="group settings">
        {widgets.length ? (
          widgets.map((w) => {
            const page = PAGE_OF[w.kind];
            const kind = widgets.filter((x) => x.kind === w.kind);
            return (
              <button key={w.id} className="row pick" onClick={() => setPicking(w.id)}>
                <div className="row-inner">
                  <Icon of={page.icon} size={18} />
                  <span className="row-name">{kind.length > 1 ? `${page.name} ${kind.indexOf(w) + 1}` : page.name}</span>
                  <span className="row-value long">{filterParts(board, widgetFilter(board, w.filter)).join(tr("、")) || tr("全部")}</span>
                  <Icon of={ChevronRight} size={16} />
                </div>
              </button>
            );
          })
        ) : (
          <div className="row">
            <div className="row-inner muted">{tr("桌面上还没有 NextTodo 小组件")}</div>
          </div>
        )}
      </div>
      <p className="empty">{tr("在手机桌面长按空白处，从“小组件”中添加 NextTodo。")}</p>
      {chosen && <FilterPanel filter={widgetFilter(board, chosen.filter)} set={(to) => pick(chosen, to)} onClose={() => setPicking(null)} />}
    </>
  );
}

/** The background's colour and opacity, and the text's colour. */
function Colors({ look, change }: { look: ColorLook; change(to: Partial<ColorLook>): void }) {
  const colors = (key: "background" | "text", first: [Choice, string]) => {
    const value = look[key];
    const own = parseHex(value);
    return (
      <>
        <div style={{ margin: "0 16px" }}>
          <Seg<Choice>
            label={key === "background" ? tr("背景颜色") : tr("文字颜色")}
            items={[first, ["white", tr("白色")], ["black", tr("黑色")], ["own", tr("自定义")]]}
            value={choice(value)}
            onChange={(c) => change({ [key]: c === "own" ? OWN : c })}
          />
        </div>
        {own && (
          <div className="widget-picker">
            <ColorPicker value={own} onChange={(c) => change({ [key]: c })} />
          </div>
        )}
      </>
    );
  };
  return (
    <>
      <h2 className="group-title">{tr("背景颜色")}</h2>
      {colors("background", ["system", app === "desktop" ? tr("跟随主题") : tr("跟随系统")])}
      <div className="group settings">
        <label className="row">
          <div className="row-inner">
            <span className="row-name">{tr("不透明度")}</span>
            <input
              className="range"
              type="range"
              min={0}
              max={100}
              step={5}
              value={look.opacity}
              aria-valuetext={`${look.opacity}%`}
              onChange={(e) => change({ opacity: Number(e.target.value) })}
            />
            <span className="row-value range-value">{look.opacity}%</span>
          </div>
        </label>
      </div>
      <h2 className="group-title">{tr("文字颜色")}</h2>
      {colors("text", ["auto", tr("自动")])}
    </>
  );
}

/** Whether tasks have a line with their folder, chosen from `items`, and how due dates are written. */
function Rows<F extends WidgetFolders>({
  folders,
  items,
  due,
  change,
}: {
  folders: F;
  items: [F, string][];
  due: WidgetDue;
  change(to: { folders?: F; due?: WidgetDue }): void;
}) {
  const auto = items.some(([f]) => f === "auto");
  return (
    <>
      <h2 className="group-title">{tr("文件夹")}</h2>
      <div style={{ margin: "0 16px" }}>
        <Seg<F> label={tr("文件夹")} items={items} value={folders} onChange={(f) => change({ folders: f })} />
      </div>
      <p className="group-note">{auto ? tr("事项下面一行写所在的文件夹。自动：小组件够高时才写；“接下来”“一周”里，颜色已经分得出文件夹时也不写。") : tr("事项下面一行写所在的文件夹。")}</p>
      <h2 className="group-title">{tr("截止时间")}</h2>
      <div style={{ margin: "0 16px" }}>
        <Seg<WidgetDue>
          label={tr("截止时间")}
          items={[
            ["follow", tr("跟随“倒数日”")],
            ["date", tr("日期")],
            ["countdown", tr("还有几天")],
          ]}
          value={due}
          onChange={(d) => change({ due: d })}
        />
      </div>
      <p className="group-note">{tr("跟随时和 App 一样，按“外观”里的“倒数日”写。")}</p>
    </>
  );
}

function TextSize({ value, onChange }: { value: WidgetTextSize; onChange(size: WidgetTextSize): void }) {
  return (
    <>
      <h2 className="group-title">{tr("文字大小")}</h2>
      <div style={{ margin: "0 16px 16px" }}>
        <Seg<WidgetTextSize> label={tr("文字大小")} items={SIZES} value={value} onChange={onChange} />
      </div>
    </>
  );
}

/** The “接下来” widget as `look` has it, its first three tasks, over a wallpaper half light and half
 * dark: how the opacity and the text colour come out on either. As the system or the app is light or
 * dark, as the widgets are. */
function Preview({
  look,
  dark,
  size,
  head,
  folders,
  due: written,
  tags = false,
}: {
  look: ColorLook;
  dark: boolean;
  size: WidgetTextSize;
  head: Pick<WidgetLook, "title" | "refresh" | "add">;
  /** Whether tasks have a second line with their folder. */
  folders: boolean;
  due: WidgetDue;
  /** Whether “跟随” goes by tags' “倒数日” too, as the desktop's widgets do; Android's go by “倒数日” alone. */
  tags?: boolean;
}) {
  const { board } = useView();
  const tasks = readyIn(board, widgetFilter(board)).slice(0, 3);
  const c = widgetColors(look, dark, nativePalettes(useAccent()));
  const taskColor = useTaskColor();
  const followed = usePrefs().countdown === true;
  const counts = useCountdown();
  const countdown = (t: Task) => (written === "follow" ? (tags ? counts(t) : followed) : written === "countdown");
  const now = new Date();
  const headed = head.title || head.refresh || head.add;
  return (
    <div className="widget-stage" aria-label={tr("小组件预览")} role="img">
      <div className="widget-wall">
        <div
          className="widget-card"
          style={{
            paddingTop: headed ? 0 : 10,
            background: c.background,
            color: c.text,
            "--scale": SCALES[size],
            "--w-divider": c.divider,
            "--w-primary": c.primary,
          }}
        >
          {headed && (
            <div className={`widget-head${head.title ? "" : " low"}`}>
              <b>{head.title && tr("接下来")}</b>
              <span className="widget-buttons" style={{ color: c.secondary }}>
                {head.refresh && <Icon of={RefreshCw} size={18} />}
                {head.add && <Icon of={Plus} size={20} />}
              </span>
            </div>
          )}
          {tasks.length ? (
            tasks.map((t) => {
              // As the widget shows it (docs/design/dates.md#后续的截止).
              const by = board.dueBy().get(t.id);
              const dated = t.due ? { ...t, due: t.due } : by;
              const kind = dated && dueKind(dated.due, now);
              const hex = taskColor(t);
              const meta = (
                <>
                  {dated && (
                    <span className="widget-meta" style={{ color: kind === "overdue" ? c.overdue : kind === "today" ? c.today : c.secondary }}>
                      {t.due ? "" : tr("后续 ")}
                      {upperFirst(dueLabel(dated.due, now, countdown(dated)))}
                    </span>
                  )}
                  {t.due && by && (
                    <span className="widget-meta" style={{ color: c.today, fontWeight: 500 }}>
                      {tr("晚于后续")}
                    </span>
                  )}
                </>
              );
              return (
                <div key={t.id} className="widget-row">
                  <span className="widget-circle" style={hex ? { "--w-primary": roles(hex)[c.tone] } : undefined} />
                  {folders ? (
                    <span className="widget-lines">
                      <span className="widget-title">{t.title}</span>
                      <span className="widget-sub">
                        <span className="widget-place" style={{ color: c.secondary }}>
                          {t.folder_id && board.place(t.folder_id)}
                        </span>
                        {meta}
                      </span>
                    </span>
                  ) : (
                    <>
                      <span className="widget-title">{t.title}</span>
                      {meta}
                    </>
                  )}
                </div>
              );
            })
          ) : (
            <div className="widget-note" style={{ color: c.secondary }}>
              {tr("暂无可做的事项")}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// The look (docs/ui/settings.md): the theme, the accent colour, tasks in their folder's, the calendar and,
// in the phone apps the app icon, in the desktop app the zoom.

import type { Region } from "../api/types/Region";
import type { WeekStart } from "../api/types/WeekStart";
import { usePrefs, useSetPrefs, useView, useWeekStart } from "../session";
import { useEffect, useState } from "react";
import { app, desktopOs, phoneApp } from "../api/http";
import { baseOf, follow, following } from "../app-icon";
import { type Hex } from "../domain/color";
import { type Preset, hueOf, isPreset, nearestPreset, primaryOf } from "../domain/accent";
import { type AppIcon, type IconBase, NextTodo } from "../mobile";
import { type Theme, setTheme, startOwn, tuneAccent, useAccent, useDark, useTheme } from "../theme";
import { type Zoom, type Zoomed, setZoom, useZoom } from "../zoom";
import { ColorPicker } from "../ui/color-picker";
import { REGIONS, regionName } from "../domain/holidays";
import { Select, Seg, Swatch, Switch } from "../ui/controls";
import { useTimeGridOn } from "./calendar";
import { useMarkedRegion } from "./daynote";
import { forUser, useFeedback } from "../ui/feedback";

const THEMES: [Theme, string][] = [
  ["system", "跟随系统"],
  ["light", "浅色"],
  ["dark", "深色"],
];

const WEEK_STARTS: [WeekStart, string][] = [
  ["monday", "周一"],
  ["sunday", "周日"],
];

/** Whose days off calendars mark, or none (docs/design/repeat.md#其他地区), a line before each area's. */
const HOLIDAYS: ([Region | "none", string] | null)[] = [
  ["none", "不标"],
  ...REGIONS.flatMap((r): ([Region, string] | null)[] => [...(["CN", "HK", "SG", "US", "GB", "AU"].includes(r) ? [null] : []), [r, regionName(r)]]),
];

const ACCENTS: ["emerald" | Preset, string][] = [
  ["emerald", "翡翠绿"],
  ["lime", "草绿"],
  ["cyan", "青"],
  ["blue", "蓝"],
  ["indigo", "靛蓝"],
  ["purple", "紫"],
  ["pink", "粉"],
  ["gray", "灰"],
];

/** The last colour of the user's own dragged to, kept in the account a moment later: dragging makes one
 * change. Apart from the page, which may be left before then. */
let resting: number | undefined;

export function Appearance() {
  const theme = useTheme();
  const grid = useTimeGridOn();
  const region = useMarkedRegion();
  const weekStart = useWeekStart();
  const prefs = usePrefs();
  const taskColors = prefs.task_colors !== false;
  const countdown = prefs.countdown === true;
  const lunar = prefs.lunar !== false;
  const setPrefs = useSetPrefs();
  const setAccent = (accent: string) => {
    clearTimeout(resting);
    setPrefs({ accent });
  };
  // Until the account's settings are known, saying why it cannot be set, rather than showing it.
  const known = useView().board.snapshot.prefs !== undefined;
  const tune = (color: Hex) => {
    if (!known) return setPrefs({ accent: color });
    tuneAccent(color);
    clearTimeout(resting);
    resting = window.setTimeout(() => setPrefs({ accent: color }), 300);
  };
  const accent = useAccent();
  const dark = useDark();
  const own = accent === "emerald" || isPreset(accent) ? null : accent;
  // HCT hues from the red of what is overdue to the amber of what is due today.
  const hue = own && hueOf(own);
  const [picking, setPicking] = useState(false);
  return (
    <>
      <h2 className="group-title">主题</h2>
      <div style={{ margin: "0 16px" }}>
        <Seg<Theme> label="主题" items={THEMES} value={theme} onChange={setTheme} />
      </div>
      <h2 className="group-title">主题色</h2>
      <div className="color-choices accents">
        {ACCENTS.map(([a, name]) => (
          <Swatch
            key={a}
            label={name}
            color={swatchOf(a, dark)}
            chosen={a === accent}
            onChoose={() => (setAccent(a), setPicking(false))}
          />
        ))}
        <Swatch
          label="自定义"
          color={own ? primaryOf(own, dark) : undefined}
          rainbow
          chosen={own !== null}
          onChoose={() => (own ? setPicking(!picking) : (setAccent(startOwn()), setPicking(true)))}
        />
      </div>
      {own && (
        <div hidden={!picking}>
          <ColorPicker value={own} onChange={tune} hueOnly />
          {hue !== null && hue >= 10 && hue <= 100 && <p className="group-note">与逾期的红色、今天到期的琥珀色相近，可能难以区分</p>}
        </div>
      )}
      <h2 className="group-title">事项</h2>
      <div className="group settings">
        <Switch label="事项用文件夹的颜色" sub="勾选圆圈和日历中的事项用所在文件夹的颜色" on={taskColors} onChange={(on) => setPrefs({ task_colors: on })} />
        <Switch label="倒数日" sub="截止写成还有几天，如“还有 20 天”" on={countdown} onChange={(on) => setPrefs({ countdown: on })} />
      </div>
      {phoneApp && <AppIcons />}
      {app === "desktop" && <Zooms />}
      <h2 className="group-title">日历</h2>
      <div className="group settings">
        <div className="row">
          <div className="row-inner controls">
            一周的第一天
            <span className="row-value">
              <Seg<WeekStart> small label="一周的第一天" items={WEEK_STARTS} value={weekStart} onChange={(week_start) => setPrefs({ week_start })} />
            </span>
          </div>
        </div>
        <Switch label="农历" sub="在日历中写出农历日子和节气" on={lunar} onChange={(on) => setPrefs({ lunar: on })} />
        <Select<Region | "none">
          look="row"
          label="节假日"
          items={HOLIDAYS}
          value={region ?? "none"}
          onChange={(r) => setPrefs(r === "none" ? { holidays: false } : { holidays: null, holiday_region: r === "CN" ? null : r })}
        />
        <Switch label="时间轴视图" sub="在日历中按小时查看一周的事项" on={grid} onChange={(on) => setPrefs({ time_grid: on })} />
      </div>
    </>
  );
}

const swatchOf = (a: "emerald" | Preset, dark: boolean) => (a === "emerald" ? "var(--accent-emerald)" : primaryOf(a, dark));

const BASES: [IconBase, string][] = [
  ["dark", "深色底"],
  ["white", "白底"],
];

/** The app icon (docs/ui.md#换图标): a row of each tile, the accents' colours column by column under their
 * swatches, and following the accent. */
function AppIcons() {
  const { snack } = useFeedback();
  const dark = useDark();
  const color = nearestPreset(useAccent());
  const [shown, setShown] = useState<AppIcon>();
  const [follows, setFollows] = useState(following);
  useEffect(() => void NextTodo.appIcon().then(({ icon }) => setShown(icon)), []);
  // Following, the icon is the accent's, which the app puts on the home screen a moment after it changes.
  const icon: AppIcon | undefined = follows ? `${color}-${follows}` : shown;
  const show = (next: AppIcon, base: IconBase | null) => {
    const was = follows;
    follow(base);
    setFollows(base);
    setShown(next);
    // Not changed: back to following as before, and to the icon there is.
    NextTodo.setAppIcon({ icon: next }).catch((e: unknown) => {
      snack(forUser("更换图标", e));
      follow(was);
      setFollows(was);
      void NextTodo.appIcon().then(({ icon }) => setShown(icon));
    });
  };
  return (
    <>
      <h2 className="group-title">App 图标</h2>
      {BASES.map(([base, tile]) => (
        <div key={base} className="color-choices accents">
          {ACCENTS.map(([a, name]) => {
            const it: AppIcon = `${a}-${base}`;
            return (
              <button key={it} type="button" className="color-choice" aria-label={`${name}，${tile}`} aria-pressed={it === icon} title={`${name}，${tile}`} onClick={() => show(it, follows && a === color ? base : null)}>
                <img className={`app-icon ${base}`} src={`/app-icons/${it}.svg`} alt="" style={{ "--swatch": swatchOf(a, dark) }} />
              </button>
            );
          })}
        </div>
      ))}
      <div className="group settings">
        <Switch
          label="跟随主题色"
          sub="更换主题色时，图标换成相同的颜色"
          on={follows !== null}
          onChange={(on) => {
            const base = baseOf(icon ?? "emerald-dark");
            show(`${color}-${base}`, on ? base : null);
          }}
        />
      </div>
      {app === "android" && <p className="group-note">离开 NextTodo 后更换图标，部分桌面会将它移到别处</p>}
    </>
  );
}

const ZOOMS: [Zoom, string][] = [
  ["small", "小"],
  ["standard", "标准"],
  ["large", "大"],
];

/** How large each window of the desktop app draws (docs/desktop.md#界面大小). */
function Zooms() {
  const { snack } = useFeedback();
  const zooms: [Zoomed, string, Zoom][] = [
    ["main", "主窗口", useZoom("main")],
    ["panel", desktopOs === "macOS" ? "菜单栏小窗" : "托盘小窗", useZoom("panel")],
  ];
  return (
    <>
      <h2 className="group-title">界面大小</h2>
      <div className="group settings">
        {zooms.map(([w, name, value]) => (
          <div key={w} className="row">
            <div className="row-inner controls">
              {name}
              <span className="row-value">
                <Seg<Zoom> small label={`${name}的界面大小`} items={ZOOMS} value={value} onChange={(z) => void setZoom(w, z).catch((e: unknown) => snack(forUser("设置界面大小", e)))} />
              </span>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

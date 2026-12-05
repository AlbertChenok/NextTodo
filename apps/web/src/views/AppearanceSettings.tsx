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
import { type AppIcon, type IconBase, type IconColour, NextTodo } from "../mobile";
import { type Theme, setTheme, startOwn, tuneAccent, useAccent, useDark, useTheme } from "../theme";
import { type Zoom, type Zoomed, setZoom, useZoom } from "../zoom";
import { ColorPicker } from "../ui/color-picker";
import { REGIONS, regionName } from "../domain/holidays";
import { Select, Seg, Swatch, Switch } from "../ui/controls";
import { useTimeGridOn } from "./calendar";
import { useMarkedRegion } from "./daynote";
import { forUser, useFeedback } from "../ui/feedback";
import { LANGUAGES, type LanguageSetting, tr } from "../i18n";

const LANGUAGE_SETTINGS: [LanguageSetting, string][] = [["system", tr("跟随系统")], ...LANGUAGES];

const THEMES: [Theme, string][] = [
  ["system", tr("跟随系统")],
  ["light", tr("浅色")],
  ["dark", tr("深色")],
];

const WEEK_STARTS: [WeekStart, string][] = [
  ["monday", tr("周一")],
  ["sunday", tr("周日")],
];

/** Whose days off calendars mark, or none (docs/design/repeat.md#其他地区), a line before each area's. */
const HOLIDAYS: ([Region | "none", string] | null)[] = [
  ["none", tr("不标")],
  ...REGIONS.flatMap((r): ([Region, string] | null)[] => [...(["CN", "HK", "SG", "US", "GB", "AU"].includes(r) ? [null] : []), [r, regionName(r)]]),
];

const ACCENTS: ["emerald" | Preset, string][] = [
  ["emerald", tr("翡翠绿")],
  ["lime", tr("草绿")],
  ["cyan", tr("青")],
  ["blue", tr("蓝")],
  ["indigo", tr("靛蓝")],
  ["purple", tr("紫")],
  ["pink", tr("粉")],
  ["gray", tr("灰")],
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
      <div className="group settings">
        <Select<LanguageSetting>
          look="row"
          label={tr("语言")}
          items={LANGUAGE_SETTINGS}
          value={prefs.language ?? "system"}
          onChange={(l) => setPrefs({ language: l === "system" ? null : l })}
        />
      </div>
      <h2 className="group-title">{tr("主题")}</h2>
      <div style={{ margin: "0 16px" }}>
        <Seg<Theme> label={tr("主题")} items={THEMES} value={theme} onChange={setTheme} />
      </div>
      <h2 className="group-title">{tr("主题色")}</h2>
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
          label={tr("自定义")}
          color={own ? primaryOf(own, dark) : undefined}
          rainbow
          chosen={own !== null}
          onChoose={() => (own ? setPicking(!picking) : (setAccent(startOwn()), setPicking(true)))}
        />
      </div>
      {own && (
        <div hidden={!picking}>
          <ColorPicker value={own} onChange={tune} hueOnly />
          {hue !== null && hue >= 10 && hue <= 100 && <p className="group-note">{tr("与逾期的红色、今天到期的琥珀色相近，可能难以区分")}</p>}
        </div>
      )}
      <h2 className="group-title">{tr("事项")}</h2>
      <div className="group settings">
        <Switch label={tr("事项用文件夹的颜色")} sub={tr("勾选圆圈和日历中的事项用所在文件夹的颜色")} on={taskColors} onChange={(on) => setPrefs({ task_colors: on })} />
        <Switch label={tr("倒数日")} sub={tr("截止写成还有几天，如“还有 20 天”")} on={countdown} onChange={(on) => setPrefs({ countdown: on })} />
      </div>
      {phoneApp && <AppIcons />}
      {app === "desktop" && <Zooms />}
      <h2 className="group-title">{tr("日历")}</h2>
      <div className="group settings">
        <div className="row">
          <div className="row-inner controls">
            {tr("一周的第一天")}
            <span className="row-value">
              <Seg<WeekStart> small label={tr("一周的第一天")} items={WEEK_STARTS} value={weekStart} onChange={(week_start) => setPrefs({ week_start })} />
            </span>
          </div>
        </div>
        <Switch label={tr("农历")} sub={tr("在日历中写出农历日子和节气")} on={lunar} onChange={(on) => setPrefs({ lunar: on })} />
        <Select<Region | "none">
          look="row"
          label={tr("节假日")}
          items={HOLIDAYS}
          value={region ?? "none"}
          onChange={(r) => setPrefs(r === "none" ? { holidays: false } : { holidays: null, holiday_region: r === "CN" ? null : r })}
        />
        <Switch label={tr("时间轴视图")} sub={tr("在日历中按小时查看一周的事项")} on={grid} onChange={(on) => setPrefs({ time_grid: on })} />
      </div>
    </>
  );
}

const swatchOf = (a: "emerald" | Preset, dark: boolean) => (a === "emerald" ? "var(--accent-emerald)" : primaryOf(a, dark));

/** The accents' columns, and under 自定义 black and white, which no accent's icon is. */
const ICON_COLOURS: [IconColour, string][] = [...ACCENTS, ["mono", tr("黑白")]];

const BASES: [IconBase, string][] = [
  ["dark", tr("深色底")],
  ["white", tr("白底")],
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
      snack(forUser(tr("更换图标"), e));
      follow(was);
      setFollows(was);
      void NextTodo.appIcon().then(({ icon }) => setShown(icon));
    });
  };
  return (
    <>
      <h2 className="group-title">{tr("App 图标")}</h2>
      {BASES.map(([base, tile]) => (
        <div key={base} className="color-choices accents">
          {ICON_COLOURS.map(([a, name]) => {
            const it: AppIcon = `${a}-${base}`;
            return (
              <button key={it} type="button" className="color-choice" aria-label={tr("{{name}}，{{tile}}", { name, tile })} aria-pressed={it === icon} title={tr("{{name}}，{{tile}}", { name, tile })} onClick={() => show(it, follows && a === color ? base : null)}>
                <img className={`app-icon ${a === "mono" ? "mono " : ""}${base}`} src={`/app-icons/${it}.svg`} alt="" style={{ "--swatch": a === "mono" ? "var(--on-surface)" : swatchOf(a, dark) }} />
              </button>
            );
          })}
        </div>
      ))}
      <div className="group settings">
        <Switch
          label={tr("跟随主题色")}
          sub={tr("更换主题色时，图标换成相同的颜色")}
          on={follows !== null}
          onChange={(on) => {
            const base = baseOf(icon ?? "emerald-dark");
            show(`${color}-${base}`, on ? base : null);
          }}
        />
      </div>
      {app === "android" && <p className="group-note">{tr("离开 NextTodo 后更换图标，部分桌面会将它移到别处")}</p>}
    </>
  );
}

const ZOOMS: [Zoom, string][] = [
  ["small", tr("小")],
  ["standard", tr("标准")],
  ["large", tr("大")],
];

/** How large each window of the desktop app draws (docs/desktop.md#界面大小). */
function Zooms() {
  const { snack } = useFeedback();
  const zooms: [Zoomed, string, Zoom][] = [
    ["main", tr("主窗口"), useZoom("main")],
    ["panel", desktopOs === "macOS" ? tr("菜单栏小窗") : tr("托盘小窗"), useZoom("panel")],
  ];
  return (
    <>
      <h2 className="group-title">{tr("界面大小")}</h2>
      <div className="group settings">
        {zooms.map(([w, name, value]) => (
          <div key={w} className="row">
            <div className="row-inner controls">
              {name}
              <span className="row-value">
                <Seg<Zoom> small label={tr("{{name}}的界面大小", { name })} items={ZOOMS} value={value} onChange={(z) => void setZoom(w, z).catch((e: unknown) => snack(forUser(tr("设置界面大小"), e)))} />
              </span>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

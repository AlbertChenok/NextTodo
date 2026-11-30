// The look (docs/ui/settings.md): the theme, the accent colour, tasks in their folder's, the calendar and,
// in the desktop app, the zoom.

import { usePrefs, useSetPrefs, useView } from "../session";
import { useState } from "react";
import { app, desktopOs } from "../api/http";
import { type Hex } from "../domain/color";
import { type Preset, hueOf, isPreset, primaryOf } from "../domain/accent";
import { type Theme, setTheme, startOwn, tuneAccent, useAccent, useDark, useTheme } from "../theme";
import { type Zoom, type Zoomed, setZoom, useZoom } from "../zoom";
import { ColorPicker } from "../ui/color-picker";
import { Seg, Swatch, Switch } from "../ui/controls";
import { useTimeGridOn } from "./calendar";
import { useHolidayMarks } from "./daynote";
import { forUser, useFeedback } from "../ui/feedback";

const THEMES: [Theme, string][] = [
  ["system", "跟随系统"],
  ["light", "浅色"],
  ["dark", "深色"],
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
  const marks = useHolidayMarks();
  const taskColors = usePrefs().task_colors !== false;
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
            color={a === "emerald" ? "var(--accent-emerald)" : primaryOf(a, dark)}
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
      <div className="group settings">
        <Switch label="事项用文件夹的颜色" sub="勾选圆圈和日历中的事项用所在文件夹的颜色" on={taskColors} onChange={(on) => setPrefs({ task_colors: on })} />
      </div>
      {app === "desktop" && <Zooms />}
      <h2 className="group-title">日历</h2>
      <div className="group settings">
        <Switch label="时间轴视图" sub="在日历中按小时查看一周的事项" on={grid} onChange={(on) => setPrefs({ time_grid: on })} />
        <Switch label="放假和补班" sub="在日历中标出国家规定的放假和补班" on={marks} onChange={(on) => setPrefs({ holidays: on })} />
      </div>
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

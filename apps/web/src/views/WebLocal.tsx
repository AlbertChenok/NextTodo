// Local mode on the app page (docs/local/web.md): the page before the data is first used, the banners
// over the app while the data may be lost and when a backup is due, and the settings card.

import { ChevronRight, TriangleAlert } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import * as backups from "../browser/backup";
import * as browser from "../browser/link";
import * as place from "../browser/place";
import { dateOf } from "../domain/dates";
import * as local from "../local";
import { useSession } from "../session";
import type { Store } from "../sync/store";
import { Action, Select } from "../ui/controls";
import { Modal, forUser, useFeedback } from "../ui/feedback";
import { useCopy } from "../ui/clipboard";
import { Help } from "../ui/help";
import { Icon } from "../ui/icons";
import { Brand } from "./Login";
import { BETWEEN, tr } from "../i18n";

const BEGUN = "nexttodo.webBegun";

/** Whether the data here has been used, or the page before it is to be shown
 * (docs/local/web.md#打开): cleared with the data, by the browser. */
export const begun = () => localStorage.getItem(BEGUN) !== null;
const begin = () => localStorage.setItem(BEGUN, "1");

const usePlace = () => useSyncExternalStore(place.subscribe, place.where);
const useMadeAhead = () => useSyncExternalStore(backups.subscribe, backups.madeAhead);
const useLastBackup = () => useSyncExternalStore(backups.subscribe, () => backups.kept().backedUp);
const useEvery = () => useSyncExternalStore(backups.subscribe, backups.every);
const useDue = () => useSyncExternalStore(backups.subscribe, () => backups.due(backups.kept(), backups.every(), Date.now()));

const useConfirmRestore = () => {
  const { confirm } = useFeedback();
  return (body: string) => confirm({ title: tr("用备份替换这台设备上的全部数据？"), body, ok: tr("恢复"), danger: true });
};

/** A backup of `store` made ahead, to be handed over at a tap (docs/local/web.md#点一下就备份). */
function useBackup(store: Store) {
  const { snack } = useFeedback();
  const made = useMadeAhead();
  useEffect(() => backups.prepare(store), [store]);
  return { made, backup: () => void local.backup(store).catch((e) => snack(forUser(tr("备份"), e))) };
}

/** Why the data here may be lost. */
const whyLost = (where: place.Place) =>
  where.way === "inApp" ? tr("在 App 内打开的网页，数据会随清理缓存删除。") : where.way === "ios" ? tr("Safari 中的网站 7 天未打开，数据会被删除。") : tr("浏览器空间不足时，可能删除这些数据。");

/** What to do, `recommended` where it is offered beside using the page as it is. */
const addTitle = (where: place.Place, recommended = false) =>
  where.way === "inApp" ? tr("在浏览器中打开") : !where.addable ? tr("安装为应用") : recommended ? tr("添加到主屏幕（推荐）") : tr("添加到主屏幕");

/** The steps in this browser, but for its own install prompt, and once added. */
function stepsOf({ way, system }: place.Place): string {
  switch (way) {
    case "inApp":
      return system === "ios" ? tr("点右上角的 ⋯，选择“在 Safari 中打开”。") : tr("点右上角的 ⋯，选择“在浏览器打开”。");
    case "ios":
      return tr("点“共享”（找不到时先点地址栏旁的 ⋯），选择“添加到主屏幕”，再点“添加”；有“作为 Web App 打开”的，保持开启。此后从主屏幕打开。");
    case "iosOther":
      return tr("点“共享”，选择“添加到主屏幕”，此后从主屏幕打开。找不到的，请用 Safari 打开。");
    case "huawei":
      return tr("点底部的 ≡，选择“添加至桌面”。");
    case "harmony":
      return tr("在浏览器菜单中选择“添加到桌面”。");
    case "edge":
      return tr("点底部的 ⋯，选择“添加到手机”。");
    case "samsung":
      return tr("点底部的 ≡，选择“添加页面至”，再选择“主屏幕”。");
    case "firefox":
      return tr("点 ⋮，选择“安装”或“添加到主屏幕”。");
    case "android":
      return tr("在浏览器菜单中选择“添加到桌面”或“添加到主屏幕”。找不到的，请用 Edge 打开，各应用商店均可下载。");
    case "menu":
    case "install":
    case "installed":
      return tr("在浏览器菜单中选择“添加到主屏幕”或“安装应用”，此后从那里打开。");
  }
}

const APP_URL = new URL(import.meta.env.BASE_URL, location.origin).href;

/** How to add the page to the home screen, or first to open it in a browser
 * (docs/local/web.md#添加到主屏幕); where that leads to another browser, to back up what is in `store`
 * first. */
function Steps({ where, store }: { where: place.Place; store?: Store }) {
  const { snack } = useFeedback();
  const copy = useCopy();
  const { way, system, addable } = where;
  if (way === "installed") return <p>{tr("已添加，此后从主屏幕打开。")}</p>;
  const elsewhere = way === "inApp" || way === "iosOther" || way === "android";
  const install = () => void place.install().catch((e) => snack(forUser(tr("添加到主屏幕"), e)));
  return (
    <>
      {/* Without it adding says nothing, and no icon shows up. */}
      {system === "android" && way !== "inApp" && (
        <p>{tr("先在手机设置中为这个浏览器开启“桌面快捷方式”权限（有的手机叫“创建桌面快捷方式”）。未开启时添加不会有任何提示，桌面上也不会出现图标。")}</p>
      )}
      {way === "install" ? (
        <button className="filled-btn" onClick={install}>
          {addable ? tr("添加到主屏幕") : tr("安装")}
        </button>
      ) : (
        <p>{stepsOf(where)}</p>
      )}
      {way === "inApp" && system !== "ios" && <p>{system === "harmony" ? tr("推荐用华为浏览器，可添加到桌面。") : tr("推荐用 Edge 或 Chrome，可添加到主屏幕。")}</p>}
      {elsewhere && (
        <div className="add-url">
          <span>{APP_URL}</span>
          <button className="text-btn" onClick={() => void copy(APP_URL, tr("网址"))}>
            {tr("复制网址")}
          </button>
        </div>
      )}
      {elsewhere && store && <BackUpFirst store={store} />}
      {addable && way !== "inApp" && <p className="note">{tr("已添加过的，请从主屏幕打开 NextTodo。")}</p>}
    </>
  );
}

/** Before moving to another browser: the data here goes along only in a backup. */
function BackUpFirst({ store }: { store: Store }) {
  const { made, backup } = useBackup(store);
  return (
    <p className="note">
      {tr("已有的事项，请先在这里备份，再到新的浏览器中恢复。")}
      <button className="text-btn" disabled={made === null} onClick={backup}>
        {made === null ? tr("正在准备") : tr("备份")}
      </button>
    </p>
  );
}

/** Shown in the page before the data is first used just now: what the banner would say has been said. */
let introduced = false;

/** The page before the data here is first used: where it is kept and how to keep it, then to start,
 * or to restore a backup. */
export function WebIntro({ onStart }: { onStart(): void }) {
  const where = usePlace();
  const confirmRestore = useConfirmRestore();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  // Till the server has started, and the app takes this page's place.
  const start = () => {
    setBusy(true);
    begin();
    introduced = true;
    onStart();
  };
  const restore = async () => {
    setBusy(true);
    setFailed("");
    try {
      // Begun once it is to replace the data: the page loads again into it.
      await local.restore(async (body) => (await confirmRestore(body)) && (begin(), true));
    } catch (e) {
      setFailed(forUser(tr("恢复备份"), e));
    }
    // Started for it, the server stops: the page holds no data while it is shown.
    browser.stop();
    setBusy(false);
  };
  const adding = where.addable || !where.reliable || where.way === "install";
  return (
    <div className="login">
      <div className="login-card">
        <Brand />
        <p className="login-setup">{tr("数据只保存在这个浏览器里，清除浏览器数据会一并删除。")}</p>
        {where.iosHome && <p className="login-setup">{tr("在 Safari 中用过的，数据不在这里：先在 Safari 中备份，再在这里恢复。")}</p>}
        {!where.reliable && <p className="login-setup warn-text">{whyLost(where)}</p>}
        {adding && (
          <div className="add-home">
            <h2>{addTitle(where, true)}</h2>
            <Steps where={where} />
          </div>
        )}
        {failed && <p className="form-error">{failed}</p>}
        {where.way !== "inApp" && (
          <button className={adding && where.way === "install" ? "tonal-btn" : "filled-btn"} disabled={busy} onClick={start}>
            {where.reliable ? tr("开始使用") : tr("直接使用（仅供体验，数据可能丢失）")}
          </button>
        )}
        <div className="login-local">
          {/* Out of the app's browser first: this only as a way to try it. */}
          {where.way === "inApp" && (
            <button className="text-btn" disabled={busy} onClick={start}>
              {tr("在这里直接使用（仅供体验，数据可能丢失）")}
            </button>
          )}
          <button className="text-btn" disabled={busy} onClick={() => void restore()}>
            {tr("从备份恢复")}
          </button>
          <p>
            {tr("电脑上装有 NextTodo 的，可连接电脑使用，数据保存在电脑上。")}
            {BETWEEN}
            <Help to="local#lan">{tr("如何连接")}</Help>
          </p>
        </div>
      </div>
    </div>
  );
}

/** Where the data is kept, and how to keep it there when it may be lost. */
function Explain({ onClose }: { onClose(): void }) {
  const { store } = useSession();
  const where = usePlace();
  return (
    <Modal title={where.reliable ? tr("数据存放可靠") : tr("数据可能丢失")} onClose={onClose}>
      <p className="empty">{where.reliable ? tr("浏览器不会自动删除这里的数据，但清除浏览器数据时仍会一并删除，请定期备份。") : whyLost(where)}</p>
      {!where.reliable && (
        <div className="add-home flat">
          <h2>{addTitle(where, true)}</h2>
          <Steps where={where} store={store} />
        </div>
      )}
    </Modal>
  );
}

/** How to add the page to the home screen, asked for from the banner or the settings. */
function Adding({ onClose }: { onClose(): void }) {
  const { store } = useSession();
  const where = usePlace();
  return (
    <Modal title={addTitle(where)} onClose={onClose}>
      <div className="add-home flat">
        <Steps where={where} store={store} />
      </div>
    </Modal>
  );
}

const DISMISSED = "nexttodo.addDismissed";

/** Over the app on the app page (docs/local/web.md#防止数据丢失): while the data may be lost, and when
 * a backup is due. Also notes the changes made here, which make a backup due. */
export function WebBanners() {
  const { store } = useSession();
  const { snack } = useFeedback();
  const where = usePlace();
  const due = useDue();
  const [explaining, setExplaining] = useState(false);
  const [adding, setAdding] = useState(false);
  const [dismissed, setDismissed] = useState(() => introduced || localStorage.getItem(DISMISSED) !== null);
  useEffect(() => backups.watch(store, () => backups.changed(Date.now())), [store]);
  // The data kept, the page is still better added to the home screen (docs/local/web.md#添加到主屏幕).
  const suggest = where.reliable && where.addable && where.way !== "inApp" && where.way !== "installed" && !dismissed;
  const dismiss = () => {
    localStorage.setItem(DISMISSED, "1");
    setDismissed(true);
  };
  const add = () => (where.way === "install" ? void place.install().catch((e) => snack(forUser(tr("添加到主屏幕"), e))) : setAdding(true));
  return (
    <>
      {(!where.reliable || suggest || due !== null) && (
        <Banners>
          {!where.reliable && (
            <button className="banner warn" onClick={() => setExplaining(true)}>
              <Icon of={TriangleAlert} size={18} />
              <span>{tr("数据可能丢失，仅供体验")}</span>
              <Icon of={ChevronRight} size={18} />
            </button>
          )}
          {suggest && (
            <div className="banner remind">
              <span>{tr("添加到主屏幕，打开更方便")}</span>
              <button className="text-btn" onClick={dismiss}>
                {tr("不再提示")}
              </button>
              <button className="text-btn" onClick={add}>
                {tr("添加")}
              </button>
            </div>
          )}
          {due !== null && <Remind store={store} days={due} />}
        </Banners>
      )}
      {explaining && <Explain onClose={() => setExplaining(false)} />}
      {adding && <Adding onClose={() => setAdding(false)} />}
    </>
  );
}

/** The banners at the top of the app, which takes the rest of the window: on a phone they take the
 * place of the system's bars, which the app keeps clear of. */
function Banners({ children }: { children: ReactNode }) {
  const el = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const banners = el.current!;
    const app = banners.parentElement!;
    const sized = new ResizeObserver(() => app.style.setProperty("--banner-h", `${banners.offsetHeight}px`));
    sized.observe(banners);
    app.classList.add("with-banner");
    return () => {
      sized.disconnect();
      app.classList.remove("with-banner");
      app.style.removeProperty("--banner-h");
    };
  }, []);
  return (
    <div ref={el} className="banners">
      {children}
    </div>
  );
}

/** The reminder that a backup is due, `days` after the last, with one ready to be handed over at a tap:
 * gone once one is, or it is put off. */
function Remind({ store, days }: { store: Store; days: number }) {
  const { made, backup } = useBackup(store);
  return (
    <div className="banner remind">
      <span>{tr("已 {{count}} 天未备份", { count: days })}</span>
      <button className="text-btn" onClick={() => backups.later(Date.now())}>
        {tr("稍后")}
      </button>
      <button className="text-btn" disabled={made === null} onClick={backup}>
        {made === null ? tr("正在准备") : tr("备份")}
      </button>
    </div>
  );
}

const EVERY: [`${backups.Every}`, string][] = [
  ["1", tr("每天")],
  ["3", tr("每 3 天")],
  ["7", tr("每 7 天")],
  ["30", tr("每 30 天")],
  ["0", tr("关闭", { context: "off" })],
];

/** In place of the account on the app page: the data is in this browser, where it may be lost, its
 * backups, and how often to be reminded of one. */
export function WebLocalMode() {
  const session = useSession();
  const where = usePlace();
  const { made, backup } = useBackup(session.store);
  const confirmRestore = useConfirmRestore();
  const { snack } = useFeedback();
  const last = useLastBackup();
  const every = useEvery();
  const [explaining, setExplaining] = useState(false);
  const [adding, setAdding] = useState(false);
  const restore = () => local.restore(confirmRestore, session).catch((e) => snack(forUser(tr("恢复"), e)));
  const lastly = last === undefined ? tr("尚未备份") : tr("上次 {{date}}", { date: dateOf(new Date(last), new Date()) });
  return (
    <>
      <p className="empty">
        {tr("数据只保存在这个浏览器里，清除浏览器数据会一并删除。请定期备份，换设备时用备份恢复。")}
        {BETWEEN}
        <Help to="local">{tr("说明")}</Help>
      </p>
      <div className="group">
        <Action label={tr("存放")} value={where.reliable ? tr("可靠") : tr("可能丢失")} onClick={() => setExplaining(true)} />
        {(where.addable || where.way === "install") && <Action label={addTitle(where)} value={where.way === "installed" ? tr("已添加") : undefined} onClick={() => setAdding(true)} />}
        <Action label={tr("备份")} value={made === null ? tr("正在准备") : lastly} onClick={() => made !== null && backup()} />
        <Action label={tr("恢复")} onClick={() => void restore()} />
        <Select
          look="row"
          label={tr("备份提醒")}
          items={EVERY}
          value={`${every}`}
          onChange={backups.setEvery}
        />
      </div>
      {explaining && <Explain onClose={() => setExplaining(false)} />}
      {adding && <Adding onClose={() => setAdding(false)} />}
    </>
  );
}

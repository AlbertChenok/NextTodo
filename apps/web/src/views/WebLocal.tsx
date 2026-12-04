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

/** Why the data here may be lost, and how to keep it: the steps, or the browser's install prompt, as
 * `install` while it has not been accepted. */
function useKeep(where: place.Place): { why: string; how: string | null; install: (() => void) | null } {
  const { snack } = useFeedback();
  const why = where.way === "inApp" ? tr("在 App 内打开的网页，数据会随清理缓存删除。") : where.way === "ios" ? tr("Safari 中的网站 7 天未打开，数据会被删除。") : tr("浏览器空间不足时，可能删除这些数据。");
  const how = {
    inApp: tr("点右上角的 ··· ，选择“在浏览器打开”。"),
    ios: tr("点“共享”（找不到时先点地址栏旁的菜单），再点“添加到主屏幕”，此后从主屏幕打开。"),
    menu: tr("在浏览器菜单中选择“添加到主屏幕”或“安装应用”，此后从那里打开。"),
    installed: tr("已添加，此后从主屏幕打开。"),
    install: null,
  }[where.way];
  const install = () => void place.install().catch((e) => snack(forUser(tr("添加到主屏幕"), e)));
  return { why, how, install: how ? null : install };
}

const installLabel = () => (matchMedia("(pointer: coarse)").matches ? tr("添加到主屏幕") : tr("安装"));

/** The page before the data here is first used: where it is kept and how to keep it, then to start,
 * or to restore a backup. */
export function WebIntro({ onStart }: { onStart(): void }) {
  const where = usePlace();
  const keep = useKeep(where);
  const confirmRestore = useConfirmRestore();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  // Till the server has started, and the app takes this page's place.
  const start = () => {
    setBusy(true);
    begin();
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
  return (
    <div className="login">
      <div className="login-card">
        <Brand />
        <p className="login-setup">{tr("数据只保存在这个浏览器里，清除浏览器数据会一并删除。")}</p>
        {where.iosHome && <p className="login-setup">{tr("在 Safari 中用过的，数据不在这里：先在 Safari 中备份，再在这里恢复。")}</p>}
        {!where.reliable && (
          <>
            <p className="login-setup warn-text">{keep.why}</p>
            {keep.how && <p className="login-setup">{keep.how}</p>}
            {keep.install && (
              <button className="filled-btn" disabled={busy} onClick={keep.install}>
                {installLabel()}
              </button>
            )}
          </>
        )}
        {failed && <p className="form-error">{failed}</p>}
        <button className={keep.install && !where.reliable ? "tonal-btn" : "filled-btn"} disabled={busy} onClick={start}>
          {where.reliable ? tr("开始使用") : tr("直接使用（仅供体验，数据可能丢失）")}
        </button>
        <div className="login-local">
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
  const where = usePlace();
  const keep = useKeep(where);
  return (
    <Modal
      title={where.reliable ? tr("数据存放可靠") : tr("数据可能丢失")}
      onClose={onClose}
      footer={
        keep.install &&
        !where.reliable && (
          <button className="filled-btn" onClick={keep.install}>
            {installLabel()}
          </button>
        )
      }
    >
      <p className="empty">
        {where.reliable ? tr("浏览器不会自动删除这里的数据，但清除浏览器数据时仍会一并删除，请定期备份。") : `${keep.why}${keep.how ?? ""}`}
      </p>
    </Modal>
  );
}

/** Over the app on the app page (docs/local/web.md#防止数据丢失): while the data may be lost, and when
 * a backup is due. Also notes the changes made here, which make a backup due. */
export function WebBanners() {
  const { store } = useSession();
  const where = usePlace();
  const due = useDue();
  const [explaining, setExplaining] = useState(false);
  useEffect(() => backups.watch(store, () => backups.changed(Date.now())), [store]);
  return (
    <>
      {(!where.reliable || due !== null) && (
        <Banners>
          {!where.reliable && (
            <button className="banner warn" onClick={() => setExplaining(true)}>
              <Icon of={TriangleAlert} size={18} />
              <span>{tr("数据可能丢失，仅供体验")}</span>
              <Icon of={ChevronRight} size={18} />
            </button>
          )}
          {due !== null && <Remind store={store} days={due} />}
        </Banners>
      )}
      {explaining && <Explain onClose={() => setExplaining(false)} />}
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
  const { snack } = useFeedback();
  const made = useMadeAhead();
  useEffect(() => backups.prepare(store), [store]);
  const backup = () => local.backup(store).catch((e) => snack(forUser(tr("备份"), e)));
  return (
    <div className="banner remind">
      <span>{tr("已 {{count}} 天未备份", { count: days })}</span>
      <button className="text-btn" onClick={() => backups.later(Date.now())}>
        {tr("稍后")}
      </button>
      <button className="text-btn" disabled={made === null} onClick={() => void backup()}>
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
  const made = useMadeAhead();
  const confirmRestore = useConfirmRestore();
  const { snack } = useFeedback();
  const last = useLastBackup();
  const every = useEvery();
  const [explaining, setExplaining] = useState(false);
  useEffect(() => backups.prepare(session.store), [session.store]);
  const backup = () => local.backup(session.store).catch((e) => snack(forUser(tr("备份"), e)));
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
        <Action label={tr("备份")} value={made === null ? tr("正在准备") : lastly} onClick={() => made !== null && void backup()} />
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
    </>
  );
}

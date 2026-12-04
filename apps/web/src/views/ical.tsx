// Links to subscribe to the calendar with in other calendar apps (docs/design/ical.md).

import { CalendarSync, Plus } from "lucide-react";
import { useId, useState } from "react";
import { ApiError, api, app, desktopOs, serverUrl } from "../api/http";
import type { CreatedToken } from "../api/types/CreatedToken";
import { ago } from "../domain/dates";
import { checkLinkName } from "../domain/text";
import { Copyable } from "../ui/controls";
import { Modal, useFailure } from "../ui/feedback";
import { Icon } from "../ui/icons";
import { TokenRow, useTokens } from "./tokens";
import { tr } from "../i18n";

/** Where Apple's Calendar takes a `webcal:` link: iPads' Safari says it is a Mac. */
const apple = app === "ios" || (app === "desktop" ? desktopOs === "macOS" : /iPhone|iPad|Mac OS/.test(navigator.userAgent));

/** The links, which go to `base`: the server, or the address other devices reach a desktop in local mode at. */
export function CalendarLinks({ base = serverUrl() || location.origin }: { base?: string }) {
  const [error, failed] = useFailure();
  const { tokens, load, revoke } = useTokens("calendar", failed);
  const [dialog, setDialog] = useState<"new" | { name: string; url: string } | null>(null);
  const now = new Date();
  const created = (c: CreatedToken) => {
    void load();
    setDialog({ name: c.token.name, url: `${base}/api/v1/calendar/${c.secret}.ics` });
  };
  return (
    <>
      {error && <p className="form-error">{error}</p>}
      <h2 className="group-title">
        <span>{tr("日历订阅")}</span>
        <span>{tr("在其他日历 App 里查看截止日期")}</span>
      </h2>
      <div className="group">
        {tokens?.map((t) => (
          <TokenRow key={t.id} icon={CalendarSync} title={t.name} sub={t.last_used_at ? tr("{{v1}}读取", { v1: ago(t.last_used_at, now) }) : tr("未读取")} action={[tr("停用"), () => revoke(t)]} />
        ))}
        <button className="row add-row" onClick={() => setDialog("new")}>
          <div className="row-inner">
            <Icon of={Plus} />
            {tr("生成订阅链接")}
          </div>
        </button>
      </div>
      {dialog === "new" && <NewLink onCreated={created} onClose={() => setDialog(null)} />}
      {dialog && dialog !== "new" && <LinkCreated {...dialog} onDone={() => setDialog(null)} />}
    </>
  );
}

function NewLink({ onCreated, onClose }: { onCreated(c: CreatedToken): void; onClose(): void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const c = checkLinkName(name);
    if (!c.ok) return setError(c.error);
    try {
      onCreated(await api<CreatedToken>("POST", "/tokens/calendar", { name: c.value }));
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      setError(e.message);
    }
  };
  const form = useId();
  return (
    <Modal
      title={tr("生成订阅链接")}
      onClose={onClose}
      footer={
        <>
          {error && <p className="form-error">{error}</p>}
          <button type="button" className="text-btn" onClick={onClose}>
            {tr("取消")}
          </button>
          <button className="filled-btn" form={form}>
            {tr("生成")}
          </button>
        </>
      }
    >
      <form id={form} onSubmit={submit}>
        <label className="field">
          <span>
            {tr("名称")} <span className="hint">{tr("用于区分，如 iPhone、Google 日历")}</span>
          </span>
          <input autoFocus value={name} onChange={(e) => (setName(e.target.value), setError(""))} />
        </label>
      </form>
      <p className="group-note">{tr("Google 日历和 Outlook 经其服务器读取链接，事项标题会经过其服务器，更新可能延迟数小时。")}</p>
    </Modal>
  );
}

/** The link, shown this once. A `webcal:` one opens Apple's Calendar to subscribe; in the desktop app
 * only as a new window, which goes to the system. */
function LinkCreated({ name, url, onDone }: { name: string; url: string; onDone(): void }) {
  return (
    <Modal
      title={tr("订阅链接已生成")}
      onClose={onDone}
      onBack={onDone}
      footer={
        <>
          {apple && (
            <a className="text-btn" href={url.replace(/^https?:/, "webcal:")} target={app === "desktop" ? "_blank" : undefined} rel="noreferrer">
              {tr("在日历 App 里订阅")}
            </a>
          )}
          <button className="filled-btn" onClick={onDone}>
            {tr("完成")}
          </button>
        </>
      }
    >
      <p className="empty">{tr("“{{name}}”的链接只显示这一次。拿到链接的人都能看到这些事项，请勿分享。", { name })}</p>
      <Copyable label={tr("链接")} text={url} />
      <p className="group-note">{tr("Google 日历：网页版“其他日历”中选“通过网址添加”。Outlook：“添加日历”中选“从 Internet 订阅”。")}</p>
    </Modal>
  );
}

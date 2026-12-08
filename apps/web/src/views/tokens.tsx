// Tokens of a kind and a row for each: the devices signed in to the account, and agents' API tokens.

import { KeyRound } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../api/http";
import type { TokenInfo } from "../api/types/TokenInfo";
import { ago } from "../domain/dates";
import { useFeedback } from "../ui/feedback";
import { Icon } from "../ui/icons";
import { tr } from "../i18n";

/** The tokens of a kind, loaded once the page opens, and taking one away. */
export function useTokens(kind: TokenInfo["kind"], failed: (e: unknown) => void) {
  const { confirm } = useFeedback();
  const [tokens, setTokens] = useState<TokenInfo[] | null>(null);
  const load = () => api<TokenInfo[]>("GET", "/tokens").then((all) => setTokens(all.filter((t) => t.kind === kind)), failed);
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads once when opened
  }, []);
  const revoke = async (t: TokenInfo) => {
    const [title, body, ok] = {
      session: [tr("退出该设备"), tr("“{{name}}”将需要重新登录。", { name: t.name }), tr("退出")],
      api: [tr("删除令牌“{{name}}”", { name: t.name }), tr("使用此令牌的 agent 和命令行将立即失去访问权限。"), tr("删除")],
      calendar: [tr("停用订阅链接“{{name}}”", { name: t.name }), tr("用此链接订阅的日历将不再更新。"), tr("停用")],
    }[t.kind];
    if (!(await confirm({ title: tr("{{title}}？", { title }), body, ok, danger: true }))) return;
    await api("DELETE", `/tokens/${t.id}`).then(load, failed);
  };
  return { tokens, load, revoke };
}

export const used = (t: TokenInfo, now: Date) => (t.last_used_at ? tr("{{v1}}使用", { v1: ago(t.last_used_at, now) }) : tr("未使用"));

/** `onOpen`, for the rest of the row to open what it is: a device signed in, to name it. */
export function TokenRow({ icon, title, sub, action, onOpen }: { icon: typeof KeyRound; title: string; sub: string; action?: [string, () => void]; onOpen?(): void }) {
  const parts = (
    <>
      <span className="token-ic">
        <Icon of={icon} size={18} />
      </span>
      <span className="folder-main">
        <span className="full">{title}</span>
        <span className="folder-sub">{sub}</span>
      </span>
    </>
  );
  if (onOpen && !action) {
    return (
      <button className="row" onClick={onOpen}>
        <div className="row-inner">{parts}</div>
      </button>
    );
  }
  return (
    <div className={onOpen ? "row prop-split" : "row"}>
      <div className="row-inner">
        {onOpen ? (
          <button className="prop-main" onClick={onOpen}>
            {parts}
          </button>
        ) : (
          parts
        )}
        {action && (
          <button className={onOpen ? "text-btn danger-text row-end" : "text-btn danger-text"} onClick={action[1]}>
            {action[0]}
          </button>
        )}
      </div>
    </div>
  );
}

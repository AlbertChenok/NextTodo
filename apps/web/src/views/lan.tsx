// Letting other devices connect to the desktop in local mode (docs/local/lan.md): the switch, the port
// and addresses, pairing a device, and those connected.

import { Monitor, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../api/http";
import type { TokenInfo } from "../api/types/TokenInfo";
import { Action, Copyable, Switch } from "../ui/controls";
import type { Checked } from "../domain/text";
import { Modal, forUser, useFailure, useFeedback } from "../ui/feedback";
import { Icon } from "../ui/icons";
import { CalendarLinks } from "./ical";
import { TokenRow, useTokens, used } from "./tokens";
import { tr } from "../i18n";
import { invoke } from "../native";

type LanState = { on: boolean; port: number; addresses: string[]; problem: string | null };
type Pairing = { code: string; until: number; qr: string[]; addresses: string[] };

/** The port's state, loaded as the page opens and again as the window comes back or the network does,
 * which may bring other addresses; and changing it. Only the answer to the last asked is shown, and none
 * is asked while a change is saved: commands answer in any order, and an older state would go back in
 * with the next change. */
export function useLan(failed: (e: unknown) => void) {
  const [state, setState] = useState<LanState | null>(null);
  const asked = useRef(0);
  const saving = useRef(false);
  const ask = (command: Promise<LanState>) => {
    const n = ++asked.current;
    // None for an answer an answer to a later ask has taken the place of.
    return command.then((s) => {
      if (n !== asked.current) return null;
      setState(s);
      return s;
    });
  };
  useEffect(() => {
    const load = () => {
      if (!saving.current) ask(invoke<LanState>("lan")).catch(failed);
    };
    load();
    addEventListener("focus", load);
    addEventListener("online", load);
    return () => {
      removeEventListener("focus", load);
      removeEventListener("online", load);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- for as long as the page is open
  }, []);
  /** Turns it on or off, or moves it to a port typed in. */
  const set = async (change: { on: boolean } | { port: number }) => {
    saving.current = true;
    try {
      return await ask(invoke<LanState>("on" in change ? "switch_lan" : "set_lan_port", change));
    } finally {
      saving.current = false;
    }
  };
  return { state, set };
}

export function LanGroup() {
  const [error, failed] = useFailure();
  const { snack, prompt } = useFeedback();
  const { state, set } = useLan(failed);
  const { tokens, load, revoke } = useTokens("session", failed);
  const [pairing, setPairing] = useState(false);
  const now = new Date();
  if (!state) return error && <p className="form-error">{error}</p>;
  const unsaved = (e: unknown) => snack(forUser(tr("保存"), e));
  const turn = (on: boolean) =>
    void set({ on }).then(
      (s) => s?.on && s.port !== state.port && !s.problem && snack(tr("端口 {{port}} 已被占用，已改用 {{to}}", { port: state.port, to: s.port })),
      unsaved,
    );
  const changePort = async () => {
    const port = await prompt({ title: tr("修改端口"), label: tr("端口"), value: String(state.port), hint: tr("其他设备填写的地址随之改变"), ok: tr("保存"), check: checkPort });
    if (port) set({ port: Number(port) }).catch(unsaved);
  };
  const others = tokens?.filter((t) => !t.current) ?? [];
  return (
    <>
      <div className="group">
        <Switch label={tr("让其他设备连接")} sub={tr("同一网络中的手机、电脑和浏览器可连接这台电脑，实时同步")} on={state.on} onChange={turn} />
        {state.on && <Action label={tr("端口")} value={String(state.port)} onClick={() => void changePort()} />}
        {state.addresses.length > 0 && (
          <button className="row add-row" onClick={() => setPairing(true)}>
            <div className="row-inner">
              <Icon of={Plus} />
              {tr("添加设备")}
            </div>
          </button>
        )}
      </div>
      {state.on && (
        <p className="group-note">
          {state.problem ?? (state.addresses.length ? tr("其他设备在登录页选择“连接服务器”，填写 {{v1}}，再输入配对码。仅在信任的网络中开启。", { v1: state.addresses.join(tr(" 或 ")) }) : tr("未连接网络。"))}
        </p>
      )}
      {others.length > 0 && (
        <>
          <h2 className="group-title">{tr("已连接的设备")}</h2>
          <div className="group">
            {others.map((t) => (
              <TokenRow key={t.id} icon={Monitor} title={t.name} sub={used(t, now)} action={[tr("退出"), () => revoke(t)]} />
            ))}
          </div>
        </>
      )}
      {/* Anew on another network: the code and the addresses it was made with go together. */}
      {pairing && <PairDialog key={state.addresses.join()} onPaired={load} onClose={() => setPairing(false)} />}
    </>
  );
}

/** The links to subscribe to the calendar with, while other devices can connect (docs/design/ical.md). */
export function LanCalendarLinks() {
  const [, failed] = useFailure();
  const { state } = useLan(failed);
  return state?.addresses[0] ? <CalendarLinks base={state.addresses[0]} /> : null;
}

function checkPort(s: string): Checked {
  const port = Number(s.trim());
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? { ok: true, value: String(port) } : { ok: false, error: tr("端口须在 1–65535 之间") };
}

/** The codes made, one after another: each voids the one before, and a dialog made anew on another
 * network is to show the last. */
let making: Promise<unknown> = Promise.resolve();

/** A code, the addresses to type in with it and the QR code of both; once a device has paired with it,
 * which a session not there as the code was made shows, done. Gone, it makes none and closes nothing. */
function PairDialog({ onPaired, onClose }: { onPaired(): Promise<void>; onClose(): void }) {
  const { snack } = useFeedback();
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    // Asked of this computer's own server.
    const tokens = () => api<TokenInfo[]>("GET", "/tokens");
    let known: string[] | null = null;
    let shown = true;
    tokens()
      .then((all) => {
        known = all.map((t) => t.id);
        const made = making.then(() => (shown ? invoke<Pairing>("pairing_code") : null));
        // The next waits for this one, which this dialog sees to however it ends.
        making = Promise.allSettled([made]);
        return made;
      })
      .then((p) => p && setPairing(p), (e: unknown) => setError(forUser(tr("生成配对码"), e)));
    const timer = setInterval(() => {
      const before = known;
      if (!before) return;
      void tokens().then((all) => {
        const paired = all.find((t) => t.kind === "session" && !before.includes(t.id));
        if (!paired || !shown) return;
        snack(tr("已连接“{{name}}”", { name: paired.name }));
        void onPaired();
        onClose();
      });
    }, 2000);
    return () => {
      shown = false;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as the dialog opens
  }, []);
  return (
    <Modal
      title={tr("添加设备")}
      onClose={onClose}
      footer={
        <button className="filled-btn" onClick={onClose}>
          {tr("完成")}
        </button>
      }
    >
      {error && <p className="form-error">{error}</p>}
      {pairing && (
        <>
          <p className="empty">{tr("在其他设备的登录页选择“连接服务器”，扫描二维码，或填写地址和配对码。10 分钟内有效，只能使用一次。")}</p>
          <QrCode rows={pairing.qr} />
          <Copyable label={tr("地址")} hint={pairing.addresses.length > 1 ? tr("也可用 {{v1}}", { v1: pairing.addresses.slice(1).join(tr("、")) }) : undefined} text={pairing.addresses[0]} />
          <Copyable label={tr("配对码")} text={`${pairing.code.slice(0, 4)} ${pairing.code.slice(4)}`} />
        </>
      )}
    </Modal>
  );
}

/** A QR code from its rows of modules, `1` dark, with the quiet zone around it; dark on white whatever
 * the theme, as scanners read it best. */
function QrCode({ rows }: { rows: string[] }) {
  const size = rows.length + 8;
  const d = rows.flatMap((row, y) => [...row].flatMap((m, x) => (m === "1" ? [`M${x + 4} ${y + 4}h1v1h-1z`] : []))).join("");
  return (
    <svg className="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={tr("配对二维码")} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}

// The settings of AI organizing: the user's model configs, the one in use, and whether they stay on this
// device or are synced, through the server or a drive, for every device. See docs/ai.md#模型配置.

import { Check, ChevronRight, Plus } from "lucide-react";
import { Popover, Switch as Toggle } from "radix-ui";
import { useEffect, useId, useRef, useState } from "react";
import { v7 as uuidv7 } from "uuid";
import { ApiError, api } from "../api/http";
import type { AiConfigId } from "../api/types/AiConfigId";
import type { AiConfigInput } from "../api/types/AiConfigInput";
import type { AiConfigView } from "../api/types/AiConfigView";
import type { AiFormat } from "../api/types/AiFormat";
import type { AiModels } from "../api/types/AiModels";
import type { AiModelsInput } from "../api/types/AiModelsInput";
import type { AiProviders } from "../api/types/AiProviders";
import type { AiSettings } from "../api/types/AiSettings";
import type { AiSettingsInput } from "../api/types/AiSettingsInput";
import type { AiTestResult } from "../api/types/AiTestResult";
import type { AiThinking } from "../api/types/AiThinking";
import { type LocalConfig, type LocalSettings, keepAiSettings, keepServerAiModel, localAiSettings, serverAiModel, serverInUse } from "../ai";
import { checkConfigName } from "../domain/text";
import { inLocalMode } from "../local";
import { useSession } from "../session";
import { useBack } from "../ui/back";
import { Seg, Select } from "../ui/controls";
import { Modal, Tip, useFeedback } from "../ui/feedback";
import { Help } from "../ui/help";
import { Icon } from "../ui/icons";
import { AiNotes } from "./AiNotes";
import { AiUsageGroup } from "./AiUsage";

/** Kept on this device, or synced through the server or a drive. */
type Place = "local" | "synced";

/** What the editor is doing, the buttons waiting meanwhile. */
type Busy = "models" | "test" | "save" | "delete";

/** A config as the page lists and edits it, wherever it is kept: its key when kept here, empty for the
 * one kept elsewhere, of which only the end is known. */
type Entry = AiConfigView & { api_key: string };

const fromLocal = (c: LocalConfig): Entry => ({ id: c.id, name: c.name, ...c.config, key_end: null });
const fromServer = (c: AiConfigView): Entry => ({ ...c, api_key: "" });
const toLocal = (e: Entry): LocalConfig => ({
  id: e.id,
  name: e.name,
  config: { provider: e.provider, base_url: e.base_url, model: e.model, thinking: e.thinking, vision: e.vision, format: e.format, api_key: e.api_key },
});
// Without a key, the one kept for it.
const toInput = (e: Entry): AiConfigInput => ({ ...toLocal(e).config, id: e.id, ...(e.name !== null && { name: e.name }), api_key: e.api_key || undefined });

/** Without a key, a config can't be used: moved here from the server, or one the server can no longer open. */
const keyless = (e: Entry, place: Place) => (place === "local" ? !e.api_key : e.key_end === null);

/** What the settings row shows: the model in use and where the configs are, or that there are none. */
export function useAiSummary(): string {
  const { user } = useSession();
  const [server, setServer] = useState(() => serverAiModel(user.id));
  const local = localAiSettings(user.id);
  const here = local !== null;
  useEffect(() => {
    if (here) return;
    // Heard after the page has gone, signed out say, it is not kept.
    let live = true;
    // Offline, the model last heard stays.
    api<AiSettings | null>("GET", "/ai/settings").then(
      (s) => {
        if (!live) return;
        const model = serverInUse(s)?.model ?? null;
        keepServerAiModel(user.id, model);
        setServer(model);
      },
      (e) => {
        if (!(e instanceof ApiError)) throw e;
      },
    );
    return () => {
      live = false;
    };
  }, [here, user.id]);
  if (local) {
    const c = local.configs.find((c) => c.id === local.active)?.config;
    return c?.api_key ? `${c.model} · 仅本机` : "未填写 API 密钥";
  }
  if (server) return `${server} · 已同步`;
  return server === null ? "未配置" : "";
}

/** The model configs AI organizing can use: a row each, which a tap puts in use, and its › edits. */
export function AiPage() {
  const { user } = useSession();
  const { snack, confirm } = useFeedback();
  const [providers, setProviders] = useState<AiProviders | null>(null);
  const [kept, setKept] = useState<AiSettings | null>(null);
  const [local, setLocal] = useState(() => localAiSettings(user.id));
  /** Where the first config is to go. */
  const [chosen, setChosen] = useState<Place>("local");
  const [editing, setEditing] = useState<Entry | "new" | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const failed = (e: unknown) => {
    if (!(e instanceof ApiError)) throw e;
    setError(e.message);
  };
  useEffect(() => {
    void (async () => {
      try {
        const [p, s] = await Promise.all([api<AiProviders>("GET", "/ai/providers"), api<AiSettings | null>("GET", "/ai/settings")]);
        setProviders(p);
        setKept(s);
      } catch (e) {
        failed(e);
      }
    })();
  }, []);

  if (!providers) return error ? <p className="form-error">{error}</p> : <p className="empty">正在读取…</p>;
  const place: Place = local ? "local" : kept ? "synced" : chosen;
  // The configs wherever they are, and the one in use.
  const now = local ? { entries: local.configs.map(fromLocal), active: local.active } : kept && { entries: kept.configs.map(fromServer), active: kept.active };
  const entries = now?.entries ?? [];
  const toDrive = providers.sync === "drive";
  const nameOf = (e: Pick<Entry, "name" | "provider">) => e.name ?? providers.providers.find((p) => p.id === e.provider)?.name ?? e.provider;

  /** Keeps `list`, `use` in use, where the configs are; none at all clears them. */
  const keep = async (list: Entry[], use: AiConfigId) => {
    if (place === "local") {
      const s: LocalSettings | null = list.length ? { configs: list.map(toLocal), active: use } : null;
      keepAiSettings(user.id, s);
      setLocal(s);
    } else if (!list.length) {
      await api("DELETE", "/ai/settings");
      setKept(null);
      keepServerAiModel(user.id, null);
    } else {
      const saved = await api<AiSettings>("PUT", "/ai/settings", { configs: list.map(toInput), active: use } satisfies AiSettingsInput);
      setKept(saved);
      keepServerAiModel(user.id, serverInUse(saved)?.model ?? null);
    }
  };
  // One at a time, even with the editor closed meanwhile: each keeps the whole list, as it was when it began.
  const locked = async <T,>(f: () => Promise<T>) => {
    setBusy(true);
    try {
      return await f();
    } finally {
      setBusy(false);
    }
  };
  const run = (f: () => Promise<void>) => {
    setError("");
    locked(f).catch(failed);
  };
  // For the editor, which tells of a failure itself: told on the page too, still there once it is closed.
  const written = (f: () => Promise<void>) => {
    setError("");
    return locked(f).catch((e: unknown) => {
      failed(e);
      throw e;
    });
  };
  const where = toDrive ? "网盘" : "服务器";
  const move = (to: Place) =>
    run(async () => {
      if (to === place) return;
      if (to === "synced" && !providers.sync) return setError("服务器没有设置 NEXTTODO_SECRET_KEY，配置只能保存在本机");
      if (to === "synced" && toDrive && !(await confirm({ title: "同步到网盘？", body: "密钥会不加密地写进网盘，能读这个网盘文件夹的人都看得到。", ok: "同步" }))) return;
      if (!now) return setChosen(to);
      if (to === "synced") {
        if (entries.some((e) => !e.api_key)) return setError("先填写每套配置的 API 密钥");
        const saved = await api<AiSettings>("PUT", "/ai/settings", { configs: entries.map(toInput), active: now.active } satisfies AiSettingsInput);
        setKept(saved);
        keepServerAiModel(user.id, serverInUse(saved)?.model ?? null);
        keepAiSettings(user.id, null);
        setLocal(null);
        return snack(`已同步到${where}`);
      }
      const body = `${where}上保存的 API 密钥无法取回，换成仅本机后要在这台设备上重新填写每套配置的密钥。`;
      if (!(await confirm({ title: "换成仅本机？", body, ok: "换成仅本机" }))) return;
      await api("DELETE", "/ai/settings");
      const moved: LocalSettings = { configs: entries.map(toLocal), active: now.active };
      keepAiSettings(user.id, moved);
      setLocal(moved);
      setKept(null);
      keepServerAiModel(user.id, null);
    });

  return (
    <>
      <p className="empty">
        在添加框点 ✦ 切换到 AI 添加，由模型把一段话整理成事项。原文、文件夹名、其中未完成的事项和 AI 说明会发送给该服务商。<Help to="ai#key">如何获取 API 密钥</Help>
      </p>
      <h2 className="group-title">模型配置</h2>
      <div className="group">
        {entries.map((e) => (
          <div key={e.id} className="row">
            <div className="row-inner">
              <button
                className="config-pick"
                aria-pressed={e.id === now?.active}
                disabled={busy}
                onClick={() => e.id !== now?.active && run(() => keep(entries, e.id))}
              >
                <span className="folder-main">
                  <span>{nameOf(e)}</span>
                  <span className="folder-sub">
                    {e.model}
                    {keyless(e, place) && " · 需要填写 API 密钥"}
                  </span>
                </span>
                {e.id === now?.active && <Icon of={Check} size={20} />}
              </button>
              <Tip label="编辑">
                <button className="icon-btn chev" disabled={busy} onClick={() => setEditing(e)}>
                  <Icon of={ChevronRight} size={18} />
                </button>
              </Tip>
            </div>
          </div>
        ))}
        <button className="row add-row" disabled={busy} onClick={() => setEditing("new")}>
          <div className="row-inner">
            <Icon of={Plus} />
            添加配置
          </div>
        </button>
      </div>
      {/* In local mode the server is this device, without the key to seal settings with: they go
          through a drive as they are, when syncing through one (docs/local.md#界面). */}
      {(!inLocalMode() || toDrive) && (
        <div className="field part">
          <span>
            保存位置{" "}
            <span className="hint">
              {place === "local" ? (toDrive ? "只在这台设备上整理" : "这台设备联网时才会整理") : toDrive ? "密钥不加密，开着的任一台设备都会整理" : "提交后设备可离线，由服务器整理"}
            </span>
          </span>
          <Seg<Place>
            label="保存位置"
            items={[
              ["local", "仅本机"],
              ["synced", toDrive ? "同步到网盘" : "同步到服务器"],
            ]}
            value={place}
            onChange={move}
            disabled={busy ? ["local", "synced"] : undefined}
          />
        </div>
      )}
      {error && <p className="form-error">{error}</p>}
      {editing && (
        <ConfigEditor
          entry={editing === "new" ? undefined : editing}
          providers={providers}
          place={place}
          nameOf={nameOf}
          others={entries.filter((e) => editing === "new" || e.id !== editing.id)}
          onSave={(e) =>
            written(async () => {
              const list = entries.some((x) => x.id === e.id) ? entries.map((x) => (x.id === e.id ? e : x)) : [...entries, e];
              await keep(list, now?.active ?? e.id);
              snack(place === "local" ? "已保存在本机" : `已同步到${where}`);
            })
          }
          onDelete={async (e) => {
            const list = entries.filter((x) => x.id !== e.id);
            const last = list.length === 0 ? "删除后没有可用的配置，等待中的请求要配置后才会整理。" : "";
            if (!(await confirm({ title: `删除“${nameOf(e)}”？`, body: last, ok: "删除", danger: true }))) return false;
            // In use, the first of those left takes its place.
            await written(() => keep(list, !now || now.active === e.id ? (list[0]?.id ?? e.id) : now.active));
            return true;
          }}
          onClose={() => setEditing(null)}
        />
      )}
      <AiUsageGroup here={toDrive} idle={!editing} />
      <AiNotes />
    </>
  );
}

/** What a config is called when its name is left empty: its provider's, unless another goes by that,
 * when it is numbered on, "DeepSeek 2". None for the provider's own. */
function nameFor(provider: string, others: string[]): string | null {
  if (!others.includes(provider)) return null;
  for (let n = 2; ; n++) if (!others.includes(`${provider} ${n}`)) return `${provider} ${n}`;
}

/** One config, new or kept, edited: tried out, saved or deleted, then back to the list. */
function ConfigEditor({
  entry,
  providers,
  place,
  nameOf,
  others,
  onSave,
  onDelete,
  onClose,
}: {
  entry?: Entry;
  providers: AiProviders;
  place: Place;
  nameOf(e: Pick<Entry, "name" | "provider">): string;
  others: Entry[];
  onSave(e: Entry): Promise<void>;
  /** Whether it was, once asked. */
  onDelete(e: Entry): Promise<boolean>;
  onClose(): void;
}) {
  const [form, setForm] = useState<Entry>(() => {
    if (entry) return entry;
    const first = providers.providers[0];
    return {
      id: uuidv7(),
      name: null,
      provider: first.id,
      base_url: first.base_url,
      model: first.model,
      thinking: "off",
      vision: false,
      format: first.format ?? "chat",
      api_key: "",
      key_end: null,
    };
  });
  const [models, setModels] = useState<string[]>([]);
  const [result, setResult] = useState<AiTestResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<Busy | null>(null);
  /** Counts the edits, so that a test's result is not taken for settings changed since. */
  const edits = useRef(0);
  const provider = providers.providers.find((p) => p.id === form.provider) ?? providers.providers[0];
  const set = (change: Partial<Entry>) => {
    edits.current++;
    setForm({ ...form, ...change });
    setResult(null);
    setError("");
  };
  const pick = (id: string) => {
    const p = providers.providers.find((p) => p.id === id)!;
    set({ provider: id, base_url: p.base_url, model: p.model, format: p.format ?? "chat" });
    setModels([]);
  };
  const typed = { ...form, api_key: form.api_key.trim() };
  const run = async (what: Busy, f: () => Promise<void>) => {
    setBusy(what);
    try {
      await f();
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };
  // Longer than the server waits for the model, twice a minute, so that its answer comes back. Whether
  // the model sees pictures is set as it tells.
  const test = () =>
    run("test", async () => {
      const at = edits.current;
      // Not its name, which the model does not go by.
      const r = await api<AiTestResult>("POST", "/ai/test", { ...toInput(typed), name: undefined }, 130_000);
      if (edits.current !== at) return;
      const vision = r.vision;
      setResult(r);
      if (vision !== null) setForm((f) => ({ ...f, vision }));
    });
  const listModels = () =>
    run("models", async () => {
      const asked: AiModelsInput = { base_url: form.base_url, api_key: typed.api_key || undefined, id: form.id };
      const { models } = await api<AiModels>("POST", "/ai/models", asked, 30_000);
      setModels(models);
      if (!models.length) setError("接口没有列出模型，请手动填写");
    });
  const save = () =>
    run("save", async () => {
      const name = typed.name?.trim() ?? "";
      const checked = name ? checkConfigName(name) : null;
      if (checked && !checked.ok) return setError(checked.error);
      if (place === "local") {
        // The server checks these when they are handed over, which may be much later.
        if (!/^https?:\/\/\S+$/.test(form.base_url)) return setError("接口地址要以 http:// 或 https:// 开头，不含空格");
        if (!form.model) return setError("请填写模型");
        if (!typed.api_key) return setError("请填写 API 密钥");
      }
      await onSave({ ...typed, name: checked?.ok ? checked.value : nameFor(nameOf({ name: null, provider: form.provider }), others.map(nameOf)) });
      onClose();
    });
  const remove = () =>
    run("delete", async () => {
      if (await onDelete(form)) onClose();
    });
  const keyHint =
    place === "synced" && entry ? (entry.key_end ? `已保存，末 4 位 ${entry.key_end}；不修改请留空` : "无法解密已保存的密钥，请重新填写") : "只发给所选的服务商";
  return (
    <Modal
      title={entry ? "编辑配置" : "添加配置"}
      onClose={onClose}
      footer={
        <>
          {entry && (
            <button type="button" className="text-btn danger-text" onClick={remove} disabled={busy !== null}>
              删除
            </button>
          )}
          <button type="button" className="tonal-btn" onClick={test} disabled={busy !== null}>
            测试
          </button>
          <button type="button" className="filled-btn" onClick={save} disabled={busy !== null}>
            保存
          </button>
        </>
      }
    >
      <label className="field">
        名字
        <input value={form.name ?? ""} placeholder={nameOf({ name: null, provider: form.provider })} onChange={(e) => set({ name: e.target.value || null })} />
      </label>
      <div className="field">
        服务商
        <Select label="服务商" items={providers.providers.map((p): [string, string] => [p.id, p.name])} value={provider.id} onChange={pick} />
      </div>
      <label className="field">
        <span>
          接口地址 <span className="hint">OpenAI 兼容</span>
        </span>
        <input value={form.base_url} onChange={(e) => set({ base_url: e.target.value.trim() })} placeholder="https://api.example.com/v1" inputMode="url" />
      </label>
      <label className="field">
        <span>
          API 密钥 <span className="hint">{keyHint}</span>
        </span>
        <input type="password" autoComplete="off" value={form.api_key} onChange={(e) => set({ api_key: e.target.value })} />
      </label>
      <div className="field">
        <span>
          模型{" "}
          {/* Saying so where it was asked: the list comes under the field, a while later. */}
          <button type="button" className="hint link-btn" onClick={listModels} disabled={busy !== null}>
            {busy === "models" ? "正在获取…" : "从接口获取列表"}
          </button>
        </span>
        <Suggest label="模型" value={form.model} options={models} onChange={(model) => set({ model: model.trim() })} />
      </div>
      {provider.format === null && (
        <div className="field">
          接口格式
          <Seg<AiFormat>
            label="接口格式"
            items={[
              ["chat", "Chat Completions"],
              ["responses", "Responses"],
            ]}
            value={form.format}
            onChange={(format) => set({ format })}
          />
        </div>
      )}
      {provider.thinking !== "none" && (
        <div className="field">
          思考程度
          <Seg<AiThinking>
            label="思考程度"
            items={[
              ["off", "关闭"],
              ["low", "低"],
              ["high", "高"],
            ]}
            value={form.thinking}
            onChange={(thinking) => set({ thinking })}
          />
        </div>
      )}
      <label className="field">
        识别图片
        <span className="field-switch">
          <span className="hint">模型支持图片时打开，整理时一并发送附件中的图片</span>
          <Toggle.Root className="switch" checked={form.vision} onCheckedChange={(vision) => set({ vision })}>
            <Toggle.Thumb />
          </Toggle.Root>
        </span>
      </label>
      {result && (
        <p className={result.ok ? "form-ok" : "form-error"}>
          {result.message}
          {result.vision !== null && (result.vision ? "，模型可以识别图片，已打开识别图片" : "，模型无法识别图片，已关闭识别图片")}
        </p>
      )}
      {error && <p className="form-error">{error}</p>}
    </Modal>
  );
}

/** A text field with `options` listed under it: all of them as it is focused or the options come,
 * then those with what is typed in them. Arrow keys and Enter pick one too. */
function Suggest({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange(v: string): void }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  // Typed since the field was focused; null for all the options.
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(-1);
  const [came, setCame] = useState(options);
  if (came !== options) {
    setCame(options);
    setOpen(options.length > 0);
    setQuery(null);
    setActive(-1);
  }
  const shown = query === null ? options : options.filter((o) => o.toLowerCase().includes(query.toLowerCase()));
  const listed = open && shown.length > 0;
  useBack("dialog", listed ? () => setOpen(false) : null);
  const show = (q: string | null) => {
    setQuery(q);
    setActive(-1);
    setOpen(true);
  };
  const choose = (o: string) => {
    onChange(o);
    setOpen(false);
  };
  const key = (e: React.KeyboardEvent) => {
    if (!listed) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = shown.length;
      const i = e.key === "ArrowDown" ? (active + 1) % n : active <= 0 ? n - 1 : active - 1;
      setActive(i);
      list.current!.children[i].scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && active >= 0) {
      e.preventDefault();
      choose(shown[active]);
    }
  };
  return (
    <Popover.Root open={listed} onOpenChange={setOpen}>
      <Popover.Anchor asChild>
        <input
          ref={input}
          role="combobox"
          aria-label={label}
          aria-autocomplete="list"
          aria-expanded={listed}
          aria-controls={id}
          aria-activedescendant={listed && active >= 0 ? `${id}-${active}` : undefined}
          autoComplete="off"
          value={value}
          onFocus={() => show(null)}
          onClick={() => setOpen(true)}
          onChange={(e) => (onChange(e.target.value), show(e.target.value.trim()))}
          onKeyDown={key}
        />
      </Popover.Anchor>
      {/* Not in a portal: inside the panel, the list scrolls, which the panel stops outside it. */}
      <Popover.Content
        ref={list}
        id={id}
        role="listbox"
        className="menu suggest"
        align="start"
        sideOffset={4}
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.target === input.current && e.preventDefault()}
      >
        {shown.map((o, i) => (
          <div
            key={o}
            id={`${id}-${i}`}
            role="option"
            aria-selected={i === active}
            className="menu-item"
            data-highlighted={i === active ? "" : undefined}
            onMouseMove={() => setActive(i)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => choose(o)}
          >
            {o}
          </div>
        ))}
      </Popover.Content>
    </Popover.Root>
  );
}

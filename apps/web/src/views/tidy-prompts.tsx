// Quick instructions for tidying: requests kept in the account, put in by their names, and the pages
// that change them (docs/ai.md#整理文件夹).

import { ChevronRight, Pencil, Plus } from "lucide-react";
import { useId, useState } from "react";
import type { TidyPrompt } from "../api/types/TidyPrompt";
import builtIn from "../../../../crates/core/src/model/tidy-prompts.json";
import { MAX_TIDY_PROMPTS, blank, checkPromptName, checkPromptText } from "../domain/text";
import { usePrefs, useSetPrefs } from "../session";
import { Modal } from "../ui/feedback";
import { Icon } from "../ui/icons";
import { language, tr } from "../i18n";

/** The user's quick instructions, or until they change them, the one the app comes with, in the
 * interface's language. */
const useTidyPrompts = (): TidyPrompt[] => usePrefs().tidy_prompts ?? builtIn[language];

const sameList = (a: TidyPrompt[], b: TidyPrompt[]) => a.length === b.length && a.every((p, i) => p.name === b[i].name && p.text === b[i].text);

/** `text` with what `p` asks put in: on a line of its own after what is there. */
export const withPrompt = (text: string, p: TidyPrompt) => (blank(text) ? p.text : `${text}${text.endsWith("\n") ? "" : "\n"}${p.text}`);

/** The chips under the request, one for each quick instruction, then the one that edits them. */
export function TidyPromptChips({ onPick, onEdit }: { onPick(p: TidyPrompt): void; onEdit(): void }) {
  const prompts = useTidyPrompts();
  return (
    <div className="prompt-chips">
      {prompts.map((p, i) => (
        <button key={i} type="button" className="chip" onClick={() => onPick(p)}>
          {p.name}
        </button>
      ))}
      <button type="button" className="chip" onClick={onEdit}>
        <Icon of={Pencil} size={16} />
        {tr("编辑")}
      </button>
    </div>
  );
}

/** The quick instructions, a row each to change one, and a row to add one; `onBack` is back to the
 * request, kept as it was. */
export function TidyPromptList({ onBack, onClose }: { onBack(): void; onClose(): void }) {
  const prompts = useTidyPrompts();
  const setPrefs = useSetPrefs();
  // The one being changed, by where it was in the list as it was then; or a new one.
  const [editing, setEditing] = useState<{ at: number; list: TidyPrompt[] } | "new" | null>(null);
  if (editing !== null) {
    const opened = editing === "new" ? undefined : editing;
    // Keeps the list `to` makes of the latest, or says why not: changed since, on another device say,
    // the one opened may have moved or gone.
    const put = (to: (list: TidyPrompt[]) => TidyPrompt[]) => {
      if (opened && !sameList(opened.list, prompts)) return tr("快捷指令刚被改过，请返回重新选择");
      const list = to(prompts);
      if (list.length > MAX_TIDY_PROMPTS) return tr("快捷指令最多 {{MAX_TIDY_PROMPTS}} 条", { MAX_TIDY_PROMPTS });
      if (setPrefs({ tidy_prompts: list })) setEditing(null);
      return "";
    };
    return (
      <TidyPromptEditor
        was={opened && opened.list[opened.at]}
        onSave={(p) => put((list) => (opened ? list.map((q, i) => (i === opened.at ? p : q)) : [...list, p]))}
        onDelete={() => put((list) => list.filter((_, i) => i !== opened!.at))}
        onBack={() => setEditing(null)}
        onClose={onClose}
      />
    );
  }
  return (
    <Modal
      title={tr("快捷指令")}
      onBack={onBack}
      onClose={onClose}
      footer={
        <button className="filled-btn" onClick={onBack}>
          {tr("完成")}
        </button>
      }
    >
      <div className="group">
        {prompts.map((p, i) => (
          <button key={i} className="row" onClick={() => setEditing({ at: i, list: prompts })}>
            <div className="row-inner">
              <span className="folder-main">
                <span>{p.name}</span>
                <span className="folder-sub">{p.text}</span>
              </span>
              <span className="chev">
                <Icon of={ChevronRight} size={18} />
              </span>
            </div>
          </button>
        ))}
        <button className="row add-row" onClick={() => setEditing("new")}>
          <div className="row-inner">
            <Icon of={Plus} />
            {tr("添加快捷指令")}
          </div>
        </button>
      </div>
    </Modal>
  );
}

function TidyPromptEditor({
  was,
  onSave,
  onDelete,
  onBack,
  onClose,
}: {
  was?: TidyPrompt;
  /** Each says why it could not, if it could not; empty when it has said so itself. */
  onSave(p: TidyPrompt): string;
  onDelete(): string;
  onBack(): void;
  onClose(): void;
}) {
  const [name, setName] = useState(was?.name ?? "");
  const [text, setText] = useState(was?.text ?? "");
  const [errors, setErrors] = useState<{ name?: string; text?: string }>({});
  const [failed, setFailed] = useState("");
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const n = checkPromptName(name);
    const t = checkPromptText(text);
    if (n.ok && t.ok) return setFailed(onSave({ name: n.value, text: t.value }));
    setErrors({ name: n.ok ? undefined : n.error, text: t.ok ? undefined : t.error });
  };
  const form = useId();
  return (
    <Modal
      title={was ? tr("编辑快捷指令") : tr("添加快捷指令")}
      onBack={onBack}
      onClose={onClose}
      footer={
        <>
          {was && (
            <button type="button" className="text-btn danger-text" onClick={() => setFailed(onDelete())}>
              {tr("删除")}
            </button>
          )}
          <button type="button" className="text-btn" onClick={onBack}>
            {tr("取消")}
          </button>
          <button className="filled-btn" form={form}>
            {tr("保存")}
          </button>
        </>
      }
    >
      <form id={form} onSubmit={save}>
        <label className={`field${errors.name ? " error" : ""}`}>
          {tr("名字")}
          <input
            value={name}
            aria-invalid={errors.name ? true : undefined}
            onChange={(e) => (setName(e.target.value), setErrors({ ...errors, name: undefined }))}
          />
          {errors.name && (
            <span className="hint error-text" role="alert">
              {errors.name}
            </span>
          )}
        </label>
        <label className={`field${errors.text ? " error" : ""}`}>
          {tr("内容")}
          <textarea
            className="job-text"
            rows={5}
            value={text}
            aria-invalid={errors.text ? true : undefined}
            onChange={(e) => (setText(e.target.value), setErrors({ ...errors, text: undefined }))}
          />
          {errors.text && (
            <span className="hint error-text" role="alert">
              {errors.text}
            </span>
          )}
        </label>
      </form>
      {failed && <p className="form-error">{failed}</p>}
    </Modal>
  );
}

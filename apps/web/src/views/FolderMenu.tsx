// What can be done to a folder: make one inside it, tidy it with AI, share, rename, move, delete. From
// the buttons on its page, or by right-clicking it on a computer.

import { Copy, EyeOff, FolderInput, FolderPlus, ListChecks, NotebookPen, Palette, Pencil, Trash2, Users, WandSparkles } from "lucide-react";
import { Switch as Toggle } from "radix-ui";
import { type ReactElement, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { v7 as uuidv7 } from "uuid";
import { useLocation } from "wouter";
import type { AiJob } from "../api/types/AiJob";
import type { Folder } from "../api/types/Folder";
import type { FolderId } from "../api/types/FolderId";
import type { Op } from "../api/types/Op";
import { aiReady } from "../ai";
import { MAX_OPS, lastKey } from "../domain/apply";
import { copyFolder, copyName, copyPlace } from "../domain/copy";
import { useKept } from "../kept";
import { localTime } from "../domain/dates";
import { rekey } from "../domain/reorder";
import { checkFolderName, checkJobText } from "../domain/text";
import { TIDY_SHOWN, tidyOpen } from "../domain/tidy";
import { useCommit, useCommitCopy, usePrefs, useSession, useSetPrefs, useUndo, useView } from "../session";
import { Modal, Tip, useFeedback } from "../ui/feedback";
import { Icon } from "../ui/icons";
import { jobReminders } from "../remind-settings";
import { isSendKey, useEnterSends } from "../ui/keys";
import { ContextMenu, type MenuItem, MenuButton } from "../ui/menu";
import { useAiNote } from "./AiNotes";
import { useBatch } from "./batch";
import { FolderLookDialog } from "./folder-look";
import { folderUrl, settingsUrl } from "./nav";
import { FolderPicker } from "./pickers";
import { SharePanel, lost, shareable, sharer } from "./share";
import { TidyPromptChips, TidyPromptList, withPrompt } from "./tidy-prompts";
import { tr } from "../i18n";

/** Asks for a name and makes a folder inside `parent`. */
export function useNewFolder() {
  const { prompt, snack } = useFeedback();
  const commit = useCommit();
  const { store } = useSession();
  return async (parent: FolderId | null) => {
    const name = await prompt({ title: tr("新建文件夹"), label: tr("名称"), ok: tr("新建"), check: checkFolderName });
    if (name === null) return;
    const sort_key = lastKey(store.getView().board.subfolders(parent).map((f) => f.sort_key));
    if (commit([{ op: "folder.create", id: uuidv7(), name, sort_key, ...(parent && { parent_id: parent }) }])) snack(tr("已新建“{{name}}”", { name }));
  };
}

/** Asks for a name and copies `f` with all in it, beside it (docs/design.md#文件夹). */
function useCopyFolder() {
  const { prompt, snack } = useFeedback();
  const commitCopy = useCommitCopy();
  const undo = useUndo();
  const { store } = useSession();
  return async (f: Folder) => {
    const parent = copyPlace(store.getView().board, f.id);
    const taken = (n: string) => store.getView().board.subfolders(parent).some((s) => s.name === n);
    const name = await prompt({
      title: tr("复制“{{name}}”", { name: f.name }),
      label: tr("名称"),
      value: copyName(f.name, taken),
      hint: tr("连同子文件夹、事项、附件和先后关系一起复制，事项均恢复为待办"),
      ok: tr("复制"),
      check: checkFolderName,
    });
    // As it is now: it may have changed, or moved, while the name was asked for.
    const board = store.getView().board;
    if (name === null || !board.folder(f.id)) return;
    const place = copyPlace(board, f.id);
    // Right after it; or, shared with the user, last at their root.
    const id = uuidv7();
    const wanted: { id: string; sort_key: string }[] = [...board.subfolders(place)];
    const at = wanted.findIndex((s) => s.id === f.id);
    wanted.splice(at < 0 ? wanted.length : at + 1, 0, { id, sort_key: "" });
    const keys = rekey(wanted, id);
    const copied = copyFolder(board, f.id, place, { id, name, sort_key: keys.find((k) => k.id === id)!.sort_key });
    const ops: Op[] = [...keys.filter((k) => k.id !== id).map((k): Op => ({ op: "folder.update", ...k })), ...copied.ops];
    if (ops.length > MAX_OPS) return snack(tr("文件夹内容过多，一次最多复制 {{MAX_OPS}} 项（文件夹、事项、依赖和附件合计）", { MAX_OPS }));
    const r = await commitCopy(ops, copied.files, tr("复制文件夹"));
    if (r) snack({ text: tr("已复制为“{{name}}”", { name }), action: tr("撤销"), onAction: () => undo(r.id) });
  };
}

/** Puts `folder` in `parent`, before the folder `before` there, or last; moved into another folder, says
 * so, with the undo. */
export function usePlaceFolder() {
  const { store } = useSession();
  const commit = useCommit();
  const undo = useUndo();
  const { snack } = useFeedback();
  return (folder: FolderId, parent: FolderId | null, before: FolderId | null) => {
    const board = store.getView().board;
    const f = board.folder(folder)!;
    const there = board.subfolders(parent);
    const wanted = there.filter((s) => s.id !== folder);
    const at = before ? wanted.findIndex((s) => s.id === before) : wanted.length;
    if (there[at]?.id === folder) return;
    wanted.splice(at, 0, f);
    const keys = rekey(wanted, folder);
    const sort_key = keys.find((k) => k.id === folder)?.sort_key;
    const moved = parent !== f.parent_id;
    // Moved, it may keep the key it had: last in a folder, say, as it was last in another.
    const ops: Op[] = [
      ...keys.filter((k) => k.id !== folder).map((k): Op => ({ op: "folder.update", ...k })),
      { op: "folder.update", id: folder, ...(sort_key && { sort_key }), ...(moved && { parent_id: parent }) },
    ];
    const r = commit(ops);
    if (r && moved) snack({ text: tr("已移至“{{v1}}”{{v2}}", { v1: board.folderName(parent), v2: lost(r.effects) }), action: tr("撤销"), onAction: () => undo(r.id) });
  };
}

/** Asks what to do with the tasks directly in a folder, or the looks of it and the folders in it, and
 * hands that to AI, which suggests it (docs/ai.md#整理文件夹); `panel` is where it asks. Started `from`
 * what an organizing job left of its text, changing tasks there are (docs/ai.md#添加), it asks that,
 * and the job goes as the tidying is asked for. */
export function useTidy(): { start(folder: FolderId | null, from?: Pick<AiJob, "id" | "text" | "updated_at">): void; panel: ReactNode } {
  const { snack } = useFeedback();
  const commit = useCommit();
  const { user, store } = useSession();
  const [, navigate] = useLocation();
  const [asking, setAsking] = useState<{ folder: FolderId | null; text: string; from?: Pick<AiJob, "id" | "updated_at"> } | null>(null);
  const { board } = useView();
  // Not for a folder shared with the user only to view from now on.
  if (asking && !board.editable(asking.folder)) setAsking(null);
  const start = async (folder: FolderId | null, from?: Pick<AiJob, "id" | "text" | "updated_at">) => {
    const board = store.getView().board;
    const tasks = board.contents(folder).length > 0;
    // Nor a folder whose look it could change: the root has none, and only its owner restyles a shared one.
    if (!tasks && !board.subfolders(folder).length && (folder === null || sharer(board, folder))) return snack(tr("这里没有事项"));
    if (!(await aiReady(user.id))) {
      snack(tr("先选好 AI 整理用的模型"));
      return navigate(settingsUrl("ai"));
    }
    setAsking({ folder, text: from?.text ?? "", from: from && { id: from.id, updated_at: from.updated_at } });
  };
  const submit = (text: string, apply: boolean) => {
    if (!asking) return;
    const { folder, from } = asking;
    const reminders = jobReminders(store.getView().board);
    const op = {
      op: "ai_job.create",
      id: uuidv7(),
      kind: "tidy",
      text,
      local_time: localTime(new Date()),
      ...(folder && { folder_id: folder }),
      ...(reminders && { reminders }),
      ...(apply && { apply }),
    } as const;
    // As it was when handed over: not one another device brought back meanwhile.
    if (commit([op, ...(from ? [{ op: "ai_job.delete", id: from.id, if_updated_at: from.updated_at } as const] : [])])) snack(apply ? tr("已提交整理，完成后直接应用") : tr("已提交整理，完成后在列表顶部确认建议"));
  };
  return { start: (folder, from) => void start(folder, from), panel: asking && <TidyRequest initial={asking.text} open={tidyOpen(board, asking.folder)} onSubmit={submit} onClose={() => setAsking(null)} /> };
}

/** Whether tidyings are asked to be applied as they come, as last picked on this device. */
function useTidyApply(): [boolean, (on: boolean) => void] {
  const [on, keep] = useKept("nexttodo.tidyApply");
  return [on === "on", (v) => keep(v ? "on" : "off")];
}

/** The request for a tidying, in a box of many lines, sent by the keys set on the device; quick
 * instructions put in what they say, and their list, in its place, changes them. */
function TidyRequest({ initial, open, onSubmit, onClose }: { initial: string; open: number; onSubmit(text: string, apply: boolean): void; onClose(): void }) {
  const [text, setText] = useState(initial);
  const [editing, setEditing] = useState(false);
  const [apply, setApply] = useTidyApply();
  const [enterSends] = useEnterSends();
  const [error, setError] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);
  // At the end of what is there, to add to it.
  useEffect(() => area.current!.setSelectionRange(initial.length, initial.length), [initial]);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const c = checkJobText(text);
    if (!c.ok) return setError(c.error);
    if (!c.value.trim()) return setError(tr("要求不能为空"));
    onSubmit(c.value, apply);
    onClose();
  };
  const form = useId();
  if (editing) return <TidyPromptList onBack={() => setEditing(false)} onClose={onClose} />;
  return (
    <Modal
      title={tr("AI 整理事项")}
      onClose={onClose}
      focus={area}
      footer={
        <>
          <button type="button" className="text-btn" onClick={onClose}>
            {tr("取消")}
          </button>
          <button className="filled-btn" form={form}>
            {tr("开始整理")}
          </button>
        </>
      }
    >
      <form id={form} onSubmit={submit}>
        {open > TIDY_SHOWN && (
          <p className="group-note">{tr("未完成的事项有 {{open}} 项，AI 只看前 {{max}} 项：先看这个文件夹的，再依次看子文件夹的。", { open, max: TIDY_SHOWN })}</p>
        )}
        <label className={`field${error ? " error" : ""}`}>
          {tr("要求")}
          <textarea
            ref={area}
            className="job-text"
            rows={5}
            value={text}
            aria-invalid={error ? true : undefined}
            onChange={(e) => (setText(e.target.value), setError(""))}
            onKeyDown={(e) => {
              if (isSendKey(e, enterSends)) {
                e.preventDefault();
                e.currentTarget.form!.requestSubmit();
              }
            }}
          />
          {error ? (
            <span className="hint error-text" role="alert">
              {error}
            </span>
          ) : (
            <span className="hint">{tr("可新建、修改、完成、删除、移动事项，调整先后和顺序，设置文件夹的颜色和图标{{v1}}", { v1: apply ? "" : tr("，执行前逐条确认") })}</span>
          )}
        </label>
        <TidyPromptChips onPick={(p) => (setText(withPrompt(text, p)), setError(""))} onEdit={() => setEditing(true)} />
        <label className="field field-switch">
          <span>
            {tr("整理完直接应用")}
            <span className="hint">{tr("不逐条确认，应用后可撤销")}</span>
          </span>
          <Toggle.Root className="switch" checked={apply} onCheckedChange={setApply}>
            <Toggle.Thumb />
          </Toggle.Root>
        </label>
      </form>
    </Modal>
  );
}

type FolderActions = { editing: { create: MenuItem; tidy: MenuItem; note: MenuItem } | null; rest: MenuItem[]; panel: ReactNode };

/** The actions on `folder`, and the panel that moving, tidying or sharing it opens: making a folder in
 * it and the two of AI, unless it is shared with the user only to view, and the rest; in the root, no
 * more; in a folder someone shares with the user, not changing that folder itself, which is its
 * owner's to do. None for a folder deleted meanwhile, say on another device. */
function useFolderActions(folder: FolderId | null): FolderActions | null {
  const commit = useCommit();
  const undo = useUndo();
  const { prompt, confirm, snack } = useFeedback();
  const newFolder = useNewFolder();
  const copy = useCopyFolder();
  const place = usePlaceFolder();
  const tidy = useTidy();
  const note = useAiNote(folder);
  const [location, navigate] = useLocation();
  const [moving, setMoving] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [styling, setStyling] = useState(false);
  const { board } = useView();
  const { user } = useSession();
  const hidden = usePrefs().hidden_from_next ?? [];
  const setPrefs = useSetPrefs();
  const ai = {
    tidy: { icon: WandSparkles, label: tr("AI 整理事项"), onSelect: () => tidy.start(folder) },
    note: { icon: NotebookPen, label: tr("AI 说明"), onSelect: note.start },
  };
  if (folder === null) {
    const panel = (
      <>
        {tidy.panel}
        {note.panel}
      </>
    );
    return { editing: { create: { icon: FolderPlus, label: tr("新建文件夹"), onSelect: () => newFolder(null) }, ...ai }, rest: [], panel };
  }
  const f = board.folder(folder);
  if (!f) return null;

  const rename = async () => {
    const name = await prompt({ title: tr("重命名文件夹"), label: tr("名称"), value: f.name, ok: tr("保存"), check: checkFolderName });
    if (name !== null && name !== f.name) commit([{ op: "folder.update", id: f.id, name }]);
  };
  const remove = async () => {
    const inside = [...board.snapshot.tasks].filter((t) => t.folder_id && board.inSubtree(t.folder_id, f.id)).length;
    const body = inside ? tr("其中的子文件夹和 {{count}} 个事项将一并删除，可撤销。", { count: inside }) : tr("其中的子文件夹将一并删除，可撤销。");
    if (!(await confirm({ title: tr("删除“{{name}}”？", { name: f.name }), body, ok: tr("删除"), danger: true }))) return;
    const r = commit([{ op: "folder.delete", id: f.id }]);
    if (!r) return;
    // Out of a page that has gone with it.
    const shown = location.match(/^\/folders\/([^/]+)$/)?.[1];
    if (shown && board.inSubtree(shown, f.id)) navigate(folderUrl(f.parent_id), { replace: true });
    snack({ text: tr("已删除“{{name}}”", { name: f.name }), action: tr("撤销"), onAction: () => undo(r.id) });
  };

  const theirs = sharer(board, f.id);
  const copying = { icon: Copy, label: tr("复制…"), onSelect: () => void copy(f) };
  // The user's own, in a folder shared with them or one they can only see too (docs/design.md#接下来).
  const away = hidden.includes(f.id);
  const hiding = {
    icon: EyeOff,
    label: tr("不在“接下来”中显示"),
    checked: away,
    onSelect: () => {
      const rest = hidden.filter((id) => id !== f.id);
      if (!setPrefs({ hidden_from_next: away ? (rest.length ? rest : null) : [...hidden, f.id] })) return;
      snack(away ? tr("“{{name}}”已在“接下来”中显示", { name: f.name }) : tr("“{{name}}”已不在“接下来”中显示", { name: f.name }));
    },
  };
  const viewing = !board.editable(f.id);
  if (viewing && (moving || styling)) {
    setMoving(false);
    setStyling(false);
  }
  return {
    editing: viewing ? null : { create: { icon: FolderPlus, label: tr("新建子文件夹"), onSelect: () => newFolder(f.id) }, ...ai },
    rest: [
      ...(shareable(board, f.id) && !user.local ? [{ icon: Users, label: tr("共享…"), onSelect: () => setSharing(true) }] : []),
      ...(theirs
        ? [hiding, copying]
        : viewing
          ? [hiding]
          : [
              { icon: Pencil, label: tr("重命名"), onSelect: rename },
              { icon: Palette, label: tr("颜色和图标…"), onSelect: () => setStyling(true) },
              hiding,
              copying,
              { icon: FolderInput, label: tr("移动到…"), onSelect: () => setMoving(true) },
              { icon: Trash2, label: tr("删除文件夹"), danger: true, onSelect: remove },
            ]),
    ],
    panel: (
      <>
        {tidy.panel}
        {note.panel}
        {moving && <FolderPicker mode="move" current={f.parent_id} exclude={f.id} onPick={(parent) => place(f.id, parent, null)} onClose={() => setMoving(false)} />}
        {sharing && <SharePanel folder={f.id} onClose={() => setSharing(false)} />}
        {styling && <FolderLookDialog board={board} folder={f} onClose={() => setStyling(false)} />}
      </>
    ),
  };
}

/** The buttons of the folder shown, or of the root: tidying it, often wanted, on its own, and "…" with
 * the rest of what its right-click menu has and choosing its tasks for
 * [batch operations](docs/ui/batch.md). */
export function FolderMenu({ folder }: { folder: FolderId | null }) {
  const actions = useFolderActions(folder);
  const { snack } = useFeedback();
  const { board } = useView();
  const batch = useBatch();
  if (!actions) return null;
  const { editing, rest, panel } = actions;
  const choose = () => (board.contents(folder).length ? batch.start() : snack(tr("这里没有事项")));
  const items = [...(editing ? [editing.create, editing.note, { icon: ListChecks, label: tr("批量操作"), onSelect: choose }] : []), ...rest];
  return (
    <>
      {editing && (
        <Tip label={editing.tidy.label}>
          <button className="icon-btn" onClick={editing.tidy.onSelect}>
            <Icon of={editing.tidy.icon} />
          </button>
        </Tip>
      )}
      {items.length > 0 && <MenuButton label={tr("文件夹操作")} items={items} />}
      {panel}
    </>
  );
}

/** Right-clicking `children`, a row standing for the folder (`null` for the root), opens its menu. */
export function FolderContextMenu({ folder, children }: { folder: FolderId | null; children: ReactElement }) {
  const actions = useFolderActions(folder);
  const items = actions ? [...(actions.editing ? [actions.editing.create, actions.editing.tidy, actions.editing.note] : []), ...actions.rest] : [];
  return (
    <>
      <ContextMenu items={items}>{children}</ContextMenu>
      {actions?.panel}
    </>
  );
}

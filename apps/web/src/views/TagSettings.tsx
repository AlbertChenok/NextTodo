// The user's tags in the settings (docs/design/tags.md#颜色和日历标记): each one's colour and whether its
// tasks are marked on the month calendar, renaming and deleting it.

import { ChevronRight, Search } from "lucide-react";
import { useRef, useState } from "react";
import type { FolderColor } from "../api/types/FolderColor";
import type { Tag } from "../api/types/Tag";
import { type Hex, roles } from "../domain/color";
import { BLUE, FOLDER_COLORS, hexOfColor } from "../domain/folder-color";
import { styled } from "../domain/tags";
import { checkTag } from "../domain/text";
import { retagFilter } from "../next-filter";
import { useCommit, usePrefs, useSetPrefs, useUndo, useView } from "../session";
import { ColorPicker } from "../ui/color-picker";
import { Swatch, Switch } from "../ui/controls";
import { Modal, useFeedback } from "../ui/feedback";
import { Icon } from "../ui/icons";
import { TagDot, useTagColor, useTags } from "./tags";

/** More tags than this, the page can search them. */
const SEARCHED = 12;

const byName = new Intl.Collator("zh-CN").compare;

export function TagSettings() {
  const tags = useTags();
  const color = useTagColor();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Tag | null>(null);
  if (!tags.length) return <p className="empty">还没有标签。添加事项时在标题里写“#早上”，或在详情里加上。</p>;
  const typed = query.trim().replace(/^#/, "").toLowerCase();
  const shown = tags.filter((u) => u.name.toLowerCase().includes(typed)).sort((a, b) => byName(a.name, b.name));
  return (
    <>
      {tags.length > SEARCHED && (
        <label className="search">
          <Icon of={Search} size={18} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索标签" autoComplete="off" />
        </label>
      )}
      {shown.length > 0 ? (
        <div className="group tag-rows">
          {shown.map((u) => (
            <button key={u.name} className="row" onClick={() => setOpen(u.name)}>
              <div className="row-inner">
                <TagDot hex={color(u.name)} />
                <span className="folder-main">
                  <span>#{u.name}</span>
                </span>
                <span className="row-value">{u.open} 项</span>
                <span className="chev">
                  <Icon of={ChevronRight} size={18} />
                </span>
              </div>
            </button>
          ))}
        </div>
      ) : (
        <p className="empty">没有名字包含“{query.trim()}”的标签。</p>
      )}
      {open !== null && <TagSheet name={open} onRename={setOpen} onClose={() => setOpen(null)} />}
    </>
  );
}

/** Tag `name`'s panel; `onRename` hears its new name. */
function TagSheet({ name, onRename, onClose }: { name: Tag; onRename(to: Tag): void; onClose(): void }) {
  const { board } = useView();
  const commit = useCommit();
  const undo = useUndo();
  const { prompt, confirm, snack } = useFeedback();
  const styles = usePrefs().tag_styles ?? [];
  const setPrefs = useSetPrefs();
  const style = styles.find((s) => s.name === name);
  const hex = style?.color ? hexOfColor(style.color) : null;
  const own = style?.color?.startsWith("#") ? hex : null;
  const [picking, setPicking] = useState(false);
  const restyle = (color: FolderColor | null | undefined, mark?: boolean) => setPrefs({ tag_styles: styled(styles, name, color, mark) });
  // The colour being dragged to, kept once it rests: not a change at each step.
  const [tuning, setTuning] = useState<Hex | null>(null);
  const resting = useRef(0);
  const tune = (c: Hex) => {
    setTuning(c);
    clearTimeout(resting.current);
    resting.current = window.setTimeout(() => (restyle(c), setTuning(null)), 300);
  };
  const choose = (c: FolderColor | null) => {
    clearTimeout(resting.current);
    setTuning(null);
    restyle(c);
    setPicking(false);
  };
  // Those only viewed keep it (docs/design/tags.md#颜色和日历标记).
  const kept = board.snapshot.tasks.filter((t) => t.tags?.includes(name) && !board.editable(t.folder_id)).length;
  const rename = async () => {
    const to = await prompt({ title: "重命名标签", label: "名称", value: name, hint: "改成已有的标签时，两个合并成一个", ok: "保存", check: checkTag });
    if (to === null || to === name) return;
    const r = commit([{ op: "tag.rename", from: name, to }]);
    if (!r) return;
    retagFilter(board.me, name, to);
    onRename(to);
    snack({ text: `已改名为“#${to}”`, action: "撤销", onAction: () => undo(r.id) });
  };
  const remove = async () => {
    if (!(await confirm({ title: `从所有事项上去掉“#${name}”？`, body: kept ? `只能看的文件夹里的 ${kept} 项不变。可撤销。` : "可撤销。", ok: "删除", danger: true }))) return;
    const r = commit([{ op: "tag.delete", name }]);
    if (!r) return;
    onClose();
    snack({ text: `已删除“#${name}”`, action: "撤销", onAction: () => undo(r.id) });
  };
  const shownOwn = tuning ?? own;
  return (
    <Modal title={`#${name}`} onClose={onClose}>
      <div className="group">
        <button className="row" onClick={() => void rename()}>
          <div className="row-inner">
            <span className="row-name">名称</span>
            <span className="row-value long">{name}</span>
            <span className="chev">
              <Icon of={ChevronRight} size={18} />
            </span>
          </div>
        </button>
      </div>
      {kept > 0 && <p className="group-note tag-kept">只能看的文件夹里的 {kept} 项不改</p>}
      <h2 className="look-title">颜色</h2>
      <div className="color-choices">
        <Swatch label="默认" chosen={!hex && !tuning} onChoose={() => choose(null)} />
        {FOLDER_COLORS.map(([key, label, c]) => (
          <Swatch key={key} label={label} color={c} on={roles(c).on} chosen={!tuning && style?.color === key} onChoose={() => choose(key)} />
        ))}
        <Swatch
          label="自定义"
          color={shownOwn ?? undefined}
          on={shownOwn ? roles(shownOwn).on : undefined}
          rainbow
          chosen={shownOwn !== null}
          // From the colour there was, to change a little.
          onChoose={() => (shownOwn ? setPicking(!picking) : (tune(hex || BLUE), setPicking(true)))}
        />
      </div>
      {shownOwn && (
        <div hidden={!picking}>
          <ColorPicker value={shownOwn} onChange={tune} />
        </div>
      )}
      <div className="group tag-mark">
        <Switch label="在月历上标出" sub="截止在那天的事项，标题写在日期下面" on={!!style?.mark} onChange={(on) => restyle(undefined, on)} />
      </div>
      <div className="group tag-delete">
        <button className="row danger" onClick={() => void remove()}>
          <div className="row-inner">删除标签</div>
        </button>
      </div>
    </Modal>
  );
}

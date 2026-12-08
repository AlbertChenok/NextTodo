// The user's tags in the settings (docs/design/tags.md#分组和顺序): by group and in order, dragged to
// another place or group; each one's group, colour and whether its tasks are marked on the month
// calendar, renaming and deleting it; making one before any task has it, and a group of some.

import { Calendar, ChevronRight, Ellipsis, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { type FormEvent, type ReactNode, useId, useRef, useState } from "react";
import type { FolderColor } from "../api/types/FolderColor";
import type { Tag } from "../api/types/Tag";
import type { TagGroup } from "../api/types/TagGroup";
import { type Hex, roles } from "../domain/color";
import { BLUE, FOLDER_COLORS, hexOfColor } from "../domain/folder-color";
import { MAX_TAG_STYLES, type TagUse, arranged, grouped, movedInto, regrouped, styled, tagsOf } from "../domain/tags";
import { checkTag, checkTagGroup } from "../domain/text";
import { retagFilter } from "../next-filter";
import { retagWidgets } from "../mobile";
import { prefsOf } from "../prefs";
import { useCommit, usePrefs, useSession, useSetPrefs, useUndo, useView } from "../session";
import { ColorPicker } from "../ui/color-picker";
import { Box, Select, Swatch, Switch } from "../ui/controls";
import { Modal, forUser, useFeedback } from "../ui/feedback";
import { Fold, FoldTitle } from "../ui/fold";
import { Icon } from "../ui/icons";
import { MenuButton } from "../ui/menu";
import { type TagsGroup, setGroupClosed, useClosedGroups } from "./closed-groups";
import { moved, useRowDrag } from "./drag";
import { TagDot, useTagColor, useTags } from "./tags";
import { tr } from "../i18n";

/** More tags than this, the page can search them. */
const SEARCHED = 12;

/** Picked as a tag's group, none or a new one: no group's name has a line break. */
const NO_GROUP = "\n-";
const NEW_GROUP = "\n+";

/** What a group's title takes in, dragged onto: `tag:` and its name, none's empty. */
const intoGroup = (group: TagGroup | null): TagsGroup => `tag:${group ?? ""}`;

export function TagSettings() {
  const tags = useTags();
  const styles = usePrefs().tag_styles ?? [];
  const setPrefs = useSetPrefs();
  const { store } = useSession();
  const { board } = useView();
  const closed = useClosedGroups(board.me);
  const { prompt, confirm } = useFeedback();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Tag | null>(null);
  const [grouping, setGrouping] = useState(false);
  // The settings as they are when changed: others may have changed them meanwhile.
  const stylesNow = () => prefsOf(store.getView().board).tag_styles ?? [];
  const typed = query.trim().replace(/^#/, "").toLowerCase();
  const groups = grouped(tags, styles);
  const named = groups.some(([g]) => g !== null);
  const groupNames = new Set(groups.map(([g]) => g));
  // Kept with the account's settings until it is deleted, no task having it yet.
  const make = async () => {
    const name = await prompt({
      title: tr("新建标签"),
      label: tr("名称"),
      value: query.trim().replace(/^#/, ""),
      ok: tr("新建"),
      check: (s) => {
        const c = checkTag(s);
        if (!c.ok) return c;
        const styles = stylesNow();
        if (tagsOf(store.getView().board.snapshot.tasks, styles).some((u) => u.name === c.value)) return { ok: false, error: tr("已有这个标签") };
        if (styles.length >= MAX_TAG_STYLES) return { ok: false, error: tr("设置里的标签最多 {{MAX_TAG_STYLES}} 个", { MAX_TAG_STYLES }) };
        return c;
      },
    });
    if (name !== null && setPrefs({ tag_styles: styled(stylesNow(), name, undefined, undefined) })) setOpen(name);
  };
  const rename = async (group: TagGroup) => {
    const to = await prompt({ title: tr("重命名分组"), label: tr("分组名"), value: group, hint: tr("改成已有的分组时，两组合并"), ok: tr("保存"), check: checkTagGroup });
    if (to !== null && to !== group) setPrefs({ tag_styles: regrouped(stylesNow(), group, to) });
  };
  const ungroup = async (group: TagGroup) => {
    const body = tr("其中的标签移到“未分组”，标签本身不删。");
    if (await confirm({ title: tr("删除分组“{{group}}”？", { group }), body, ok: tr("删除"), danger: true })) setPrefs({ tag_styles: regrouped(stylesNow(), group, null) });
  };
  const arrange = (group: TagGroup | null, names: Tag[]) => setPrefs({ tag_styles: arranged(stylesNow(), group, names) });
  const row = (u: TagUse) => <TagRow key={u.name} use={u} onOpen={() => setOpen(u.name)} />;
  const adds = (
    <div className="group">
      <button className="row add-row" onClick={() => void make()}>
        <div className="row-inner">
          <Icon of={Plus} />
          <span className="folder-main">
            <span>{tr("新建标签")}</span>
          </span>
        </div>
      </button>
      {tags.length > 0 && (
        <button className="row add-row" onClick={() => setGrouping(true)}>
          <div className="row-inner">
            <Icon of={Plus} />
            <span className="folder-main">
              <span>{tr("新建分组")}</span>
            </span>
          </div>
        </button>
      )}
    </div>
  );
  if (!tags.length)
    return (
      <>
        <p className="empty">{tr("还没有标签。添加事项时在标题里写“#早上”，或在详情里加上。")}</p>
        {adds}
      </>
    );
  const found = groups.flatMap(([, list]) => list).filter((u) => u.name.toLowerCase().includes(typed));
  return (
    <>
      {tags.length > SEARCHED && (
        <label className="search">
          <Icon of={Search} size={18} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("搜索标签")} autoComplete="off" />
        </label>
      )}
      {typed ? (
        found.length > 0 ? (
          <div className="group tag-rows">{found.map(row)}</div>
        ) : (
          <p className="empty">{tr("没有名字包含“{{v1}}”的标签。", { v1: query.trim() })}</p>
        )
      ) : (
        groups.map(([group, list]) => {
          if (!list.length) return null;
          const key = intoGroup(group);
          const shown = !closed.has(key);
          const menu = group !== null && (
            <MenuButton
              label={tr("分组操作")}
              className="fold-menu"
              items={[
                { icon: Pencil, label: tr("重命名分组"), onSelect: () => void rename(group) },
                { icon: Trash2, label: tr("删除分组"), danger: true, onSelect: () => void ungroup(group) },
              ]}
            >
              <Icon of={Ellipsis} size={18} />
            </MenuButton>
          );
          const list_ = (
            <TagList
              tags={list}
              row={row}
              onArrange={(names) => arrange(group, names)}
              canInto={(into) => into !== null && into !== key && into.startsWith("tag:") && groupNames.has(into.slice(4) || null)}
              onInto={(name, into) => {
                const styles = stylesNow();
                setPrefs({ tag_styles: movedInto(styles, tagsOf(store.getView().board.snapshot.tasks, styles), name, into.slice(4) || null) });
              }}
            />
          );
          return named ? (
            <section key={key}>
              <FoldTitle
                label={group ?? tr("未分组")}
                open={shown}
                folded={tr("{{count}} 个", { count: list.length })}
                menu={menu}
                onToggle={() => setGroupClosed(board.me, key, shown)}
                data-into={key}
              />
              <Fold open={shown}>{list_}</Fold>
            </section>
          ) : (
            <section key={key}>{list_}</section>
          );
        })
      )}
      {adds}
      {!typed && <p className="group-note">{tr("长按拖动标签，可调整顺序；拖到别的分组的标题上就移进那一组。同一天有几个标记时，月历上写排在前面的标签。")}</p>}
      {open !== null && <TagSheet name={open} onRename={setOpen} onClose={() => setOpen(null)} />}
      {grouping && <NewGroup tags={groups.flatMap(([, list]) => list)} taken={groupNames} onClose={() => setGrouping(false)} />}
    </>
  );
}

/** A group's tags, dragged to another place in it, or onto another group's title. */
function TagList({
  tags,
  row,
  onArrange,
  canInto,
  onInto,
}: {
  tags: TagUse[];
  row(u: TagUse): ReactNode;
  onArrange(names: Tag[]): void;
  canInto(into: string | null): boolean;
  onInto(name: Tag, into: string): void;
}) {
  const list = useRef<HTMLDivElement>(null);
  useRowDrag(list, ".tag-row", {
    places: (from) => tags.map((_, at) => ({ at, rows: () => moved(tags.length, from, at) })),
    drop: (from, to) => onArrange(moved(tags.length, from, to).map((i) => tags[i].name)),
    canInto: (_, into) => canInto(into),
    into: (from, into) => onInto(tags[from].name, into!),
  });
  return (
    <div className="group tag-rows reorderable" ref={list}>
      {tags.map(row)}
    </div>
  );
}

/** A tag in the settings: its colour, name, whether it is marked on the calendar and how many open tasks have it. */
function TagRow({ use, onOpen }: { use: TagUse; onOpen(): void }) {
  const color = useTagColor();
  const marked = usePrefs().tag_styles?.some((s) => s.name === use.name && s.mark);
  return (
    <button className="row tag-row" onClick={onOpen}>
      <div className="row-inner">
        <TagDot hex={color(use.name)} />
        <span className="folder-main">
          <span>#{use.name}</span>
        </span>
        <span className="row-value">
          {marked && (
            <span className="tag-marked" title={tr("在月历上标出")}>
              <Icon of={Calendar} size={14} />
            </span>
          )}
          {tr("{{count}} 项", { count: use.open })}
        </span>
        <span className="chev">
          <Icon of={ChevronRight} size={18} />
        </span>
      </div>
    </button>
  );
}

/** Making a group of some of the tags: none is made empty. */
function NewGroup({ tags, taken, onClose }: { tags: TagUse[]; taken: ReadonlySet<TagGroup | null>; onClose(): void }) {
  const { store } = useSession();
  const setPrefs = useSetPrefs();
  const color = useTagColor();
  const form = useId();
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<ReadonlySet<Tag>>(new Set());
  const [error, setError] = useState("");
  const save = (e: FormEvent) => {
    e.preventDefault();
    const c = checkTagGroup(text);
    if (!c.ok) return setError(c.error);
    if (taken.has(c.value)) return setError(tr("已有这个分组"));
    const styles = prefsOf(store.getView().board).tag_styles ?? [];
    if (setPrefs({ tag_styles: arranged(styles, c.value, tags.filter((u) => picked.has(u.name)).map((u) => u.name)) })) onClose();
  };
  const pick = (name: Tag) => setPicked((s) => (s.has(name) ? new Set([...s].filter((n) => n !== name)) : new Set(s).add(name)));
  return (
    <Modal
      title={tr("新建分组")}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="text-btn" onClick={onClose}>
            {tr("取消")}
          </button>
          <button className="filled-btn" form={form} disabled={!picked.size}>
            {tr("新建")}
          </button>
        </>
      }
    >
      <form id={form} onSubmit={save}>
        <label className={`field${error ? " error" : ""}`}>
          {tr("分组名")}
          <input value={text} aria-invalid={error ? true : undefined} onChange={(e) => (setText(e.target.value), setError(""))} />
          {error && (
            <span className="hint error-text" role="alert">
              {error}
            </span>
          )}
        </label>
      </form>
      <h2 className="look-title">{tr("放进哪些标签")}</h2>
      <div className="group tag-rows">
        {tags.map((u) => (
          <button key={u.name} className="row" role="checkbox" aria-checked={picked.has(u.name)} onClick={() => pick(u.name)}>
            <div className="row-inner">
              <TagDot hex={color(u.name)} />
              <span className="folder-main">
                <span>#{u.name}</span>
              </span>
              <Box checked={picked.has(u.name)} />
            </div>
          </button>
        ))}
      </div>
    </Modal>
  );
}

/** Tag `name`'s panel; `onRename` hears its new name. */
function TagSheet({ name, onRename, onClose }: { name: Tag; onRename(to: Tag): void; onClose(): void }) {
  const { board } = useView();
  const { store } = useSession();
  const commit = useCommit();
  const undo = useUndo();
  const { prompt, confirm, snack } = useFeedback();
  const styles = usePrefs().tag_styles ?? [];
  const setPrefs = useSetPrefs();
  const style = styles.find((s) => s.name === name);
  const hex = style?.color ? hexOfColor(style.color) : null;
  const own = style?.color?.startsWith("#") ? hex : null;
  const [picking, setPicking] = useState(false);
  const restyle = (color: FolderColor | null | undefined, mark?: boolean, countdown?: boolean) => setPrefs({ tag_styles: styled(styles, name, color, mark, countdown) });
  const groups = grouped(useTags(), styles);
  const named = groups.flatMap(([g]) => (g === null ? [] : [g]));
  // Into another group, last there; as the settings are by then, others may have changed them meanwhile.
  const stylesNow = () => prefsOf(store.getView().board).tag_styles ?? [];
  const regroup = async (to: string) => {
    let group = to === NEW_GROUP || to === NO_GROUP ? null : to;
    if (to === NEW_GROUP) {
      const check = (s: string) => {
        const c = checkTagGroup(s);
        return c.ok && stylesNow().some((t) => t.group === c.value) ? { ok: false as const, error: tr("已有这个分组") } : c;
      };
      group = await prompt({ title: tr("新建分组"), label: tr("分组名"), ok: tr("新建"), check });
      if (group === null) return;
    }
    const styles = stylesNow();
    setPrefs({ tag_styles: movedInto(styles, tagsOf(store.getView().board.snapshot.tasks, styles), name, group) });
  };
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
    const to = await prompt({ title: tr("重命名标签"), label: tr("名称"), value: name, hint: tr("改成已有的标签时，两个合并成一个"), ok: tr("保存"), check: checkTag });
    if (to === null || to === name) return;
    const r = commit([{ op: "tag.rename", from: name, to }]);
    if (!r) return;
    const back = retagFilter(board.me, name, to);
    const widgetsBack = retagWidgets(board, name, to, (e) => snack(forUser(tr("设置小组件的筛选"), e)));
    onRename(to);
    snack({
      text: tr("已改名为“#{{to}}”", { to }),
      action: tr("撤销"),
      onAction: () => {
        if (!undo(r.id)) return;
        back();
        widgetsBack();
      },
    });
  };
  const remove = async () => {
    // One made in the settings may be on no task yet.
    const title = board.snapshot.tasks.some((t) => t.tags?.includes(name)) ? tr("从所有事项上去掉“#{{name}}”？", { name }) : tr("删除“#{{name}}”？", { name });
    if (!(await confirm({ title, body: kept ? tr("只能看的文件夹里的 {{count}} 项不变。可撤销。", { count: kept }) : tr("可撤销。"), ok: tr("删除"), danger: true }))) return;
    const r = commit([{ op: "tag.delete", name }]);
    if (!r) return;
    onClose();
    snack({ text: tr("已删除“#{{name}}”", { name }), action: tr("撤销"), onAction: () => undo(r.id) });
  };
  const shownOwn = tuning ?? own;
  return (
    <Modal title={`#${name}`} onClose={onClose}>
      <div className="group">
        <button className="row" onClick={() => void rename()}>
          <div className="row-inner">
            <span className="row-name">{tr("名称")}</span>
            <span className="row-value long">{name}</span>
            <span className="chev">
              <Icon of={ChevronRight} size={18} />
            </span>
          </div>
        </button>
        <Select
          label={tr("分组")}
          look="row"
          items={[[NO_GROUP, tr("未分组")], ...named.map((g): [string, string] => [g, g]), null, [NEW_GROUP, tr("新建分组")]]}
          value={style?.group ?? NO_GROUP}
          onChange={(to) => void regroup(to)}
        />
      </div>
      {kept > 0 && <p className="group-note tag-kept">{tr("只能看的文件夹里的 {{count}} 项不改", { count: kept })}</p>}
      <h2 className="look-title">{tr("颜色")}</h2>
      <div className="color-choices">
        <Swatch label={tr("默认")} chosen={!hex && !tuning} onChoose={() => choose(null)} />
        {FOLDER_COLORS.map(([key, label, c]) => (
          <Swatch key={key} label={label} color={c} on={roles(c).on} chosen={!tuning && style?.color === key} onChoose={() => choose(key)} />
        ))}
        <Swatch
          label={tr("自定义")}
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
        <Switch label={tr("在月历上标出")} sub={tr("带它的事项截止的那天，日期下面写上标签名")} on={!!style?.mark} onChange={(on) => restyle(undefined, on)} />
        <Switch label={tr("倒数日")} sub={tr("截止显示剩余天数")} on={!!style?.countdown} onChange={(on) => restyle(undefined, undefined, on)} />
      </div>
      <div className="group tag-delete">
        <button className="row danger" onClick={() => void remove()}>
          <div className="row-inner">{tr("删除标签")}</div>
        </button>
      </div>
    </Modal>
  );
}

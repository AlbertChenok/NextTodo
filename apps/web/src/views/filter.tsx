// What “接下来” and the calendar list, by folder and by tag (docs/ui/next.md#接下来的筛选,
// docs/design/tags.md#筛选): the button in their title rows, its panel, and the filters kept to switch to.

import { ChevronRight, ListFilter, Pencil, Plus, Search } from "lucide-react";
import { Fragment, type ReactNode, useId, useState } from "react";
import type { Filter } from "../api/types/Filter";
import type { FolderId } from "../api/types/FolderId";
import type { Tag } from "../api/types/Tag";
import type { TagGroup } from "../api/types/TagGroup";
import { grouped } from "../domain/tags";
import { checkFilterName } from "../domain/text";
import { type FilterPage, MAX_FILTERS, type NextFilter, filterName, filterParts, narrows, sameFilter, savedFilter, setFilter, useFilter } from "../next-filter";
import { usePrefs, useSetPrefs, useView } from "../session";
import { Box } from "../ui/controls";
import { Modal, Tip, useFeedback } from "../ui/feedback";
import { Fold, FoldTitle } from "../ui/fold";
import { Icon } from "../ui/icons";
import { type FilterGroup, setGroupClosed, useClosedGroups } from "./closed-groups";
import { FolderCheckRows, folderGroups } from "./pickers";
import { TagDot, useTagColor, useTags } from "./tags";
import { tr } from "../i18n";

/** More tags than this, the panel can search them. */
const SEARCHED = 12;

/** The button of `page`'s filter: an icon while it lets everything through, else a pill naming what it
 * picks; `bare`, as the phone's calendar has it, an icon on the pill's tint while it filters. `small`
 * among the calendar's small buttons. */
export function FilterButton({ page, bare = false, small = false }: { page: FilterPage; bare?: boolean; small?: boolean }) {
  const { board } = useView();
  const filter = useFilter(board, page);
  const saved = usePrefs().filters ?? [];
  const [open, setOpen] = useState(false);
  const on = narrows(filter);
  return (
    <>
      <Tip label={on ? tr("筛选：{{v1}}", { v1: filterParts(board, filter).join(tr("、")) }) : tr("筛选")}>
        <button className={on && !bare ? "next-filter" : `icon-btn${small ? " sm" : ""}${on ? " filtering" : ""}`} aria-haspopup="dialog" onClick={() => setOpen(true)}>
          <Icon of={ListFilter} size={on || small ? 18 : undefined} />
          {on && !bare && <span>{filterName(board, filter, saved)}</span>}
        </button>
      </Tip>
      {open && <FilterPanel filter={filter} set={(to) => setFilter(board.me, page, to)} saving onClose={() => setOpen(false)} />}
    </>
  );
}

/** `filter` kept as `name`. */
const asKept = (name: string, { folders, tags }: NextFilter): Filter => ({
  name,
  ...(!folders.includes(null) && { folders: folders.filter((f) => f !== null) }),
  ...(tags.length > 0 && { tags }),
});

/** The panel picking `filter`'s folders and tags, each change `set`; with the filters kept to switch to,
 * and to keep it as one, when `saving`. */
export function FilterPanel({ filter, set, saving = false, onClose }: { filter: NextFilter; set(to: Partial<NextFilter>): void; saving?: boolean; onClose(): void }) {
  const { board } = useView();
  const prefs = usePrefs();
  const saved = saving ? (prefs.filters ?? []) : [];
  const setPrefs = useSetPrefs();
  const { prompt, snack } = useFeedback();
  const tags = useTags();
  const styles = prefs.tag_styles ?? [];
  const color = useTagColor();
  const [query, setQuery] = useState("");
  // No folder ticked is a step on the way to ticking some once the root is unticked; closed so, it is
  // all of them again.
  const [none, setNone] = useState(false);
  const [editing, setEditing] = useState(false);
  const pickFolders = (to: (FolderId | null)[]) => {
    setNone(!to.length);
    if (to.length) set({ folders: to });
  };
  const close = () => {
    if (none) set({ folders: [null] });
    onClose();
  };
  const go = (to: NextFilter) => {
    setNone(false);
    set(to);
  };
  const kept = saved.find((f) => sameFilter(savedFilter(board, f), filter));
  const save = async () => {
    if (saved.length >= MAX_FILTERS) return snack(tr("最多保存 {{MAX_FILTERS}} 个筛选", { MAX_FILTERS }));
    const name = await prompt({
      title: tr("保存筛选"),
      label: tr("名字"),
      value: filterName(board, filter, []),
      ok: tr("保存"),
      check: (s) => {
        const c = checkFilterName(s);
        return c.ok && saved.some((f) => f.name === c.value) ? { ok: false, error: tr("已有同名的筛选") } : c;
      },
    });
    if (name !== null) setPrefs({ filters: [...saved, asKept(name, filter)] });
  };
  if (editing) return <KeptFilters onBack={() => setEditing(false)} onClose={close} />;

  // By group and in order; those ticked that no task has now are listed too, last; unticked, they go.
  const uses = new Map(tags.map((u) => [u.name, u.all]));
  const groups = grouped(tags, styles).map(([g, list]): [TagGroup | null, Tag[]] => [g, list.map((u) => u.name)]);
  const gone = filter.tags.filter((g) => !uses.has(g));
  if (gone.length) groups[groups.length - 1][1].push(...gone);
  const listed = groups.flatMap(([, names]) => names);
  const titled = groups.length > 1;
  const typed = query.trim().replace(/^#/, "").toLowerCase();
  const shown = listed.filter((g) => g.toLowerCase().includes(typed));
  const tick = (g: Tag) => set({ tags: filter.tags.includes(g) ? filter.tags.filter((x) => x !== g) : [...filter.tags, g] });
  // A group's name ticks all of it, or, all ticked, none.
  const tickAll = (names: Tag[]) =>
    set({ tags: names.every((g) => filter.tags.includes(g)) ? filter.tags.filter((g) => !names.includes(g)) : [...filter.tags, ...names.filter((g) => !filter.tags.includes(g))] });
  const tagRow = (g: Tag) => (
    <button key={g} className="row" role="checkbox" aria-checked={filter.tags.includes(g)} onClick={() => tick(g)}>
      <div className="row-inner">
        <TagDot hex={color(g)} />
        <span className="folder-main">
          <span>#{g}</span>
          {!uses.get(g) && <span className="folder-sub">{tr("暂无事项")}</span>}
        </span>
        <Box checked={filter.tags.includes(g)} />
      </div>
    </button>
  );
  const chosen = none ? [] : filter.folders;
  const { mine, theirs } = folderGroups(board);
  return (
    <Modal title={tr("筛选")} onClose={close}>
      <div className="kept-filters">
        <div className="kept-scroll">
          <button className={`chip${narrows(filter) || none ? "" : " on"}`} onClick={() => go({ folders: [null], tags: [] })}>
            {tr("全部")}
          </button>
          {saved.map((f) => (
            <button key={f.name} className={`chip${f === kept && !none ? " on" : ""}`} onClick={() => go(savedFilter(board, f))}>
              {f.name}
            </button>
          ))}
        </div>
        {saving && narrows(filter) && !kept && !none && (
          <button className="chip" onClick={() => void save()}>
            <Icon of={Plus} size={16} />
            {tr("保存")}
          </button>
        )}
        {saved.length > 0 && (
          <button className="chip" onClick={() => setEditing(true)}>
            <Icon of={Pencil} size={16} />
            {tr("编辑")}
          </button>
        )}
      </div>
      {listed.length > 0 && (
        <FilterSection group="tags" label={tr("标签")} ticked={filter.tags.length}>
          {listed.length > SEARCHED && (
            <label className="search">
              <Icon of={Search} size={18} />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("搜索标签")} autoComplete="off" />
            </label>
          )}
          {typed && shown.length > 0 ? (
            <div className="group tag-rows">{shown.map(tagRow)}</div>
          ) : !typed ? (
            <div className="group tag-rows">
              {groups.map(
                ([group, names]) =>
                  names.length > 0 && (
                    <Fragment key={group ?? ""}>
                      {titled && (
                        <button className="row tag-group-row" onClick={() => tickAll(names)}>
                          <div className="row-inner">{group ?? tr("未分组")}</div>
                        </button>
                      )}
                      {names.map(tagRow)}
                    </Fragment>
                  ),
              )}
            </div>
          ) : (
            <p className="empty">{tr("没有名字包含“{{v1}}”的标签。", { v1: query.trim() })}</p>
          )}
        </FilterSection>
      )}
      {/* The root ticked is no folder picked: all of them. */}
      <FilterSection group="folders" label={tr("文件夹")} ticked={chosen.filter((f) => f !== null && mine.includes(f)).length}>
        <FolderCheckRows folders={mine} chosen={chosen} onChange={pickFolders} />
      </FilterSection>
      {theirs.length > 0 && (
        <FilterSection group="shared" label={tr("共享给我")} ticked={chosen.filter((f) => f !== null && theirs.includes(f)).length}>
          <FolderCheckRows folders={theirs} chosen={chosen} onChange={pickFolders} />
        </FilterSection>
      )}
    </Modal>
  );
}

/** A group of the panel, under a title that folds it away and back, as “接下来”'s groups; folded, the
 * title says how many in it are ticked. */
function FilterSection({ group, label, ticked, children }: { group: FilterGroup; label: string; ticked: number; children: ReactNode }) {
  const { board } = useView();
  const open = !useClosedGroups(board.me).has(group);
  return (
    <section>
      <FoldTitle label={label} open={open} folded={ticked ? tr("已选 {{count}} 项", { count: ticked }) : undefined} onToggle={() => setGroupClosed(board.me, group, open)} />
      <Fold open={open}>{children}</Fold>
    </section>
  );
}

/** The kept filters, a row each to rename or delete it. */
function KeptFilters({ onBack, onClose }: { onBack(): void; onClose(): void }) {
  const { board } = useView();
  const saved = usePrefs().filters ?? [];
  const [editing, setEditing] = useState<string | null>(null);
  if (editing !== null) return <KeptFilter name={editing} onBack={() => setEditing(null)} onClose={onClose} />;
  return (
    <Modal
      title={tr("保存的筛选")}
      onBack={onBack}
      onClose={onClose}
      footer={
        <button className="filled-btn" onClick={onBack}>
          {tr("完成")}
        </button>
      }
    >
      {saved.length > 0 ? (
        <div className="group">
          {saved.map((f) => (
            <button key={f.name} className="row" onClick={() => setEditing(f.name)}>
              <div className="row-inner">
                <span className="folder-main">
                  <span>{f.name}</span>
                  <span className="folder-sub">{filterParts(board, savedFilter(board, f)).join(tr("、")) || tr("全部")}</span>
                </span>
                <span className="chev">
                  <Icon of={ChevronRight} size={18} />
                </span>
              </div>
            </button>
          ))}
        </div>
      ) : (
        <p className="empty">{tr("没有保存的筛选。")}</p>
      )}
    </Modal>
  );
}

/** Kept filter `name`, renamed or deleted; gone meanwhile, on another device say, it says so. */
function KeptFilter({ name, onBack, onClose }: { name: string; onBack(): void; onClose(): void }) {
  const saved = usePrefs().filters ?? [];
  const setPrefs = useSetPrefs();
  const [text, setText] = useState(name);
  const [error, setError] = useState("");
  const put = (to: Filter[]) => setPrefs({ filters: to }) && onBack();
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!saved.some((f) => f.name === name)) return setError(tr("这个筛选已被删除"));
    const c = checkFilterName(text);
    if (!c.ok) return setError(c.error);
    if (c.value !== name && saved.some((f) => f.name === c.value)) return setError(tr("已有同名的筛选"));
    put(saved.map((f) => (f.name === name ? { ...f, name: c.value } : f)));
  };
  const form = useId();
  return (
    <Modal
      title={tr("编辑筛选")}
      onBack={onBack}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="text-btn danger-text" onClick={() => put(saved.filter((f) => f.name !== name))}>
            {tr("删除")}
          </button>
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
        <label className={`field${error ? " error" : ""}`}>
          {tr("名字")}
          <input value={text} aria-invalid={error ? true : undefined} onChange={(e) => (setText(e.target.value), setError(""))} />
          {error && (
            <span className="hint error-text" role="alert">
              {error}
            </span>
          )}
        </label>
      </form>
    </Modal>
  );
}

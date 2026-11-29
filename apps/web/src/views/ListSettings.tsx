// How lists behave (docs/ui/settings.md): done tasks kept, where quick add puts tasks, what swiping a task
// does, and the keys that send.

import { useState } from "react";
import { phoneApp } from "../api/http";
import type { FolderId } from "../api/types/FolderId";
import { usePrefs, useSetPrefs, useView } from "../session";
import { Action, Seg, Stepper } from "../ui/controls";
import { useMedia } from "../ui/hooks";
import { useEnterSends } from "../ui/keys";
import { fixedAddTo, pickAddTo, unpickAddTo, useAddTo } from "./add-to";
import { FolderPicker } from "./pickers";
import { type SwipeAction, useSwipeAction } from "./rows";

/** How the lists keep what is done, where quick add puts a task, what swiping a task does where there is
 * touch, and which keys send AI organizing's text. */
export function Lists() {
  const keepDone = usePrefs().keep_done ?? 0;
  const setPrefs = useSetPrefs();
  const touch = useMedia("(any-pointer: coarse)");
  return (
    <>
      <h2 className="group-title">已完成的事项</h2>
      <div className="group settings">
        <div className="row">
          <div className="row-inner">
            <span className="folder-main">
              <span>保留最近完成的</span>
              <span className="folder-sub full">在文件夹里划掉后留在原处，更早的收进“已完成”</span>
            </span>
            <Stepper label="保留最近完成的事项数" value={keepDone} min={0} max={20} onChange={(n) => setPrefs({ keep_done: n })} />
          </div>
        </div>
      </div>
      <h2 className="group-title">快速添加</h2>
      <AddTo />
      {touch && <Swipes />}
      {!phoneApp && <SendKeys />}
    </>
  );
}

/** What swiping a task row to the left and to the right does, on this device (docs/ui.md#交互细节). */
function Swipes() {
  return (
    <>
      <h2 className="group-title">滑动事项</h2>
      <div className="group">
        <SwipeRow side="left" name="左滑" />
        <SwipeRow side="right" name="右滑" />
      </div>
      <p className="group-note">在列表里左右滑过事项时做什么，默认都不用，免得误触。</p>
    </>
  );
}

function SwipeRow({ side, name }: { side: "left" | "right"; name: string }) {
  const [action, setAction] = useSwipeAction(side);
  return (
    <div className="row">
      <div className="row-inner controls">
        {name}
        <span className="row-value">
          <Seg<SwipeAction | "none">
            small
            label={`${name}事项`}
            items={[
              ["none", "不用"],
              ["done", "完成"],
              ["delete", "删除"],
            ]}
            value={action ?? "none"}
            onChange={(to) => setAction(to === "none" ? null : to)}
          />
        </span>
      </div>
    </div>
  );
}

/** Which keys send AI organizing's text, of many lines (docs/ui/settings.md). */
function SendKeys() {
  const [enterSends, setEnterSends] = useEnterSends();
  const mod = /Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘ + Enter" : "Ctrl + Enter";
  return (
    <>
      <h2 className="group-title">AI 整理</h2>
      <div className="group">
        <div className="row">
          <div className="row-inner controls">
            发送键
            <span className="row-value">
              <Seg<"mod" | "enter">
                small
                label="AI 整理的发送键"
                items={[
                  ["mod", mod],
                  ["enter", "Enter"],
                ]}
                value={enterSends ? "enter" : "mod"}
                onChange={(to) => setEnterSends(to === "enter")}
              />
            </span>
          </div>
        </div>
      </div>
      <p className="group-note">{enterSends ? "Enter 发送，Shift + Enter 换行" : `Enter 换行，${mod} 发送`}</p>
    </>
  );
}

/** What a fixed folder for quick add shows as once deleted or no longer shared. */
const GONE = "已不在";

/** Which folder quick add puts a task in, outside a folder (docs/ui.md#其他). Fixing one picks it
 * first: without a pick, it stays as it was. */
function AddTo() {
  const { board } = useView();
  const fixed = fixedAddTo(board);
  const shown = useAddTo(board);
  const [picking, setPicking] = useState(false);
  const gone = fixed !== undefined && !board.hasFolder(fixed);
  const setPrefs = useSetPrefs();
  const fix = (f: FolderId | null) => {
    unpickAddTo(board.me);
    setPrefs({ add_to: { folder: f } });
  };
  // The bars go on from the folder last picked as if it were the one they show now, so that they stay
  // as they are; unless that is their own default.
  const unfix = () => {
    if (shown !== undefined) pickAddTo(board.me, shown);
    setPrefs({ add_to: null });
  };
  return (
    <>
      <div className="group">
        <div className="row">
          <div className="row-inner controls">
            添加到
            <span className="row-value">
              <Seg<"last" | "fixed">
                small
                label="快速添加到"
                items={[
                  ["last", "上次选的"],
                  ["fixed", "固定的"],
                ]}
                value={fixed === undefined ? "last" : "fixed"}
                onChange={(to) => (to === "last" ? unfix() : setPicking(true))}
              />
            </span>
          </div>
        </div>
        {fixed !== undefined && <Action label="文件夹" value={gone ? GONE : board.folderName(fixed)} onClick={() => setPicking(true)} />}
      </div>
      <p className="group-note">
        {fixed === undefined
          ? "“接下来”和日历的快速添加栏使用上次选择的文件夹。"
          : gone
            ? "该文件夹已删除或不再共享，恢复前改用默认位置，也可另选一个。"
            : "“接下来”和日历的快速添加栏总是使用该文件夹，在栏中临时选择的只用一次。"}
      </p>
      {picking && <FolderPicker mode="add" current={fixed} onPick={fix} onClose={() => setPicking(false)} />}
    </>
  );
}

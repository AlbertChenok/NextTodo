// How lists behave (docs/ui/settings.md): done tasks kept and the sound of one marked done, where quick add puts tasks and where new ones go
// in a list, whether changes come with a snackbar to undo them, what swiping a task does, and the keys
// that send.

import { useState } from "react";
import { phoneApp } from "../api/http";
import type { FolderId } from "../api/types/FolderId";
import type { NewTasks } from "../api/types/NewTasks";
import { keep, useKept } from "../kept";
import { usePrefs, useSetPrefs, useView } from "../session";
import { Action, Seg, Select, Stepper, Switch } from "../ui/controls";
import { DONE_SOUND, isSound, play, type Sound } from "../ui/sounds";
import { UNDO_SNACKS } from "../ui/feedback";
import { useMedia } from "../ui/hooks";
import { useEnterSends } from "../ui/keys";
import { fixedAddTo, pickAddTo, unpickAddTo, useAddTo } from "./add-to";
import { FolderPicker } from "./pickers";
import { type SwipeAction, useSwipeAction } from "./rows";
import { tr } from "../i18n";

/** How the lists keep what is done and what one marked done sounds like, where quick add puts a task and where new tasks go in a list, whether
 * changes come with a snackbar to undo them, what swiping a task does where there is touch, and which keys
 * send AI organizing's text. */
export function Lists() {
  const prefs = usePrefs();
  const keepDone = prefs.keep_done ?? 0;
  const [undoSnacks, keepUndoSnacks] = useKept(UNDO_SNACKS);
  const [sound] = useKept(DONE_SOUND);
  const setPrefs = useSetPrefs();
  const touch = useMedia("(any-pointer: coarse)");
  return (
    <>
      <h2 className="group-title">{tr("已完成的事项")}</h2>
      <div className="group settings">
        <div className="row">
          <div className="row-inner">
            <span className="folder-main">
              <span>{tr("保留最近完成的")}</span>
              <span className="folder-sub full">{tr("在文件夹里划掉后留在原处，更早的收进“已完成”")}</span>
            </span>
            <Stepper label={tr("保留最近完成的事项数")} value={keepDone} min={0} max={20} onChange={(n) => setPrefs({ keep_done: n })} />
          </div>
        </div>
        <Select<Sound | "off">
          look="row"
          label={tr("完成音效")}
          items={[
            ["off", tr("关")],
            ["ding", tr("叮")],
            ["crisp", tr("清脆")],
            ["drop", tr("水滴")],
            ["wood", tr("木块")],
            ["bubble", tr("气泡")],
            ["chord", tr("和弦")],
          ]}
          value={isSound(sound) ? sound : "off"}
          onChange={(s) => {
            keep(DONE_SOUND, s === "off" ? null : s);
            if (s !== "off") play(s);
          }}
        />
      </div>
      <h2 className="group-title">{tr("快速添加")}</h2>
      <AddTo />
      <h2 className="group-title">{tr("新事项")}</h2>
      <div className="group">
        <div className="row">
          <div className="row-inner controls">
            {tr("位置")}
            <span className="row-value">
              <Seg<NewTasks>
                small
                label={tr("新事项的位置")}
                items={[
                  ["top", tr("最前")],
                  ["bottom", tr("最后")],
                ]}
                value={prefs.new_tasks ?? "top"}
                onChange={(to) => setPrefs({ new_tasks: to })}
              />
            </span>
          </div>
        </div>
      </div>
      <h2 className="group-title">{tr("撤销")}</h2>
      <div className="group">
        <Switch label={tr("提示条")} sub={tr("关闭后，可在“改动记录”中撤销")} on={undoSnacks !== "off"} onChange={(on) => keepUndoSnacks(on ? "on" : "off")} />
      </div>
      {touch && <Swipes />}
      {!phoneApp && <SendKeys />}
    </>
  );
}

/** What swiping a task row to the left and to the right does, on this device (docs/ui.md#交互细节). */
function Swipes() {
  return (
    <>
      <h2 className="group-title">{tr("滑动事项")}</h2>
      <div className="group">
        <SwipeRow side="left" name={tr("左滑")} />
        <SwipeRow side="right" name={tr("右滑")} />
      </div>
      <p className="group-note">{tr("在列表里左右滑过事项时做什么，默认都不用，免得误触。")}</p>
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
            label={tr("{{name}}事项", { name })}
            items={[
              ["none", tr("不用")],
              ["done", tr("完成")],
              ["delete", tr("删除")],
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
      <h2 className="group-title">{tr("AI 整理")}</h2>
      <div className="group">
        <div className="row">
          <div className="row-inner controls">
            {tr("发送键")}
            <span className="row-value">
              <Seg<"mod" | "enter">
                small
                label={tr("AI 整理的发送键")}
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
      <p className="group-note">{enterSends ? tr("Enter 发送，Shift + Enter 换行") : tr("Enter 换行，{{mod}} 发送", { mod })}</p>
    </>
  );
}

/** What a fixed folder for quick add shows as once deleted or no longer shared. */
const GONE = tr("已不在");

/** Which folder quick add puts a task in, outside a folder (docs/ui.md#其他). Fixing one picks it
 * first: without a pick, it stays as it was. */
function AddTo() {
  const { board } = useView();
  const fixed = fixedAddTo(board);
  const shown = { next: useAddTo(board, "next"), calendar: useAddTo(board, "calendar") };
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
    for (const page of ["next", "calendar"] as const) {
      const f = shown[page];
      if (f !== undefined) pickAddTo(board.me, page, f);
    }
    setPrefs({ add_to: null });
  };
  return (
    <>
      <div className="group">
        <div className="row">
          <div className="row-inner controls">
            {tr("添加到")}
            <span className="row-value">
              <Seg<"last" | "fixed">
                small
                label={tr("快速添加到")}
                items={[
                  ["last", tr("上次选的")],
                  ["fixed", tr("固定的")],
                ]}
                value={fixed === undefined ? "last" : "fixed"}
                onChange={(to) => (to === "last" ? unfix() : setPicking(true))}
              />
            </span>
          </div>
        </div>
        {fixed !== undefined && <Action label={tr("文件夹", { context: "single" })} value={gone ? GONE : board.folderName(fixed)} onClick={() => setPicking(true)} />}
      </div>
      <p className="group-note">
        {fixed === undefined
          ? tr("“接下来”和日历的快速添加栏各自使用上次选择的文件夹。")
          : gone
            ? tr("该文件夹已删除或不再共享，恢复前改用默认位置，也可另选一个。")
            : tr("“接下来”和日历的快速添加栏总是使用该文件夹，在栏中临时选择的只用一次。")}
      </p>
      {picking && <FolderPicker mode="add" current={fixed} onPick={fix} onClose={() => setPicking(false)} />}
    </>
  );
}

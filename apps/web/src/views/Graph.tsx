// The graph view of a folder: tasks laid out by ELK, dependencies as curves. React Flow pans and
// zooms; picking a task highlights the chain through it; 连线 links two tasks; tapping a dependency
// offers to delete it. The folder's quick add bar adds to it there too. None of that changing where the
// folder is shared with the user only to view.

import {
  Background,
  BackgroundVariant,
  BaseEdge,
  type Edge as FlowEdge,
  type EdgeProps,
  Handle,
  type Node,
  type NodeHandle,
  type NodeProps,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from "@xyflow/react";
import "./graph.css";
import { CalendarClock, Check as CheckIcon, Clock, Folder as FolderIcon, Link } from "lucide-react";
import { type CSSProperties, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { FolderId } from "../api/types/FolderId";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import { dueAfterLabel, dueLabel, startLabel, upperFirst } from "../domain/dates";
import { type Edge, lineage, scene } from "../domain/graph";
import { useCountdown, useView } from "../session";
import { useBack } from "../ui/back";
import { useFeedback, useFloor } from "../ui/feedback";
import { Icon, Inbound } from "../ui/icons";
import { blockTint } from "../ui/tint";
import { useTaskActions } from "./actions";
import { useTaskColor } from "./folder-look";
import { useBatch } from "./batch";
import { type Layout, type Size, edgeKey, layout, widest } from "./graph-layout";
import { QuickAdd } from "./quick-add";
import { useMarking, useMarks } from "./marks";
import { useSelection, useShowing } from "./nav";
import { dueClass } from "./rows";
import { Avatars } from "./share";
import { tr } from "../i18n";

const NODE_HEIGHT = 60;
/** How far the first view may zoom out to show everything, while titles stay readable. */
const MIN_START_ZOOM = 0.8;

type TaskNode = Node<{ task: Task; className: string; style?: CSSProperties; folder?: string; meta?: ReactNode; people?: ReactNode; onClick(): void }, "task">;
type DepEdge = FlowEdge<{ d: string; marker: string }, "dep">;

const nodeTypes = { task: TaskNodeView };
const edgeTypes = { dep: DepEdgeView };

export default function Graph(props: { folder: FolderId | null; across: boolean; now: Date }) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}

function Canvas({ folder, across, now }: { folder: FolderId | null; across: boolean; now: Date }) {
  const { board } = useView();
  const { flash } = useMarks();
  const marking = useMarking();
  const [showing, revealed] = useShowing(folder);
  const batch = useBatch();
  const actions = useTaskActions();
  const color = useTaskColor();
  const countdown = useCountdown();
  const { selected } = useSelection();
  const { confirm } = useFeedback();
  const flow = useReactFlow();
  const viewing = !board.editable(folder);
  const wrap = useRef<HTMLDivElement>(null);
  const placed = useRef(false);
  const [done, setDone] = useState(false);
  // A completed task to show is shown with the others.
  if (showing && showing.done_at !== null && !done) setDone(true);
  const [sub, setSub] = useState(false);
  const [picked, setPicked] = useState<TaskId | null>(null);
  const [connect, setConnect] = useState<{ from: TaskId | null } | null>(null);
  // Linking stops if the folder is shared with the user only to view from now on.
  if (viewing && connect) setConnect(null);
  useBack("panel", connect ? () => setConnect(null) : null);
  // Esc too, on desktops, once no dialog or menu takes it, nor a field such as the title being edited.
  const linking = connect !== null;
  useEffect(() => {
    if (!linking) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && !(e.target as Element).closest("input, textarea") && setConnect(null);
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [linking]);

  const s = useMemo(() => scene(board, folder, { done, sub }), [board, folder, done, sub]);
  const ids = s.tasks.map((t) => t.id).sort();
  const sorted = [...s.edges].sort((a, b) => (edgeKey(a) < edgeKey(b) ? -1 : 1));
  const n = widest(ids, sorted);
  const node: Size = { width: across ? 184 : Math.floor(Math.max(104, Math.min(146, (innerWidth - 48 - (n - 1) * 12) / n))), height: NODE_HEIGHT };

  // Lay out again only when the shape changes, not when a title, a status or the list order does.
  const shape = JSON.stringify([ids, sorted, node]);
  const [laid, setLaid] = useState<Layout | null>(null);
  useEffect(() => {
    let current = true;
    const [ids, edges, node] = JSON.parse(shape) as [TaskId[], Edge[], Size];
    void layout(ids, edges, node, across).then((l) => {
      if (!current) return;
      if (!placed.current && ids.length) {
        // Start at full size, or a little smaller if then it all fits; centred if it fits, from the
        // first tasks if not.
        placed.current = true;
        const { clientWidth: w, clientHeight: h } = wrap.current!;
        const zoom = Math.max(MIN_START_ZOOM, Math.min(1, w / l.width, h / l.height));
        void flow.setViewport({ x: Math.max(0, (w - l.width * zoom) / 2), y: Math.max(0, (h - l.height * zoom) / 2), zoom });
      }
      setLaid(l);
    });
    return () => {
      current = false;
    };
  }, [shape, across, flow]);

  // A task just added with the bar, and one to show: once a layout has it, it flashes and, out of
  // view, is brought into it, clear of what floats over the bottom of the graph on phones: the bar and
  // 连线, and the snackbar saying it was added, which in a short view (the keyboard up) is over the
  // middle. Gone from the graph before then, turned down say, it is let go.
  const added = useRef<TaskId | null>(null);
  const show = showing?.id;
  const bottom = useRef<HTMLDivElement>(null);
  useFloor(bottom, !across && !viewing);
  useEffect(() => {
    /** Whether `id` is done with: shown, or gone. */
    const bring = (id: TaskId) => {
      if (!s.tasks.some((t) => t.id === id)) return true;
      const at = laid?.at.get(id);
      if (!at) return false;
      marking.flash([id]);
      const { x, y, zoom } = flow.getViewport();
      const el = wrap.current!;
      const box = el.getBoundingClientRect();
      const over = bottom.current && [bottom.current, document.querySelector(".snackbar")].flatMap((e) => (e ? [e.getBoundingClientRect().top] : []));
      const covered = over ? Math.max(0, box.bottom - Math.min(...over)) * (el.clientHeight / box.height) : 0;
      const [w, h] = [el.clientWidth, el.clientHeight - covered];
      const { width, height } = laid!.node;
      const [left, top] = [at.x * zoom + x, at.y * zoom + y];
      // At the same zoom all the way, not out and back in as a long move would.
      if (left < 0 || top < 0 || left + width * zoom > w || top + height * zoom > h)
        void flow.setViewport({ x: w / 2 - (at.x + width / 2) * zoom, y: h / 2 - (at.y + height / 2) * zoom, zoom }, { duration: 300, interpolate: "linear" });
      return true;
    };
    if (added.current && bring(added.current)) added.current = null;
    if (show && bring(show)) revealed();
  }, [s, laid, flow, marking, show, revealed]);

  const hl = picked && s.tasks.some((t) => t.id === picked) ? picked : null;
  const chain = hl ? lineage(s.edges, hl) : null;
  const inChain = (id: TaskId) => !chain || id === hl || chain.up.has(id) || chain.down.has(id);
  const onSide = (side: Set<TaskId>, id: TaskId) => id === hl || side.has(id);
  const lit = ([a, b]: Edge) => !!chain && ((onSide(chain.up, a) && onSide(chain.up, b)) || (onSide(chain.down, a) && onSide(chain.down, b)));

  // The task picked first when linking, as long as it is still shown.
  const source = connect?.from && s.tasks.some((t) => t.id === connect.from) ? connect.from : null;
  const tap = (t: Task) => {
    if (!connect) {
      // Tapping the open task again closes it, and the highlight goes with it.
      setPicked(selected === t.id ? null : t.id);
      actions.open(t);
    } else if (!source) {
      setConnect({ from: t.id });
    } else {
      // Linking goes on with the next pair, until 完成; the first picked again was a slip.
      if (source !== t.id) actions.link(source, t.id);
      setConnect({ from: null });
    }
  };
  const unlink = async (before: TaskId, after: TaskId) => {
    const [a, b] = [board.task(before)!, board.task(after)!];
    if (await confirm({ title: tr("删除此依赖？"), body: tr("删除后，“{{title}}”无需再等待“{{title2}}”完成。", { title: b.title, title2: a.title }), ok: tr("删除"), danger: true })) actions.unlink(before, after);
  };

  // Sizes and handles given up front, so that the drawing doesn't wait for React Flow to measure
  // the new node objects every render. Where the handles sit doesn't matter: the paths come from ELK.
  const handles: NodeHandle[] = [
    { type: "target", position: Position.Top, x: 0, y: 0 },
    { type: "source", position: Position.Bottom, x: 0, y: 0 },
  ];
  const nodes: TaskNode[] = [];
  // Until a new layout is ready, tasks it doesn't have yet wait, and the rest keep their places and size.
  for (const t of s.tasks) {
    const at = laid?.at.get(t.id);
    if (!at) continue;
    const outside = s.outside.has(t.id);
    const status = board.status(t);
    // One line fits: first the start date waited for, which no edge shows (and the due date after it
    // can't be overdue yet), then the due date, then the prerequisites waited on. Tasks from elsewhere
    // show their folder instead.
    let meta: ReactNode;
    if (!outside && status === "waiting" && board.notStarted(t)) {
      meta = (
        <span className="n-meta">
          <Icon of={CalendarClock} size={12} />
          {upperFirst(startLabel(t.start!, t.start_time, now))}
        </span>
      );
    } else if (!outside && t.due) {
      meta = (
        <span className={`n-meta ${dueClass(t, now)}`}>
          <Icon of={Clock} size={12} />
          {upperFirst(dueLabel(t.due, now, countdown(t) && status !== "done" && status !== "dropped"))}
        </span>
      );
    } else if (!outside && t.due_after) {
      meta = (
        <span className="n-meta">
          <Icon of={Clock} size={12} />
          {dueAfterLabel(t.due_after)}
        </span>
      );
    } else if (!outside && status === "waiting") {
      meta = (
        <span className="n-meta">
          <Icon of={Inbound} size={12} />{tr("等 {{count}} 项", { count: board.waitingOn(t) })}
        </span>
      );
    }
    // Who is to do it, at the end of that line.
    const people = !outside && t.assignees.length > 0 && <Avatars board={board} ids={t.assignees} size={16} max={2} />;
    const className = ["node", outside ? "ghost" : status, (meta || outside || people) && "has-meta", t.id === hl && "sel", !inChain(t.id) && "dim", source === t.id && "source", flash.has(t.id) && "unlocked"]
      .filter(Boolean)
      .join(" ");
    const folder = outside ? board.folderName(t.folder_id) : undefined;
    const look = blockTint(className, outside ? null : color(t));
    nodes.push({ id: t.id, type: "task", position: at, ...laid!.node, handles, data: { task: t, ...look, folder, meta, people, onClick: () => tap(t) } });
  }
  const edges: DepEdge[] = s.edges.flatMap((e) => {
    const d = laid?.paths.get(edgeKey(e));
    if (!d) return [];
    const on = lit(e);
    return [{ id: edgeKey(e), source: e[0], target: e[1], type: "dep", className: on ? "hl" : chain ? "dim" : undefined, data: { d, marker: on ? "url(#arrow-hl)" : "url(#arrow)" } }];
  });

  const chip = (on: boolean, set: (on: boolean) => void, label: string) => (
    <button className={`chip${on ? " on" : ""}`} aria-pressed={on} onClick={() => set(!on)}>
      {on && <Icon of={CheckIcon} size={16} />}
      {label}
    </button>
  );
  const toggleConnect = () => {
    setConnect(connect ? null : { from: null });
    setPicked(null);
  };
  const from = source ? board.task(source) : undefined;
  // Put away while linking or choosing, with what was written in it kept.
  const add = !viewing && (
    <QuickAdd
      folder={folder}
      hide={connect !== null || batch.on}
      onSent={(sent) => {
        if (sent.task) added.current = sent.task;
      }}
    />
  );
  return (
    <>
      <div className="graph-area">
        {across && add}
        <div className="graph-tools">
          {chip(done, setDone, tr("显示已完成"))}
          {board.subfolders(folder).length > 0 && chip(sub, setSub, tr("包含子文件夹"))}
          {across && !viewing && (
            <>
              <span className="spacer" />
              <button className={`chip${connect ? " on" : ""}`} onClick={toggleConnect}>
                <Icon of={connect ? CheckIcon : Link} size={16} />
                {connect ? tr("完成") : tr("连线")}
              </button>
            </>
          )}
        </div>
        <div className="graph-wrap" ref={wrap}>
          {connect && (
            <div className="connect-banner" role="status">
              {from ? tr("请点选后续事项，它将排在“{{title}}”之后", { title: from.title }) : tr("请先点选前置事项")}
            </div>
          )}
          <svg className="graph-defs" aria-hidden>
            <defs>
              <marker id="arrow" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M1 1.5L8 5 1 8.5" />
              </marker>
              <marker id="arrow-hl" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M1 1.5L8 5 1 8.5" />
              </marker>
            </defs>
          </svg>
          {s.tasks.length === 0 ? (
            <p className="empty">{tr("此文件夹中暂无待办事项。")}</p>
          ) : (
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            className={viewing ? "viewing" : undefined}
            onEdgeClick={viewing ? undefined : (_, e) => unlink(e.source, e.target)}
            onPaneClick={() => setPicked(null)}
            nodesDraggable={false}
            nodesConnectable={false}
            nodesFocusable={false}
            edgesFocusable={false}
            elementsSelectable={false}
            panOnScroll
            minZoom={0.35}
            maxZoom={2.5}
            proOptions={{ hideAttribution: true }}
          >
            <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} />
          </ReactFlow>
          )}
        </div>
      </div>
      {!across && !viewing && (
        // On phones, above the bar, out of each other's way.
        <div className="graph-bottom" ref={bottom}>
          <button className={`fab${connect ? " on" : ""}`} onClick={toggleConnect}>
            <Icon of={connect ? CheckIcon : Link} />
            {connect ? tr("完成") : tr("连线")}
          </button>
          {add}
        </div>
      )}
    </>
  );
}

function TaskNodeView({ data, width, height }: NodeProps<TaskNode>) {
  return (
    <>
      <Handle type="target" position={Position.Top} isConnectable={false} />
      <button className={data.className} style={{ ...data.style, width, height }} onClick={data.onClick}>
        {data.folder && (
          <span className="n-folder">
            <Icon of={FolderIcon} size={12} />
            {data.folder}
          </span>
        )}
        <span className="n-title">{data.task.title}</span>
        {(data.meta || data.people) && (
          <span className="n-line">
            {data.meta}
            {data.people}
          </span>
        )}
      </button>
      <Handle type="source" position={Position.Bottom} isConnectable={false} />
    </>
  );
}

function DepEdgeView({ data }: EdgeProps<DepEdge>) {
  return <BaseEdge path={data!.d} markerEnd={data!.marker} interactionWidth={18} />;
}

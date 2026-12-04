// Local mode's server on the app page (docs/local/web.md#做法), in a worker: the page's requests and
// sync connection go to it as messages, in place of HTTP and a WebSocket. Only the app page's entry
// (main.ts) makes the worker: the other builds don't carry it.
import { UserError, tr } from "../i18n";
import type { Asked, FromWorker, Reply, Started, ToWorker } from "./messages";

/** A page in another tab has the data (docs/local/web.md#多个标签页); taking it over, `unanswered` when
 * that page did not let go of it in time. */
export class Busy extends Error {
  constructor(readonly unanswered: boolean) {
    super();
  }
}

let make: (() => Worker) | undefined;
let worker: Worker | undefined;
/** Whether the page here has the data. */
let holding = false;
let next = 0;
const sockets = new Map<number, WorkerSocket>();
/** How to turn down each ask not answered yet. */
const unanswered = new Set<(e: Error) => void>();
/** Set once an error in the worker may have stopped its server, a panic say: nothing more is answered. */
let broken: Error | undefined;

const tell = (msg: ToWorker) => worker!.postMessage(msg);

/** Asks the worker for what `msg` says, its buffers in `transfer`; rejects with what to tell the user. */
function ask<M extends ToWorker & { type: keyof Asked }>(msg: M, transfer: Transferable[] = []): Promise<Asked[M["type"]]> {
  const { port1, port2 } = new MessageChannel();
  return new Promise((resolve, reject) => {
    if (broken) return reject(broken);
    unanswered.add(reject);
    port1.onmessage = ({ data }: MessageEvent<Reply<Asked[M["type"]]>>) => {
      unanswered.delete(reject);
      port1.close();
      if ("error" in data) reject(new UserError(data.error));
      else resolve(data.value);
    };
    worker!.postMessage(msg, [port2, ...transfer]);
  });
}

/** Turns down what waits for the worker and ends the sync connections, the page asked to load again:
 * the server may have stopped. */
function fail() {
  broken = new UserError(tr("本机模式无响应，请刷新页面后重试"));
  for (const reject of unanswered) reject(broken);
  unanswered.clear();
  for (const socket of sockets.values()) socket.onclose?.();
  sockets.clear();
}

/** Names and values in turn, as pairs. */
const pairs = (flat: string[]) => flat.flatMap((name, i) => (i % 2 ? [] : [[name, flat[i + 1]] as [string, string]]));

/** What a response has no body with. */
const BODILESS = [101, 103, 204, 205, 304];

const written = new Set<() => void>();

/** Hears of each request answered that may have changed the data outside sync, as the AI notes: any
 * but a GET. */
export function onWritten(listener: () => void): () => void {
  written.add(listener);
  return () => void written.delete(listener);
}

/** How the server's worker is made, by the app page's entry. */
export function attach(maker: () => Worker) {
  make = maker;
  // Asked by the worker of a page taking the data over to let go, the page stops its server and loads
  // again, to say another tab has the data.
  new BroadcastChannel("nexttodo-local").onmessage = () => {
    if (!holding) return;
    worker!.terminate();
    location.reload();
  };
}

/** Starts the server in a new worker, in place of any started before, speaking `language`; to `take`
 * the data over from the page in another tab that has it. Rejects with `Busy`, or with what to tell
 * the user. */
export async function start(language: string, take: boolean): Promise<Started> {
  holding = false;
  worker?.terminate();
  broken = undefined;
  worker = make!();
  worker.onmessage = ({ data: msg }: MessageEvent<FromWorker>) => {
    switch (msg.type) {
      case "said":
        return sockets.get(msg.id)?.onmessage?.({ data: msg.text });
      case "ended":
        sockets.get(msg.id)?.onclose?.();
        sockets.delete(msg.id);
        return;
    }
  };
  // Its script failing to load, or its server, as soon as it starts and after.
  worker.onerror = fail;
  const started = await ask({ type: "start", language, take });
  if (!started) throw new Busy(take);
  holding = true;
  return started;
}

/** `fetch`, from the server in the worker. */
export async function workerFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const signal = init?.signal;
  signal?.throwIfAborted();
  const body = init?.body == null ? undefined : await new Response(init.body).arrayBuffer();
  const headers = [...new Headers(init?.headers).entries()].flat();
  const aborted = new Promise<never>((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason), { once: true }));
  const method = init?.method ?? "GET";
  // Heard of once answered, even if no longer waited for.
  const asked = ask({ type: "request", method, path: String(input), headers, body }, body ? [body] : []).then((answer) => {
    if (method !== "GET") written.forEach((l) => l());
    return answer;
  });
  const answer = await Promise.race([asked, aborted]);
  return new Response(BODILESS.includes(answer.status) ? null : answer.body, { status: answer.status, headers: pairs(answer.headers) });
}

/** A backup of the data (docs/local/web.md#备份和恢复). */
export const backup = () => ask({ type: "backup" });

/** Prepares `backup` to replace the data, for `commitRestore`. */
export const prepareRestore = (backup: ArrayBuffer) => ask({ type: "prepareRestore", backup }, [backup]);

/** Puts the restore prepared in place of the data, from the next start on. */
export const commitRestore = () => ask({ type: "commitRestore" });

/** Whether the page has started the server's worker: since it failed to start, say, whose data is
 * open. */
export const running = () => worker !== undefined;

/** Ends the server, letting go of the data. */
export function stop() {
  holding = false;
  worker?.terminate();
  worker = undefined;
}

/** A sync connection to the server in the worker: what `Socket` uses of a WebSocket. */
export class WorkerSocket {
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  private readonly id = next++;

  constructor() {
    // As a WebSocket's: once whoever made it has set `onopen`, or `onclose`.
    if (broken) {
      queueMicrotask(() => this.onclose?.());
      return;
    }
    sockets.set(this.id, this);
    tell({ type: "connect", id: this.id });
    queueMicrotask(() => this.onopen?.());
  }

  send(text: string) {
    tell({ type: "say", id: this.id, text });
  }

  close() {
    tell({ type: "close", id: this.id });
  }
}

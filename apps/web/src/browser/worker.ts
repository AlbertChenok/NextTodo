// The worker local mode's server runs in on the app page (docs/local/web.md#做法): it holds the data
// while the page that started it is open, and answers its requests and sync connections.
import init, { type Connection, type Server, Storage, speak } from "./wasm/nexttodo_web";
import wasm from "./wasm/nexttodo_web_bg.wasm?url";
import type { Asked, FromWorker, Reply, ToWorker } from "./messages";

/** Who holds it opens the data: a page in one tab at a time (docs/local/web.md#多个标签页). Also where
 * the page that has it is asked to let go (link.ts). */
const LOCK = "nexttodo-local";
/** How long taking the data over waits for the page in another tab to let go of it: one frozen in the
 * background never does. */
const TAKE_MS = 5000;

let storage: Promise<Storage> | undefined;
let server: Server | undefined;
/** The name of the restore prepared, to be committed. */
let prepared: string | undefined;
const connections = new Map<number, Connection>();

const tell = (msg: FromWorker) => self.postMessage(msg);

/** Replies through `port` with what `work` gives, its buffers in `transfer`, or with how it failed:
 * the server throws what to tell the user. */
async function reply<K extends keyof Asked>(port: MessagePort, work: () => Promise<Asked[K]> | Asked[K], transfer: (value: Asked[K]) => Transferable[] = () => []) {
  let answer: Reply<Asked[K]>;
  try {
    answer = { value: await work() };
  } catch (e) {
    answer = { error: e instanceof Error ? e.message : String(e) };
  }
  port.postMessage(answer, "value" in answer ? transfer(answer.value) : []);
  port.close();
}

/** Starts the server on the data, and holds it for as long as the worker runs: if no page in another
 * tab has it, or, to `take` it over, once that page let go of it. */
async function start(port: MessagePort, language: string, take: boolean) {
  const waiting = new AbortController();
  if (take) setTimeout(() => waiting.abort(), TAKE_MS);
  const options: LockOptions = take ? { signal: waiting.signal } : { ifAvailable: true };
  void navigator.locks
    .request(LOCK, options, async (lock) => {
      if (!lock) return reply<"start">(port, () => null);
      await reply<"start">(port, async () => {
        await init({ module_or_path: wasm });
        speak(language);
        storage = Storage.open();
        server = await (await storage).start();
        return { user: server.user, epoch: server.epoch, token: server.token };
      });
      if (server) await new Promise(() => {});
    })
    .catch((e: unknown) => {
      if (!(e instanceof DOMException && e.name === "AbortError")) throw e;
      return reply<"start">(port, () => null);
    });
  if (!take) return;
  // Asked once this request waits in line, which a query answered shows, the page that has the data
  // lets go of it to this one, not to the one it loads again.
  await navigator.locks.query();
  new BroadcastChannel(LOCK).postMessage("take");
}

self.onmessage = ({ data: msg, ports: [port] }: MessageEvent<ToWorker>) => {
  switch (msg.type) {
    case "start":
      return void start(port, msg.language, msg.take);
    case "request":
      return void reply<"request">(
        port,
        async () => {
          const { status, headers, body } = await server!.request(msg.method, msg.path, msg.headers, msg.body && new Uint8Array(msg.body));
          return { status, headers, body: body.slice().buffer };
        },
        (answer) => [answer.body],
      );
    case "backup":
      return void reply<"backup">(port, async () => (await server!.backup()).slice().buffer, (backup) => [backup]);
    case "prepareRestore":
      return void reply<"prepareRestore">(port, async () => {
        // Deleted as this is prepared: should it fail, nothing is to be committed.
        prepared = undefined;
        prepared = (await storage!).prepare_restore(new Uint8Array(msg.backup));
      });
    case "commitRestore":
      return void reply<"commitRestore">(port, async () => (await storage!).commit_restore(prepared!));
    case "connect": {
      const id = msg.id;
      const said = (text: string) => tell({ type: "said", id, text });
      const ended = () => {
        connections.delete(id);
        tell({ type: "ended", id });
      };
      connections.set(id, server!.connect(said, ended));
      return;
    }
    case "say":
      connections.get(msg.id)?.send(msg.text);
      return;
    case "close":
      // Ends it: `ended` says so to the page.
      connections.get(msg.id)?.close();
      return;
  }
};

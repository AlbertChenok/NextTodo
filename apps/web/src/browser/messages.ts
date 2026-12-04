/** What the app page says to the worker of local mode's server (worker.ts), and what it answers.
 * Headers are names and values in turn. */

export interface Started {
  user: string;
  epoch: string;
  token: string;
}

export interface Answer {
  status: number;
  headers: string[];
  body: ArrayBuffer;
}

/** What the page asks the worker for, by the message's type, and what it gets back. Each such message
 * comes with a port to reply through, as a `Reply`. */
export interface Asked {
  /** Null when a page in another tab has the data, or, taking it over, did not let go of it in time
   * (docs/local/web.md#多个标签页). */
  start: Started | null;
  request: Answer;
  backup: ArrayBuffer;
  /** Prepares the backup to replace the data, for `commitRestore` to put in its place. */
  prepareRestore: void;
  commitRestore: void;
}

/** What was asked for, or what to tell the user of how it failed. */
export type Reply<T> = { value: T } | { error: string };

export type ToWorker =
  | { type: "start"; language: string; take: boolean }
  | { type: "request"; method: string; path: string; headers: string[]; body?: ArrayBuffer }
  | { type: "backup" }
  | { type: "prepareRestore"; backup: ArrayBuffer }
  | { type: "commitRestore" }
  | { type: "connect"; id: number }
  | { type: "say"; id: number; text: string }
  | { type: "close"; id: number };

/** Of the sync connections. */
export type FromWorker = { type: "said"; id: number; text: string } | { type: "ended"; id: number };

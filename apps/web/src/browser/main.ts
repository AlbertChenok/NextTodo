// The app page's entry (docs/local/web.md#做法): the app, with local mode's server in a worker.
import "../main";
import { attach } from "./link";
import { watch } from "./place";

attach(() => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }));
void watch();

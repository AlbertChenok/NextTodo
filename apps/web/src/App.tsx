import { useEffect, useState } from "react";
import { webLocal } from "./api/http";
import { watchDevices } from "./devices";
import * as local from "./local";
import { Session } from "./session";
import { Root } from "./ui/Root";
import { forUser } from "./ui/feedback";
import { inPanel } from "./desktop";
import { inCard } from "./mobile";
import { unlock, useLocked, usePrivacyLock } from "./lock";
import { reloadWhenIdle } from "./reload";
import { started, useArrived } from "./updates";
import { LockScreen } from "./views/Lock";
import { CardOut } from "./views/Card";
import { Login, StartFailedPage } from "./views/Login";
import { Main } from "./views/Main";
import { PanelLocked, PanelOut } from "./views/Panel";
import { WebIntro, begun } from "./views/WebLocal";
import { tr } from "./i18n";

type State =
  | { kind: "loading" }
  /** On the app page, before its data is first used (docs/local/web.md#打开). */
  | { kind: "intro" }
  | { kind: "out"; notice?: string }
  /** `taking`: on the app page, the data is in another tab's, and trying again takes it over. */
  | { kind: "failed"; message: string; retry: boolean; settings: boolean; taking: boolean }
  | { kind: "in"; session: Session };

const resume = () => (local.inLocalMode() ? local.resume() : Session.resume());

/** Where opening a session leads. */
const outcome = (opening: Promise<Session | null>): Promise<State> =>
  opening.then(
    (session) => (session ? { kind: "in", session } : { kind: "out" }),
    (e: Error): State => {
      if (e instanceof local.StartFailed) {
        return { kind: "failed", message: e.message, retry: e.reason !== null, settings: e.reason === "blocked", taking: webLocal && e.reason === "locked" };
      }
      // The server started, but its data would not open: the page could not reach it, say. Not the
      // sign-in page, where in local mode there is nothing to sign in to.
      if (local.inLocalMode()) return { kind: "failed", message: forUser(tr("打开本机数据"), e), retry: true, settings: false, taking: false };
      return { kind: "out", notice: forUser(tr("读取登录信息"), e) };
    },
  );

// Started once, outside React, so that development's double effects do not open two sessions.
let resuming: Promise<Session | null> | undefined;

/** What the app shows first: on the app page before its data is first used, the page before it. */
const first = (): State => (!webLocal || begun() ? { kind: "loading" } : { kind: "intro" });

export function App() {
  const [state, setState] = useState(first);
  const lock = usePrivacyLock();
  const locked = useLocked();
  const session = state.kind === "in" ? state.session : null;
  useEffect(() => (session && !inPanel && !inCard ? watchDevices(session) : undefined), [session]);
  // Whatever shows, the sign-in page or the app page's first one too: the parts of the version before
  // are no longer there to load. Tried again as the copy changes, should saving it have failed.
  const arrived = useArrived();
  useEffect(() => {
    if (!arrived) return;
    const store = session?.store;
    const reload = () => void reloadWhenIdle(store);
    reload();
    if (!store) return;
    const stop = store.subscribe(reload);
    return () => void stop();
  }, [arrived, session]);
  // The first page has rendered, the sign-in page or the app: a build being tried works. Should it
  // fail to render, the error boundary takes its place, and this never runs.
  const shown = state.kind !== "loading";
  useEffect(() => {
    if (shown) started();
  }, [shown]);
  useEffect(() => {
    if (!shown) void outcome((resuming ??= resume())).then(setState);
  }, [shown]);

  if (state.kind === "loading") return null;
  if (inPanel && state.kind !== "in") {
    return (
      <Root className="app phone panel">
        <PanelOut failed={state.kind === "failed" ? state.message : undefined} />
      </Root>
    );
  }
  if (inCard && state.kind !== "in") {
    return (
      <Root className="app phone card">
        <CardOut failed={state.kind === "failed" ? state.message : undefined} />
      </Root>
    );
  }
  if (state.kind === "intro") {
    // Not before: the page holds no data while it is shown, for the app installed from it to open.
    return (
      <Root className="app">
        <WebIntro onStart={() => void outcome((resuming ??= resume())).then(setState)} />
      </Root>
    );
  }
  if (state.kind === "failed") {
    return (
      <Root className="app">
        <StartFailedPage
          message={state.message}
          retry={state.retry}
          settings={state.settings}
          taking={state.taking}
          onRetry={() => outcome((resuming = local.resume(true))).then(setState)}
        />
      </Root>
    );
  }
  if (state.kind === "out") {
    return (
      <Root className="app">
        <Login
          notice={state.notice}
          // Who signed in has shown who they are: no PIN after that.
          onSignIn={async (request) => {
            const session = await Session.open(request);
            unlock();
            setState({ kind: "in", session });
          }}
          onLocal={(session) => {
            unlock();
            setState({ kind: "in", session });
          }}
        />
      </Root>
    );
  }
  const { session: open } = state;
  // The session goes on underneath, syncing and handing over reminders. The local user has no password.
  if (lock && locked) {
    const password = !open.user.local;
    return (
      <Root className={inPanel ? "app phone panel" : "app"}>
        {inPanel ? <PanelLocked lock={lock} password={password} /> : <LockScreen lock={lock} password={password} />}
      </Root>
    );
  }
  // Only while still in this session: a sign-out may finish after the user signed in again.
  const signedOut = (notice?: string) => setState((s) => (s.kind === "in" && s.session === open ? { kind: "out", notice } : s));
  return <Main key={open.user.id} session={open} onSignedOut={signedOut} />;
}

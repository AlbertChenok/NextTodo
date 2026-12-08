import { useEffect, useState } from "react";
import { app, phoneApp, webLocal } from "./api/http";
import { watchDevices } from "./devices";
import * as local from "./local";
import { Session } from "./session";
import { Root } from "./ui/Root";
import { forUser } from "./ui/feedback";
import { inPanel } from "./desktop";
import { inCard } from "./mobile";
import { unlock, useLocked, usePrivacyLock } from "./lock";
import { reloadWhenIdle } from "./reload";
import { checkServer, heardFrom, tooOld, tooOldText, useTooOld, watchServer } from "./server-update";
import { started, useArrived } from "./updates";
import { LockScreen } from "./views/Lock";
import { CardOut } from "./views/Card";
import { Login, OldServerPage, StartFailedPage } from "./views/Login";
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
  | { kind: "in"; session: Session }
  /** In an app, a server too old for it, whose data it does not open (docs/design/updates.md). */
  | { kind: "old"; version: string; admin: boolean };

type Old = Extract<State, { kind: "old" }>;

/** Where opening a session leads. */
const outcome = (opening: Promise<Session | Old | null>): Promise<State> =>
  opening.then(
    (opened) => (opened instanceof Session ? { kind: "in", session: opened } : (opened ?? { kind: "out" })),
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

/** The session this device was in last time, unless its server is too old for the app to read. */
async function resumed(): Promise<Session | Old | null> {
  const user = Session.signedIn();
  if (user && !user.local) {
    await heardFrom();
    const old = tooOld();
    if (old) return { kind: "old", version: old, admin: user.is_admin };
  }
  return Session.resume();
}

const resume = () => outcome(local.inLocalMode() ? local.resume() : resumed());

// Started once, outside React, so that development's double effects do not open two sessions.
let resuming: Promise<State> | undefined;

/** What the app shows first: on the app page before its data is first used, the page before it. */
const first = (): State => (!webLocal || begun() ? { kind: "loading" } : { kind: "intro" });

export function App() {
  const [state, setState] = useState(first);
  const lock = usePrivacyLock();
  const locked = useLocked();
  const old = useTooOld();
  const session = state.kind === "in" ? state.session : null;
  // Not the phone apps': phones have a lock screen of their own.
  useEffect(() => (session && !phoneApp && !inPanel && !inCard ? watchDevices(session) : undefined), [session]);
  // Only the main window asks GitHub.
  useEffect(
    () => (session && (session.user.is_admin || app) && !session.user.local ? watchServer(session.user.is_admin && !inPanel && !inCard) : undefined),
    [session],
  );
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
    if (!shown) void (resuming ??= resume()).then(setState);
  }, [shown]);

  if (state.kind === "loading") return null;
  const failed = state.kind === "failed" ? state.message : state.kind === "old" ? tooOldText(state.version) : undefined;
  if (inPanel && state.kind !== "in") {
    return (
      <Root className="app phone panel">
        <PanelOut failed={failed} />
      </Root>
    );
  }
  if (inCard && state.kind !== "in") {
    return (
      <Root className="app phone card">
        <CardOut failed={failed} />
      </Root>
    );
  }
  if (state.kind === "intro") {
    // Not before: the page holds no data while it is shown, for the app installed from it to open.
    return (
      <Root className="app">
        <WebIntro onStart={() => void (resuming ??= resume()).then(setState)} />
      </Root>
    );
  }
  if (state.kind === "old") {
    return (
      <Root className="app">
        {locked ? (
          <LockScreen lock={lock} password />
        ) : (
          <OldServerPage
            version={state.version}
            admin={state.admin}
            onRetry={() => (resuming = resume()).then(setState)}
            onSignOut={async () => {
              await Session.leave();
              setState({ kind: "out" });
            }}
          />
        )}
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
          onRetry={() => (resuming = outcome(local.resume(true))).then(setState)}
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
  if (locked) {
    const password = !open.user.local;
    return (
      <Root className={inPanel ? "app phone panel" : "app"}>
        {inPanel ? <PanelLocked lock={lock} password={password} /> : <LockScreen lock={lock} password={password} />}
      </Root>
    );
  }
  // Only while still in this session: a sign-out may finish after the user signed in again.
  const signedOut = (notice?: string) => setState((s) => (s.kind === "in" && s.session === open ? { kind: "out", notice } : s));
  // Heard of while the app runs.
  if (old && !open.user.local) {
    return inPanel || inCard ? (
      <Root className={inPanel ? "app phone panel" : "app phone card"}>{inPanel ? <PanelOut failed={tooOldText(old)} /> : <CardOut failed={tooOldText(old)} />}</Root>
    ) : (
      <Root className="app">
        <OldServerPage
          version={old}
          admin={open.user.is_admin}
          onRetry={() => checkServer({ now: true, latest: false })}
          onSignOut={async () => {
            await open.signOut();
            signedOut();
          }}
        />
      </Root>
    );
  }
  return <Main key={open.user.id} session={open} onSignedOut={signedOut} />;
}

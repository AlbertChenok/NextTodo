import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Router } from "wouter";
import { App } from "./App";
import { followAccent } from "./app-icon";
import { loadAiMode } from "./ai";
import { app, desktopOs, loadServer, native, phoneApp } from "./api/http";
import { refuseStrayDrops } from "./attach";
import * as mobile from "./mobile";
import * as desktop from "./desktop";
import { loadMode } from "./local";
import { startLock } from "./lock";
import { invoke } from "./native";
import { onSignInElsewhere } from "./session";
import { registerWorker } from "./updates";
import { ErrorBoundary } from "./ui/ErrorBoundary";
import { listenForFailures } from "./ui/failures";
import { preloadMarkdown } from "./ui/lazy-markdown";
import { limitBrowserMenu } from "./ui/menu";
import { arrive } from "./reload";
import { restorePage } from "./views/Panel";
import "./index.css";
import { applyTheme } from "./theme";
import { language } from "./i18n";
import { paintWidget } from "./paint-widget";
import { applyZoom } from "./zoom";

listenForFailures();
arrive();
if (phoneApp) void mobile.NextTodo.setLanguage({ language });
if (app === "desktop") void desktop.setLanguage(language);
applyTheme();
limitBrowserMenu();
refuseStrayDrops();
// The macOS app draws under the title bar, around the window's buttons.
if (app === "desktop" && desktopOs === "macOS") document.documentElement.classList.add("macos");
if (app === "desktop" && desktopOs === "Linux") document.documentElement.classList.add("linux");
if (app === "desktop") void applyZoom();
if (desktop.inPanel) {
  document.documentElement.classList.add("in-panel");
  if (desktop.inWidget) {
    document.documentElement.classList.add("in-widget");
    paintWidget();
    desktop.reportUse();
  }
  restorePage();
  // A sign-in in the main window, local mode's new session too, loads the panel and the widget again,
  // whatever they show, for the server and session each keeps in memory (api/http.ts) to be read anew.
  onSignInElsewhere(() => location.reload());
}
// Android's quick add card shows the app it is over around its sheet.
if (mobile.inCard) document.documentElement.classList.add("in-card");
else if (phoneApp) followAccent();
// The app carries its files in the package; only the web app needs a service worker for offline use, and
// only as built: Vite serves the files in development. None where the page is not a secure context.
if (!native && import.meta.env.PROD && "serviceWorker" in navigator) void registerWorker();

/** What the app needs before it shows. */
async function start() {
  await Promise.all([loadServer(), loadMode(), loadAiMode()]);
  if (app) await (phoneApp ? mobile : desktop).listen();
  // Locked by now if left long enough, for nothing of the app to show (docs/design.md#隐私锁).
  if (!phoneApp) startLock(app === "desktop" ? await invoke<number>("run_id") : undefined);
}

const root = createRoot(document.getElementById("app")!);
start().then(
  () => {
    root.render(
      <StrictMode>
        <ErrorBoundary>
          {/* The app page is in a folder of the website (docs/local/web.md): its paths are under it. */}
          <Router base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
            <App />
          </Router>
        </ErrorBoundary>
      </StrictMode>,
    );
    preloadMarkdown();
  },
  // Not started, it shows the page a crash does, rather than nothing.
  (e: unknown) => {
    console.error(e);
    root.render(<ErrorBoundary error={e instanceof Error ? e : new Error(String(e))} />);
  },
);

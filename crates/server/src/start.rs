//! Starting the server, the same way on a server and in the app (docs/local.md#启动): the database
//! checked, opened and migrated, then the jobs a stop cut short failed, then listening, and only then
//! anything in the background. A failure on the way leaves nothing running. In the browser there is
//! nothing to listen on: the page's requests come in as messages (docs/local/web.md#做法).

#[cfg(not(target_family = "wasm"))]
use std::net::SocketAddr;
#[cfg(not(target_family = "wasm"))]
use std::path::Path;
use std::path::PathBuf;
use std::time::Duration;

#[cfg(not(target_family = "wasm"))]
use axum::Router;
use rusqlite::Connection;
#[cfg(not(target_family = "wasm"))]
use tokio::net::TcpListener;

use crate::ai;
#[cfg(not(target_family = "wasm"))]
use crate::ai::Ai;
use crate::drive::Route;
use crate::error::ApiError;
#[cfg(not(target_family = "wasm"))]
use crate::files::{self, Files};
use crate::{AppState, MUTATION_RETENTION_MS, attachments, db};
#[cfg(not(target_family = "wasm"))]
use crate::{Clock, Db};

/// How many daily snapshots of the database are kept.
const SNAPSHOTS_KEPT: usize = 7;

#[cfg(not(target_family = "wasm"))]
/// Ready to serve, with nothing running yet.
pub struct Started {
    pub state: AppState,
    pub listener: TcpListener,
    db: PathBuf,
    snapshots: PathBuf,
}

/// Opens the database at `db`, runs `prepare` on it, fails the jobs a stop cut short and listens on
/// `listen`. Attachments' files are beside the database, in `files/`; daily snapshots will go to
/// `snapshots`. In the app, `local` is its data directory: syncing through a drive goes on from there
/// before any request.
#[cfg(not(target_family = "wasm"))]
pub async fn start<T: Send + 'static>(
    db: &Path,
    snapshots: PathBuf,
    listen: SocketAddr,
    ai: Ai,
    local: Option<PathBuf>,
    prepare: impl FnOnce(&mut Connection) -> Result<T, ApiError> + Send + 'static,
) -> anyhow::Result<(Started, T)> {
    let files = Files::new(db.parent().expect("a database in a directory").join(files::DIR));
    let state = AppState { local, ..AppState::new(Db::open(db)?, Clock::system(), files).with_ai(ai) };
    let prepared = ready(&state, prepare).await?;
    let listener = TcpListener::bind(listen).await?;
    Ok((Started { state, listener, db: db.to_owned(), snapshots }, prepared))
}

/// Runs `prepare` on the database of `state` and fails the jobs a stop cut short, so that requests can
/// come in. In the app, syncing through a drive goes on from its data directory first.
pub async fn ready<T: Send + 'static>(
    state: &AppState,
    prepare: impl FnOnce(&mut Connection) -> Result<T, ApiError> + Send + 'static,
) -> anyhow::Result<T> {
    let prepared = state.db.call(prepare).await?;
    // The browser syncs through no drive (docs/local/web.md#不做).
    #[cfg(not(target_family = "wasm"))]
    if let Some(dir) = &state.local {
        crate::drive::setup::resume(state, dir).await?;
    }
    // Before any request: a job the user starts would otherwise race these.
    ai::interrupted(state).await?;
    Ok(prepared)
}

#[cfg(not(target_family = "wasm"))]
impl Started {
    /// Starts the daily snapshots and the AI queue, and serves `router`.
    pub fn serve(self, router: Router) -> axum::serve::Serve<TcpListener, Router, Router> {
        background(self.state, Some((self.db, self.snapshots)));
        axum::serve(self.listener, router)
    }
}

/// Starts the daily clearing, with snapshots of the database at `db` into `snapshots` when given, and
/// the AI queue.
pub fn background(state: AppState, snapshot: Option<(PathBuf, PathBuf)>) {
    crate::spawn(daily(state.clone(), snapshot));
    crate::spawn(ai::run_queue(state));
}

/// Once at start and then every day: clears the old part of the mutation log and the files no longer
/// used, and snapshots the database at `db` into `snapshots`. A failure is logged and tried again the
/// next day.
async fn daily(state: AppState, snapshot: Option<(PathBuf, PathBuf)>) {
    let mut tick = crate::rt::interval(Duration::from_secs(24 * 3600));
    loop {
        tick.tick().await;
        let cutoff = state.clock.now() - MUTATION_RETENTION_MS;
        // a failure is already logged by the error conversion
        if let Ok(cleared) = state.db.call(move |c| Ok(db::prune(c, cutoff)?)).await {
            tracing::info!(cleared, "pruned mutation log");
        }
        let (files, now) = (state.files.clone(), state.clock.now());
        match state.drive.route().await {
            Route::Drive(drive) => {
                // Cleared on every device at once, through the drive (docs/local/drive.md#附件).
                crate::spawn(drive.purge(attachments::unused_before(now)));
                if let Ok(swept) = state.db.call(move |c| attachments::sweep(c, &files)).await {
                    tracing::info!(swept, "swept files");
                }
            }
            Route::Direct(_held) => {
                if let Ok((expired, swept)) = state.db.call(move |c| attachments::clear(c, &files, now)).await {
                    tracing::info!(expired, swept, "cleared files");
                }
            }
        }
        let Some((db, snapshots)) = snapshot.clone() else { continue };
        let now = state.clock.now();
        match crate::spawn_blocking(move || db::snapshot(&db, &snapshots, now, SNAPSHOTS_KEPT)).await.expect("snapshot task panicked") {
            Ok(path) => tracing::info!(path = %path.display(), "snapshot written"),
            Err(e) => tracing::error!("snapshot failed: {e:#}"),
        }
    }
}

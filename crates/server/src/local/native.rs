//! Local mode in the apps: the server in the app's process, listening on this device, its data in a
//! directory of the app's.

use std::fs::{File, OpenOptions, TryLockError};
use std::net::Ipv4Addr;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use axum::extract::Request;
use axum::middleware::Next;

use super::{StartError, prepare, private_dir, sign_in};
use crate::ai::{Ai, llm::Http};
use crate::backup::{self, DB_DIR, DB_FILE};
use crate::error::{ApiError, Said, Say};
use crate::{AppState, app, auth, start};
use nexttodo_core::tr;

/// How long starting waits for an earlier process of the app to let go of the data directory.
const LOCK_WAIT: Duration = Duration::from_secs(10);
/// The header `answers` asks with.
const PROBE: &str = "nexttodo-probe";

/// The server running for this process, until it ends.
pub struct Local {
    /// Where the page reaches it: `http://127.0.0.1:<port>`.
    pub url: String,
    /// The local user's id.
    pub user: String,
    /// The database's epoch: see the `epoch` migration.
    pub epoch: String,
    state: AppState,
    /// The data directory.
    dir: PathBuf,
    /// The last `PROBE` the server heard.
    heard: Arc<Mutex<Option<String>>>,
    /// Held while the process runs; the system lets go of it when the process ends.
    _lock: File,
}

impl Local {
    /// Starts the server on the data directory `dir`, listening on 127.0.0.1 at a port the system
    /// picks.
    pub async fn start(dir: &Path) -> Result<Local, StartError> {
        Local::start_at(dir, 0).await
    }

    /// Starts the server listening at `port`: on iOS, where it started before it stopped, so that the
    /// page's address holds (docs/ios.md#本机模式). 0 is one the system picks.
    pub async fn start_at(dir: &Path, port: u16) -> Result<Local, StartError> {
        private_dir(dir)?;
        let lock = lock(&dir.join("lock"), LOCK_WAIT).await?;
        backup::finish(dir).said(|| tr!("无法完成恢复"))?;
        std::fs::create_dir_all(dir.join(DB_DIR))?;
        let db = dir.join(DB_DIR).join(DB_FILE);
        let (started, (user, epoch)) = start::start(
            &db,
            dir.join("snapshots"),
            (Ipv4Addr::LOCALHOST, port).into(),
            Ai::new(None, Arc::new(Http { public_only: false })),
            Some(dir.to_owned()),
            prepare(crate::drive::setup::configured(dir), crate::Clock::system().now()),
        )
        .await?;
        let url = format!("http://{}", started.listener.local_addr()?);
        #[cfg(feature = "agent-port")]
        let agent_port = crate::agent_port::listen(dir).await?;
        let (state, router) = (started.state.clone(), app(started.state.clone()));
        // In the phone apps the page is at another origin (docs/local.md#页面直连).
        #[cfg(any(target_os = "android", target_os = "ios"))]
        let router = router.layer(crate::page_cors());
        #[cfg(feature = "agent-port")]
        agent_port.serve(router.clone());
        let heard = Arc::new(Mutex::new(None));
        let hears = heard.clone();
        let router = router.layer(axum::middleware::from_fn(move |req: Request, next: Next| {
            if let Some(probe) = req.headers().get(PROBE).and_then(|v| v.to_str().ok()) {
                *hears.lock().unwrap_or_else(PoisonError::into_inner) = Some(probe.to_owned());
            }
            next.run(req)
        }));
        let serving = started.serve(router);
        crate::spawn(async move {
            if let Err(e) = serving.await {
                tracing::error!("local server stopped: {e}");
            }
        });
        Ok(Local { url, user, epoch, state, dir: dir.to_owned(), heard, _lock: lock })
    }

    /// Whether this server still answers at its address: the system takes the port of an iOS app
    /// suspended a while, and another program may have it since, which would answer too, and get the
    /// token (docs/ios.md#本机模式). Asked with a value no other program knows, which this server
    /// tells it heard.
    pub async fn answers(&self) -> bool {
        let probe = auth::random_string(22);
        let (url, sent) = (format!("{}/api/v1/me", self.url), probe.clone());
        let asked = crate::spawn_blocking(move || {
            let config = ureq::Agent::config_builder().proxy(None).timeout_global(Some(Duration::from_secs(2))).http_status_as_error(false);
            ureq::Agent::from(config.build()).get(url).header(PROBE, sent).call().map(drop)
        })
        .await
        .expect("asking panicked");
        asked.is_ok() && self.heard.lock().unwrap_or_else(PoisonError::into_inner).as_deref() == Some(probe.as_str())
    }

    /// Writes a backup of the data to `to`, replacing the file there; not in the data directory, where
    /// it could take the database's place.
    pub async fn backup(&self, to: PathBuf) -> anyhow::Result<()> {
        let (dir, files) = (self.dir.clone(), self.state.files.clone());
        crate::spawn_blocking(move || {
            if to.parent().said(|| tr!("备份文件的路径无效"))?.canonicalize()?.starts_with(dir.canonicalize()?) {
                anyhow::bail!(Said::new(tr!("备份不能放在 NextTodo 的数据目录里")));
            }
            backup::write(&dir, &files, &to)
        })
        .await?
    }

    /// Syncs now, when syncing through a drive, waiting up to `wait` for it (docs/local/drive.md#立即同步):
    /// as the app comes to the front, before the widget lists the tasks, and as the app goes to the
    /// background. Whether this device has what is in the drive by then, as it has when not syncing.
    pub async fn pull(&self, wait: Duration) -> bool {
        match self.state.drive.current().await {
            Some(drive) => matches!(drive.sync(wait).await, crate::drive::Synced::Done),
            None => true,
        }
    }

    /// Whether it syncs through a drive: what the app's own part sends then needs the network.
    pub async fn syncing(&self) -> bool {
        self.state.drive.current().await.is_some()
    }

    /// Lets other devices connect at `port` (docs/local/lan.md), where browsers get the web app's
    /// `files`; until what it gives is dropped.
    #[cfg(feature = "lan")]
    pub async fn open_lan(&self, port: u16, files: crate::lan::WebFiles) -> std::io::Result<crate::lan::Lan> {
        crate::lan::listen(port, app(self.state.clone()), files).await
    }

    /// A code for another device to sign in with (docs/local/lan.md#配对), and until when it lasts.
    pub fn pairing_code(&self) -> (String, i64) {
        self.state.pairing.code(self.state.clock.now())
    }

    /// Signs the app in: a new session for this device, its earlier ones revoked with it; those of the
    /// devices that connect to it stay (docs/local/lan.md#已连接的设备).
    pub async fn session(&self) -> Result<String, ApiError> {
        sign_in(&self.state, self.user.clone()).await
    }
}

/// Takes the lock on the data directory, waiting up to `wait` for another process to let go of it.
async fn lock(path: &Path, wait: Duration) -> Result<File, StartError> {
    let file = OpenOptions::new().create(true).truncate(false).write(true).open(path)?;
    let since = Instant::now();
    loop {
        match file.try_lock() {
            Ok(()) => return Ok(file),
            Err(TryLockError::WouldBlock) if since.elapsed() < wait => tokio::time::sleep(Duration::from_millis(20)).await,
            Err(TryLockError::WouldBlock) => return Err(StartError::Locked),
            Err(TryLockError::Error(e)) => return Err(e.into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn the_lock_waits_for_the_process_holding_it() {
        let path = std::env::temp_dir().join(format!("nexttodo-lock-{}", uuid::Uuid::now_v7()));
        let held = lock(&path, Duration::ZERO).await.unwrap();
        assert!(matches!(lock(&path, Duration::from_millis(50)).await, Err(StartError::Locked)));
        let waiting = crate::spawn({
            let path = path.clone();
            async move { lock(&path, Duration::from_secs(10)).await }
        });
        tokio::time::sleep(Duration::from_millis(100)).await;
        drop(held);
        assert!(waiting.await.unwrap().is_ok());
        std::fs::remove_file(path).unwrap();
    }
}

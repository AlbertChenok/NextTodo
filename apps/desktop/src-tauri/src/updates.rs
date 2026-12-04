//! Updates from the server the app is signed in to, or in local mode from GitHub: a newer version is
//! downloaded, and runs from the next start. See docs/desktop.md#更新 and docs/local.md#更新.

use std::sync::Mutex;

use serde::Serialize;

use tauri::utils::config::BundleType;
use tauri::{AppHandle, Manager, State, Url};
use tauri_plugin_http::reqwest;
use tauri_plugin_updater::{Update, UpdaterExt};

/// A version downloaded on Windows or as a deb or an rpm, installed when the app restarts: Windows's
/// installer quits the app at once, and a deb or an rpm asks for the password (`pkexec`). macOS and
/// an AppImage install it in place right away, to run from the next start.
#[derive(Default)]
pub struct Downloaded(Mutex<Option<(Update, Vec<u8>)>>);

fn installs_on_restart() -> bool {
    cfg!(windows) || matches!(tauri::utils::platform::bundle_type(), Some(BundleType::Deb | BundleType::Rpm))
}

/// Why looking for or getting a version failed, which the page tells the user in its words
/// (apps/web/src/updates.ts): the place updates come from out of reach, nothing usable there, or a
/// version downloaded that would not install. What went wrong exactly goes to the log.
#[derive(Debug, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Failure {
    Offline,
    Unavailable,
    Install,
}

impl Failure {
    /// Offline when the place could not be reached, else unavailable; logged under `doing`. Errors
    /// are logged without their address: the server's may have been typed with a password in it, and
    /// GitHub's downloads redirect to addresses signed for a while.
    fn fetching(doing: &str, unreached: bool, e: impl std::fmt::Display) -> Self {
        (if unreached { Failure::Offline } else { Failure::Unavailable }).logged(doing, e)
    }

    fn logged(self, doing: &str, e: impl std::fmt::Display) -> Self {
        tracing::warn!("{doing}: {e}");
        self
    }
}

/// Downloads the version the file at `manifest` offers when it is newer, and returns it; nothing when
/// this one is the newest. A server's file gives its downloads relative to itself, so that it does
/// not need to know its own address; GitHub's gives them in full.
#[tauri::command]
pub async fn update(app: AppHandle, downloaded: State<'_, Downloaded>, manifest: String) -> Result<Option<String>, Failure> {
    // `tauri dev` runs from the build folder, not a bundle: the released app would be installed over
    // the folder, and the one running would no longer be what macOS knows it as.
    if tauri::is_dev() {
        return Ok(None);
    }
    let fetched = |e: reqwest::Error| {
        let e = e.without_url();
        Failure::fetching("checking for updates", e.is_connect() || e.is_timeout(), e)
    };
    let url = Url::parse(&manifest).map_err(|e| Failure::Unavailable.logged("update address invalid", e))?;
    let (client, updater) = (reqwest::Client::builder(), app.updater_builder());
    #[cfg(target_os = "linux")]
    let (client, updater) = match crate::proxy::for_url(manifest).await.map_err(|e| Failure::Offline.logged("finding the proxy", e))? {
        Some(proxy) => (client.proxy(reqwest::Proxy::all(proxy.clone()).expect("a proxy reqwest takes")), updater.proxy(proxy)),
        None => (client, updater),
    };
    let client = client.build().map_err(|e| Failure::Unavailable.logged("checking for updates", e))?;
    let res = client.get(url.clone()).send().await.and_then(|r| r.error_for_status()).map_err(fetched)?;
    let bytes = res.bytes().await.map_err(fetched)?;
    let mut manifest: serde_json::Value =
        serde_json::from_slice(&bytes).map_err(|e| Failure::Unavailable.logged("update manifest invalid", e))?;
    if let Some(platforms) = manifest["platforms"].as_object_mut() {
        for platform in platforms.values_mut() {
            let download = platform["url"]
                .as_str()
                .and_then(|u| url.join(u).ok())
                .ok_or_else(|| Failure::Unavailable.logged("update manifest invalid", "no download address"))?;
            platform["url"] = download.as_str().into();
        }
    }
    let updater =
        updater.endpoints(vec![url]).and_then(|b| b.build()).map_err(|e| Failure::Unavailable.logged("checking for updates", e))?;
    let Some(update) = updater.restore_update(manifest).map_err(|e| Failure::Unavailable.logged("update manifest invalid", e))? else {
        return Ok(None);
    };
    // The plugin's client brings no TLS crypto, and panics with none installed: its own check
    // installs ring, which restoring an update skips. Installing fails only when one is already.
    let _ = rustls::crypto::ring::default_provider().install_default();
    let bytes = update.download(|_, _| {}, || {}).await.map_err(|e| match e {
        tauri_plugin_updater::Error::Reqwest(e) => {
            let e = e.without_url();
            Failure::fetching("downloading the update", e.is_connect() || e.is_timeout(), e)
        }
        e => Failure::Install.logged("downloading the update", e),
    })?;
    let version = update.version.clone();
    if installs_on_restart() {
        *downloaded.0.lock().expect("never poisoned") = Some((update, bytes));
    } else {
        update.install(bytes).map_err(|e| Failure::Install.logged("installing the update", e))?;
    }
    Ok(Some(version))
}

/// Starts the app again, running the version downloaded if there is one: on Windows its installer
/// does, once it has installed it; a deb or an rpm is installed first, off the thread that runs the app,
/// which would stop answering while the system asks for the password. The app exits first as when quit,
/// letting go of what it holds, such as the single instance's socket and local mode's data directory.
#[tauri::command]
pub async fn restart(app: AppHandle) -> Result<(), Failure> {
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        // Held while installing, so that a second click waits for the first; kept should it fail,
        // for another try.
        let state = handle.state::<Downloaded>();
        let mut downloaded = state.0.lock().expect("never poisoned");
        if let Some((update, bytes)) = downloaded.as_ref() {
            install(update, bytes).map_err(|e| Failure::Install.logged("installing the update", e))?;
            *downloaded = None;
        }
        Ok(())
    })
    .await
    .map_err(|e| Failure::Install.logged("installing the update", e))??;
    app.request_restart();
    Ok(())
}

fn install(update: &Update, bytes: &[u8]) -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(target_os = "linux")]
    if tauri::utils::platform::bundle_type() == Some(BundleType::Rpm) {
        return install_rpm(bytes);
    }
    Ok(update.install(bytes)?)
}

/// The plugin installs an rpm with `rpm -U`, which Fedora's rpm refuses for a package without an rpm
/// signature, as ours are: their bytes were checked against the update's own signature on download.
#[cfg(target_os = "linux")]
fn install_rpm(bytes: &[u8]) -> Result<(), Box<dyn std::error::Error>> {
    let file = tempfile::Builder::new().suffix(".rpm").tempfile()?;
    std::fs::write(file.path(), bytes)?;
    let status = std::process::Command::new("pkexec").args(["rpm", "-U", "--nosignature"]).arg(file.path()).status()?;
    if !status.success() {
        return Err(format!("pkexec rpm -U：{status}").into());
    }
    Ok(())
}

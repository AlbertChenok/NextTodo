//! The proxy set in the desktop's settings, for requests made in Rust on Linux: reqwest reads only the
//! environment's there, while GNOME and KDE keep theirs in their settings. The WebView's own requests,
//! the sync's WebSocket among them, follow the settings already. See docs/desktop.md#linux.

use gio::prelude::*;
use tauri::Url;

/// The HTTP proxy the settings give for `url`, as the WebView gets it from gio; nothing for a direct
/// connection. A SOCKS proxy is left to the environment too: the HTTP plugin has no SOCKS.
pub async fn for_url(url: String) -> Result<Option<Url>, gio::glib::Error> {
    let found = tauri::async_runtime::spawn_blocking(move || gio::ProxyResolver::default().lookup(&url, gio::Cancellable::NONE))
        .await
        .expect("looking up a proxy doesn't panic")?;
    Ok(found.iter().find_map(|p| Url::parse(p).ok().filter(|u| matches!(u.scheme(), "http" | "https"))))
}

/// [`for_url`] for the page, which gives it to the HTTP plugin.
#[tauri::command]
pub async fn desktop_proxy(url: String) -> Result<Option<String>, String> {
    for_url(url).await.map(|p| p.map(String::from)).map_err(|e| {
        tracing::warn!("finding the proxy: {e}");
        e.to_string()
    })
}

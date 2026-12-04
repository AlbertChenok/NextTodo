//! The proxy set in the desktop's settings, for requests made in Rust on Linux: reqwest reads only the
//! environment's there, while GNOME and KDE keep theirs in their settings. The WebView's own requests,
//! the sync's WebSocket among them, follow the settings already. See docs/desktop.md#linux.

use gio::prelude::*;
use tauri::Url;

/// The proxy the settings give for `url`, as the WebView gets it from gio; nothing for a direct
/// connection, which is left to the environment.
pub async fn for_url(url: String) -> Result<Option<Url>, gio::glib::Error> {
    let found = tauri::async_runtime::spawn_blocking(move || gio::ProxyResolver::default().lookup(&url, gio::Cancellable::NONE))
        .await
        .expect("looking up a proxy doesn't panic")?;
    Ok(found.iter().filter_map(|p| Url::parse(p).ok()).find_map(|mut u| match u.scheme() {
        "http" | "https" | "socks4" | "socks4a" | "socks5h" => Some(u),
        // GLib's SOCKS 5 names the host to the proxy, which is reqwest's `socks5h`; a bare `socks`, as
        // GNOME's settings give it, GLib tries as SOCKS 5 first.
        "socks" | "socks5" => u.set_scheme("socks5h").is_ok().then_some(u),
        _ => None,
    }))
}

/// [`for_url`] for the page, which gives it to the HTTP plugin.
#[tauri::command]
pub async fn desktop_proxy(url: String) -> Result<Option<String>, String> {
    for_url(url).await.map(|p| p.map(String::from)).map_err(|e| {
        tracing::warn!("finding the proxy: {e}");
        e.to_string()
    })
}

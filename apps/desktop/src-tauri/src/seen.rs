//! Whether a window's page is in sight, as `document.hidden` tells it: not while the window is hidden or
//! minimized. WebKit follows its window; WebView2 doesn't, and is to be told (docs/desktop.md#窗口和图标).
//! Told, it would slow the page's timers down, to once a second and after five minutes once a minute,
//! but for `--disable-background-timer-throttling` (`common` in lib.rs): the page runs on in a hidden
//! window, as `backgroundThrottling` has it on macOS.

use tauri::WebviewWindow;

/// Shows `window`, and tells its page.
pub fn show(window: &WebviewWindow) -> tauri::Result<()> {
    window.show()?;
    #[cfg(windows)]
    tell(window)?;
    Ok(())
}

/// Hides `window`, and tells its page.
pub fn hide(window: &WebviewWindow) -> tauri::Result<()> {
    window.hide()?;
    #[cfg(windows)]
    tell(window)?;
    Ok(())
}

/// Tells the page of `window` whether it is in sight as the window is now: as it is shown or hidden, and
/// as it is minimized or restored, which comes as a resize.
#[cfg(windows)]
pub fn tell(window: &WebviewWindow) -> tauri::Result<()> {
    let seen = window.is_visible()? && !window.is_minimized()?;
    window.with_webview(move |w| {
        #[expect(unsafe_code, reason = "the windows crate marks every COM call unsafe; this one takes a flag")]
        // SAFETY: the controller is the window's own, alive while its webview is, on its thread.
        if let Err(e) = unsafe { w.controller().SetIsVisible(seen) } {
            tracing::warn!("telling the page whether it is in sight: {e}");
        }
    })
}

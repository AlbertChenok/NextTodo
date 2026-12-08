//! The desktop app, for macOS and Windows: the web app in a window that closing only hides, a menu
//! bar or tray icon and a global shortcut for the panel, the desktop widget, reminders while
//! it runs, updates, the server inside it for local mode, and the command line it carries. See
//! docs/desktop.md.

mod attachments;
mod cli;
mod lan;
mod language;
mod local;
mod panel;
#[cfg(target_os = "linux")]
mod proxy;
mod reminders;
mod reveal;
mod seen;
mod shortcut;
mod tray_click;
mod updates;
mod widget;

use std::io::IsTerminal;

use nexttodo_core::tr;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::NewWindowResponse;
#[cfg(target_os = "macos")]
use tauri::{ActivationPolicy, RunEvent};
use tauri::{AppHandle, Emitter, Manager, Runtime, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_autostart::MacosLauncher;
#[cfg(windows)]
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_global_shortcut::ShortcutState;
#[cfg(not(windows))]
use tauri_plugin_notification::{Action, ActionType, NotificationExt};
use tracing_subscriber::EnvFilter;

/// Started at login: in the menu bar only, without the window.
const HIDDEN: &str = "--hidden";

/// The menu bar or tray icon.
const TRAY: &str = "tray";

fn show(app: &AppHandle) {
    // Started at login in the menu bar only, the app takes its place in the Dock with the window.
    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(ActivationPolicy::Regular);
    let window = app.get_webview_window("main").expect("the main window is in tauri.conf.json");
    // Nothing to do about a window that the system won't show.
    let _ = seen::show(&window).and_then(|()| window.unminimize()).and_then(|()| window.set_focus());
}

/// The webview window that `window` of a window event is: every window here is one.
fn webview(window: &tauri::Window) -> tauri::WebviewWindow {
    window.get_webview_window(window.label()).expect("every window is a webview window")
}

/// What every window has. Links that would open a new window, like those in descriptions, open in the
/// default browser or mail app instead; `webcal:` ones in the calendar app, to subscribe to
/// (docs/design/ical.md). And WebView2's arguments, the same for all as it requires: Tauri's own, and
/// timers going on in a hidden window (src/seen.rs).
fn common<R: Runtime, M: Manager<R>>(builder: WebviewWindowBuilder<'_, R, M>) -> WebviewWindowBuilder<'_, R, M> {
    builder
        .on_new_window(|url, _| {
            if matches!(url.scheme(), "http" | "https" | "mailto" | "webcal") {
                // Nothing to do about a link the system won't open.
                let _ = open::that_detached(url.as_str());
            }
            NewWindowResponse::Deny
        })
        .additional_browser_args("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --disable-background-timer-throttling")
}

/// The main window of tauri.conf.json, where it is left to be made here, for what every window has; at `page` of the
/// web app, if given.
fn window(app: &AppHandle, page: Option<String>) -> tauri::Result<()> {
    let mut config = app.config().app.windows.iter().find(|w| w.label == "main").expect("the main window is in tauri.conf.json").clone();
    if let Some(page) = page {
        config.url = WebviewUrl::App(page.into());
    }
    common(WebviewWindowBuilder::from_config(app, &config)?).build()?;
    Ok(())
}

/// The main window, at `path` of the web app: for the panel, a task or what it shows; for a
/// reminder, its task.
#[tauri::command]
fn open_main(app: AppHandle, path: String) {
    show(&app);
    let _ = app.emit_to("main", "open", path);
    let _ = seen::hide(&app.get_webview_window(panel::LABEL).expect("made as the app starts"));
}

/// This run of the app, as the time a page first asked: with the privacy lock on, the pages lock once
/// a run (docs/design.md#隐私锁).
static RUN: std::sync::LazyLock<u64> =
    std::sync::LazyLock::new(|| std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).expect("after 1970").as_millis() as u64);

#[tauri::command]
fn run_id() -> u64 {
    *RUN
}

/// The computer's name, which tells it apart among the user's devices (docs/design.md#远程锁定和解锁);
/// none where it can't be read.
#[tauri::command]
fn computer_name() -> Option<String> {
    // The name the user gave it, not the network's.
    #[cfg(target_os = "macos")]
    let name =
        std::process::Command::new("scutil").args(["--get", "ComputerName"]).output().ok().and_then(|o| String::from_utf8(o.stdout).ok());
    #[cfg(windows)]
    let name = std::env::var("COMPUTERNAME").ok();
    #[cfg(target_os = "linux")]
    let name = std::fs::read_to_string("/etc/hostname").ok();
    name.map(|n| n.trim().to_owned()).filter(|n| !n.is_empty())
}

/// On Windows reminders open their task by a link (`reminders::task_of`): the page of the web app it
/// opens.
#[cfg(windows)]
fn linked(urls: &[tauri::Url]) -> Option<String> {
    urls.first().map(|url| reminders::page(reminders::task_of(url)))
}

/// The tray's menu, in the language spoken.
fn menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let add = MenuItem::with_id(app, "add", tr!("快速添加"), true, None::<&str>)?;
    let open = MenuItem::with_id(app, "open", tr!("打开 NextTodo"), true, None::<&str>)?;
    let lock = MenuItem::with_id(app, "lock", tr!("锁定"), true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", tr!("退出"), true, None::<&str>)?;
    Menu::with_items(app, &[&add, &open, &lock, &PredefinedMenuItem::separator(app)?, &quit])
}

/// The reminders' button, in the language spoken; a click on a reminder, or on it, opens its task.
#[cfg(not(windows))]
fn actions(app: &AppHandle) -> tauri_plugin_notification::Result<()> {
    let open = Action::builder(reminders::OPEN, tr!("打开")).build();
    app.notification().register_action_types(vec![ActionType::builder(reminders::KIND).actions(vec![open]).build()])
}

/// Puts the tray's menu and the reminders' button in the language spoken, as it changes. The page can
/// say its language before the tray is made, as making the windows pumps messages; it's made in it then.
fn worded(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    if let Some(tray) = app.tray_by_id(TRAY) {
        tray.set_menu(Some(menu(app)?))?;
    }
    #[cfg(not(windows))]
    actions(app)?;
    Ok(())
}

fn tray(app: &AppHandle) -> tauri::Result<()> {
    // macOS tints a one-colour image to suit the menu bar; the Windows and Linux trays show the app icon.
    #[cfg(target_os = "macos")]
    let icon = tauri::include_image!("icons/tray.png");
    #[cfg(not(target_os = "macos"))]
    let icon = app.default_window_icon().expect("tauri.conf.json has the app icon").clone();
    TrayIconBuilder::with_id(TRAY)
        .icon(icon)
        .icon_as_template(true)
        .tooltip("NextTodo")
        .menu(&menu(app)?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "add" => panel::open(app),
            "open" => show(app),
            // The page locks, or opens the privacy lock's settings when there is none.
            "lock" => {
                let _ = app.emit_to("main", "lock", ());
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                let app = tray.app_handle();
                if tray_click::opens_main(app) { show(app) } else { panel::clicked(app) }
            }
        })
        .build(app)?;
    Ok(())
}

pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")))
        .with_writer(std::io::stderr)
        .with_ansi(std::io::stderr().is_terminal())
        .init();
    // Making the windows as the app starts pumps messages, which can bring the app started anew before the
    // main window is there; the app shows it once made, unless started at login.
    let builder = tauri::Builder::default().plugin(tauri_plugin_single_instance::init(|app, _, _| {
        if app.get_webview_window("main").is_some() {
            show(app);
        }
    }));
    // After the single instance, which hands it the links the app is started anew with.
    #[cfg(windows)]
    let builder = builder.plugin(tauri_plugin_deep_link::init());
    #[cfg(not(windows))]
    let builder = builder.plugin(tauri_plugin_notification::init());
    builder
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec![HIDDEN])))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                // The panel's, the only one.
                .with_handler(|app, _, event| {
                    if event.state == ShortcutState::Pressed {
                        panel::toggle(app);
                    }
                })
                .build(),
        )
        .manage(reminders::Reminders::default())
        .manage(updates::Downloaded::default())
        .manage(local::Server::default())
        .manage(panel::Hidden::default())
        .invoke_handler(tauri::generate_handler![
            open_main,
            run_id,
            computer_name,
            panel::hide_panel,
            reminders::set_reminders,
            reminders::clear_reminders,
            language::set_language,
            updates::update,
            updates::restart,
            #[cfg(target_os = "linux")]
            proxy::desktop_proxy,
            local::local_mode,
            local::set_local_mode,
            local::start_local,
            local::backup_local,
            local::prepare_restore,
            local::commit_restore,
            lan::lan,
            lan::switch_lan,
            lan::set_lan_port,
            lan::pairing_code,
            attachments::open_attachment,
            attachments::save_attachment,
            reveal::reveal,
            cli::cli_status,
            cli::install_cli,
            shortcut::shortcut,
            shortcut::set_shortcut,
            shortcut::pause_shortcut,
            tray_click::tray_opens_main,
            tray_click::set_tray_opens_main,
            widget::widgets,
            widget::add_widget,
            widget::remove_widget,
            widget::close_widget,
            widget::pin_widget,
            widget::widget_pinned,
            widget::dock_widgets,
            widget::widget_in_use
        ])
        .setup(|app| {
            attachments::clear(app.handle());
            // An AppImage brings a new command line with an update: the copy installed follows.
            #[cfg(target_os = "linux")]
            if app.env().appimage.is_some() {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn_blocking(move || cli::refresh(&handle));
            }
            // On Windows the page of the link the app is started with.
            #[cfg(windows)]
            let start = app.deep_link().get_current()?.as_deref().and_then(linked);
            #[cfg(not(windows))]
            let start = None;
            language::start(app.handle());
            reminders::load(app.handle());
            window(app.handle(), start)?;
            panel::build(app.handle())?;
            // Both are made hidden, which their pages are not told.
            #[cfg(windows)]
            for label in ["main", panel::LABEL] {
                seen::tell(&app.get_webview_window(label).expect("just made"))?;
            }
            widget::start(app.handle());
            tray(app.handle())?;
            // A click on a reminder, or on its button, opens its task; on a daily digest, 接下来.
            #[cfg(not(windows))]
            {
                actions(app.handle())?;
                let handle = app.handle().clone();
                app.notification().on_action(move |action| {
                    if !matches!(action.action_id(), "tap" | reminders::OPEN) {
                        return;
                    }
                    let task = action.notification().and_then(|n| n.extra().get("task")).and_then(|t| t.as_str());
                    reminders::opened(&handle, task);
                    open_main(handle.clone(), reminders::page(task));
                })?;
            }
            // On Windows by its link, which the app started anew hands over. Not before both windows
            // `open_main` uses are made: making one pumps messages, which may bring a link.
            #[cfg(windows)]
            {
                let handle = app.handle().clone();
                app.deep_link().on_open_url(move |event| {
                    let urls = event.urls();
                    reminders::opened(&handle, urls.first().and_then(reminders::task_of));
                    if let Some(page) = linked(&urls) {
                        open_main(handle.clone(), page);
                    }
                });
            }
            // One that can't be read does nothing, and the settings tell.
            let _ = shortcut::register(app.handle());
            reminders::start(app.handle().clone());
            if std::env::args().any(|a| a == HIDDEN) {
                #[cfg(target_os = "macos")]
                app.set_activation_policy(ActivationPolicy::Accessory);
                #[cfg(windows)]
                reminders::tell_started_hidden(app.handle());
            } else {
                show(app.handle());
            }
            Ok(())
        })
        .on_window_event(|window, event| match event {
            // Closing a window keeps the app in the menu bar or tray, syncing and reminding. The widget,
            // closed in the settings, stays.
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                if !widget::is_widget(window.label()) {
                    let _ = seen::hide(&webview(window));
                }
            }
            WindowEvent::Moved(_) | WindowEvent::Resized(_) if widget::is_widget(window.label()) => widget::moved(window),
            WindowEvent::Focused(false) if window.label() == panel::LABEL => panel::blurred(window),
            WindowEvent::Focused(true) => local::focused(window.app_handle()),
            #[cfg(windows)]
            WindowEvent::Resized(_) => {
                if let Err(e) = seen::tell(&webview(window)) {
                    tracing::warn!("telling the page whether it is in sight: {e}");
                }
            }
            _ => {}
        })
        .build(tauri::generate_context!())
        .expect("the app starts")
        .run(|_app, _event| {
            // Clicking the Dock icon brings the window back.
            #[cfg(target_os = "macos")]
            if let RunEvent::Reopen { .. } = _event {
                show(_app);
            }
        });
}

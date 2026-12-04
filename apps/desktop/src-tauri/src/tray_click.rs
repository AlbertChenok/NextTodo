//! What a click on the menu bar or tray icon opens: the panel, or the main window when the user
//! chose so in the settings, kept on this computer. See docs/desktop.md#点击图标.

use std::io::ErrorKind;
use std::path::PathBuf;

use nexttodo_core::tr;
use nexttodo_server::error::for_user;
use tauri::{AppHandle, Manager};

/// The file holding the choice, there only for the main window.
fn file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_config_dir().map_err(|e| for_user(&tr!("查找 App 的配置目录"), &e))?.join("tray-click"))
}

fn saved(app: &AppHandle) -> Result<bool, String> {
    match std::fs::read_to_string(file(app)?) {
        Ok(s) => Ok(s == "main"),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(false),
        Err(e) => Err(for_user(&tr!("读取点击图标的设置"), &e)),
    }
}

/// For the click itself: one it can't read opens the panel, as by default, and the settings say so.
pub fn opens_main(app: &AppHandle) -> bool {
    saved(app).unwrap_or_else(|e| {
        tracing::warn!("{e}");
        false
    })
}

#[tauri::command]
pub fn tray_opens_main(app: AppHandle) -> Result<bool, String> {
    saved(&app)
}

#[tauri::command]
pub fn set_tray_opens_main(app: AppHandle, main: bool) -> Result<(), String> {
    let file = file(&app)?;
    let done = if main {
        std::fs::create_dir_all(file.parent().expect("in the config directory")).and_then(|()| std::fs::write(&file, "main"))
    } else {
        std::fs::remove_file(&file).or_else(|e| if e.kind() == ErrorKind::NotFound { Ok(()) } else { Err(e) })
    };
    done.map_err(|e| for_user(&tr!("保存点击图标的设置"), &e))
}

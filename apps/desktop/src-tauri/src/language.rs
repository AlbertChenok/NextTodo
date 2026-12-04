//! The language the app speaks: the web app's (docs/design/languages.md#用哪种), which it hands over as
//! it loads. Kept on this computer for the tray and reminders as the app starts again, before it has.

use std::io::ErrorKind;
use std::path::PathBuf;

use nexttodo_core::i18n;
use nexttodo_core::model::Language;
use nexttodo_core::tr;
use nexttodo_server::error::for_user;
use tauri::{AppHandle, Manager};

fn file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_config_dir().map_err(|e| for_user(&tr!("查找 App 的配置目录"), &e))?.join("language"))
}

fn kept(app: &AppHandle) -> Result<Option<Language>, String> {
    match std::fs::read_to_string(file(app)?) {
        Ok(kept) => Ok(i18n::language(&kept)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(for_user(&tr!("读取语言的设置"), &e)),
    }
}

/// Speaks the language kept, as the app starts; Chinese, the code's, before the web app first loads,
/// or when it can't be read: the web app hands it over again as it loads, the failure is in the log.
pub fn start(app: &AppHandle) {
    if let Ok(Some(language)) = kept(app) {
        i18n::speak(language);
    }
}

/// Speaks `language` from now on, the tray and reminders' buttons too, and keeps it. Each time the page
/// loads, so that what failed is tried again.
#[tauri::command]
pub fn set_language(app: AppHandle, language: Language) -> Result<(), String> {
    i18n::speak(language);
    crate::worded(&app).map_err(|e| for_user(&tr!("换托盘的语言"), e.as_ref()))?;
    if kept(&app)? == Some(language) {
        return Ok(());
    }
    let file = file(&app)?;
    std::fs::create_dir_all(file.parent().expect("in the config directory"))
        .and_then(|()| std::fs::write(&file, language.as_str()))
        .map_err(|e| for_user(&tr!("保存语言的设置"), &e))
}

//! Paths on this computer written in descriptions, shown in Finder, Explorer or the file manager: never
//! opened or run, being anyone's text (docs/desktop.md).

use std::io;
use std::path::{Path, PathBuf};
use std::process::Command;

use nexttodo_core::tr;
use nexttodo_server::error::for_user;
use tauri::{AppHandle, Manager, Url};

/// Shows `written` selected in the file manager: a path, `~/` the home folder, or a `file:` URL.
#[tauri::command]
pub async fn reveal(app: AppHandle, written: String) -> Result<(), String> {
    let path = match written.strip_prefix("~/") {
        Some(rest) => app.path().home_dir().map_err(|e| e.to_string())?.join(rest),
        // One naming another computer is a path on Windows only, to a network share.
        None => match Url::parse(&written) {
            Ok(url) if url.scheme() == "file" => url.to_file_path().unwrap_or_default(),
            _ => PathBuf::from(&written),
        },
    };
    tauri::async_runtime::spawn_blocking(move || {
        let failed = |e: io::Error| for_user(&tr!("在文件管理器中显示"), &e);
        if !path.is_absolute() || !path.try_exists().map_err(failed)? {
            return Err(tr!("这台电脑上没有 {{path}}", path = written));
        }
        show(&path).map_err(failed)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(target_os = "macos")]
fn show(path: &Path) -> io::Result<()> {
    run(Command::new("open").arg("-R").arg(path))
}

#[cfg(windows)]
fn show(path: &Path) -> io::Result<()> {
    use std::os::windows::process::CommandExt;
    // One argument as Explorer reads it, the path quoted: it has no quotes in it on Windows. Explorer
    // says it failed when it did not.
    Command::new("explorer").raw_arg(format!("/select,\"{}\"", path.display())).status().map(drop)
}

/// No file manager selects an item the same way here: the folder it is in, or itself if it is one.
#[cfg(target_os = "linux")]
fn show(path: &Path) -> io::Result<()> {
    let folder = if path.is_dir() { path } else { path.parent().unwrap_or(path) };
    run(Command::new("xdg-open").arg(folder))
}

/// Waits for it to end, failing when it does: not naming the path, which is the user's.
#[cfg(not(windows))]
fn run(command: &mut Command) -> io::Result<()> {
    let status = command.status()?;
    if status.success() { Ok(()) } else { Err(io::Error::other(format!("{}: {status}", command.get_program().display()))) }
}

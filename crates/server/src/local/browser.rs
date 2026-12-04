//! Local mode in the browser (docs/local/web.md): the server in the page's worker, its data in OPFS,
//! which the page's VFS keeps. A path here is a name in that VFS.

use std::io::Cursor;
use std::path::PathBuf;

use rusqlite::{Connection, OptionalExtension};
use uuid::Uuid;

use super::{StartError, prepare, sign_in};
use crate::backup::{self, DB_FILE};
use crate::error::ApiError;
use crate::files::Files;
use crate::{AppState, Clock, Db, start};

/// Which data is the data: by its name, `<name>.db` and the attachments' files in `<name>-files.db`.
/// A restore prepares another beside it, and puts it in its place by changing this
/// (docs/local/web.md#备份和恢复).
const CURRENT: &str = "/current.db";
/// The data's name until a restore.
const FIRST: &str = "nexttodo";

fn db_path(name: &str) -> PathBuf {
    PathBuf::from(format!("/{name}.db"))
}

fn files_path(name: &str) -> PathBuf {
    PathBuf::from(format!("/{name}-files.db"))
}

fn current() -> anyhow::Result<Connection> {
    let c = Connection::open(CURRENT)?;
    c.execute("CREATE TABLE IF NOT EXISTS current (one INTEGER PRIMARY KEY CHECK (one = 1), name TEXT NOT NULL) STRICT", [])?;
    Ok(c)
}

/// The name of the data.
pub fn current_name() -> anyhow::Result<String> {
    let name = current()?.query_row("SELECT name FROM current", [], |r| r.get(0)).optional()?;
    Ok(name.unwrap_or_else(|| FIRST.to_owned()))
}

/// Whether the file at `path` is of the data named `name`, or says which it is. Any other is of a
/// restore not committed, or of the data a restore replaced: to be deleted.
pub fn keeps(name: &str, path: &str) -> bool {
    // With their journals.
    [CURRENT.into(), db_path(name), files_path(name)].iter().any(|kept: &PathBuf| path.starts_with(kept.to_str().expect("names are UTF-8")))
}

/// The server running in the worker, until the page closes.
pub struct Browser {
    pub state: AppState,
    /// The local user's id.
    pub user: String,
    /// The database's epoch: see the `epoch` migration.
    pub epoch: String,
}

impl Browser {
    /// Starts the server on the data named `name`.
    pub async fn start(name: &str) -> Result<Browser, StartError> {
        let db = db_path(name);
        let files = Files::open(&files_path(name))?;
        let state = AppState { local: Some(PathBuf::from("/")), ..AppState::new(Db::open(&db)?, Clock::system(), files) };
        let (user, epoch) = start::ready(&state, prepare(false, state.clock.now())).await?;
        // No daily snapshots: beside the data in the same browser, they would not outlast it
        // (docs/local/web.md#数据).
        start::background(state.clone(), None);
        Ok(Browser { state, user, epoch })
    }

    pub async fn session(&self) -> Result<String, ApiError> {
        sign_in(&self.state, self.user.clone()).await
    }

    /// A backup of the data, as the apps write it (docs/local/backup.md#备份).
    pub async fn backup(&self) -> anyhow::Result<Vec<u8>> {
        let files = self.state.files.clone();
        let copy = self.state.db.call(|c| Ok(c.serialize("main")?.to_vec())).await?;
        let mut copy = in_memory(&copy)?;
        // Not the AI settings synced through a drive, as the apps' (`backup::pack`).
        copy.execute_batch("DELETE FROM ai_configs; VACUUM;")?;
        let db = copy.serialize("main")?.to_vec();
        backup::packed(&copy, &files, Vec::new(), |tar| backup::append(tar, DB_FILE, &db))
    }
}

/// The database `bytes` are, in memory.
fn in_memory(bytes: &[u8]) -> rusqlite::Result<Connection> {
    let mut c = Connection::open_in_memory()?;
    c.deserialize_read_exact("main", bytes, bytes.len(), false)?;
    Ok(c)
}

/// Prepares `backup` to replace the data: checked and made the local user's, with a new epoch, as the
/// apps' restore does, beside the data. Its name, for `commit`. What it left, failed or not committed,
/// goes before the next start or restore.
pub fn prepare_restore(backup: &[u8]) -> anyhow::Result<String> {
    let name = Uuid::now_v7().simple().to_string();
    let files = Files::open(&files_path(&name))?;
    let mut db = Vec::new();
    let sizes = backup::unpacked(Cursor::new(backup), |id, entry| {
        let mut bytes = Vec::new();
        entry.read_to_end(&mut bytes)?;
        let size = bytes.len() as u64;
        match id {
            Some(id) => files.write(id, &bytes)?,
            None => db = bytes,
        }
        Ok(size)
    })?;
    let mut c = in_memory(&db)?;
    backup::converted(&mut c, sizes)?;
    c.execute("VACUUM INTO ?1", [db_path(&name).to_str()])?;
    Ok(name)
}

/// Puts the data prepared as `name` in place of the data, from the next start on.
pub fn commit_restore(name: &str) -> anyhow::Result<()> {
    current()?.execute("INSERT INTO current (one, name) VALUES (1, ?1) ON CONFLICT (one) DO UPDATE SET name = excluded.name", [name])?;
    Ok(())
}

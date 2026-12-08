//! Local mode: the server inside the app, for this device alone, with one user who never signs in.
//! See docs/local.md.

use std::path::Path;

use rusqlite::{Connection, params};

use crate::auth::{self, TokenKind};
use crate::error::ApiError;
use crate::{AppState, db};
use nexttodo_core::tr;

#[cfg(target_family = "wasm")]
pub mod browser;
#[cfg(not(target_family = "wasm"))]
mod native;
#[cfg(not(target_family = "wasm"))]
pub use native::Local;

const USERNAME: &str = "local";
/// The app's session's name: to the devices that connect to it, the one they connect to. Kept as it
/// is, to find it by; `device` says it in the language spoken.
const SESSION: &str = "主机";

#[derive(Debug)]
pub enum StartError {
    /// Another process of the app still has the data directory.
    Locked,
    Failed(anyhow::Error),
}

impl std::fmt::Display for StartError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            StartError::Locked => f.write_str(&tr!("NextTodo 的另一个进程还在运行")),
            StartError::Failed(e) => write!(f, "{e:#}"),
        }
    }
}

impl StartError {
    /// What to tell the user (`error::for_user`).
    #[track_caller]
    pub fn for_user(&self) -> String {
        match self {
            StartError::Locked => tr!("{{what}}失败：{{why}}", what = tr!("启动本机模式"), why = self),
            StartError::Failed(e) => crate::error::for_user(&tr!("启动本机模式"), e.as_ref()),
        }
    }
}

impl From<anyhow::Error> for StartError {
    fn from(e: anyhow::Error) -> Self {
        StartError::Failed(e)
    }
}

impl From<std::io::Error> for StartError {
    fn from(e: std::io::Error) -> Self {
        StartError::Failed(e.into())
    }
}

/// What starting does to the database: makes it the local user's, and drops the AI settings when
/// `syncing` through no drive, as after a restore of a whole database, no settings are synced through
/// one (docs/ai.md#保存位置和安全): none to be changed here, nor left organizing. The user's id and the
/// database's epoch.
fn prepare(syncing: bool, now: i64) -> impl FnOnce(&mut Connection) -> Result<(String, String), ApiError> + Send + 'static {
    move |c| {
        let user = local_user(c, now)?;
        if !syncing {
            c.execute("DELETE FROM ai_configs", [])?;
        }
        Ok((user, db::epoch(c)?))
    }
}

/// Signs this device's page in as `user`: a new session, its earlier ones revoked with it, by the name
/// the user gave them and with the devices registered through them; those of the devices that connect
/// to it stay (docs/local/lan.md#已连接的设备).
async fn sign_in(st: &AppState, user: String) -> Result<String, ApiError> {
    let (now, hub) = (st.clock.now(), st.hub.clone());
    st.db
        .call(move |c| {
            let tx = c.transaction()?;
            let secret = auth::create_session(&tx, &user, SESSION, now)?;
            let new: String = tx.query_row("SELECT id FROM tokens WHERE secret_hash = ?1", [auth::secret_hash(&secret)], |r| r.get(0))?;
            let earlier = "SELECT id FROM tokens WHERE user_id = ?1 AND kind = ?2 AND name = ?3 AND id != ?4";
            let ours = params![user, TokenKind::Session, SESSION, new];
            tx.execute(
                &format!("UPDATE tokens SET renamed = (SELECT max(renamed) FROM tokens WHERE id IN ({earlier})) WHERE id = ?4"),
                ours,
            )?;
            tx.execute(&format!("UPDATE devices SET session_id = ?4 WHERE session_id IN ({earlier})"), ours)?;
            tx.execute(&format!("DELETE FROM tokens WHERE id IN ({earlier})"), ours)?;
            tx.commit()?;
            // Sync connections of the earlier sessions check their token again, and close.
            hub.changed(&user);
            Ok(secret)
        })
        .await
}

/// A device session's name as said: in local mode, the app's in the language spoken. A server's
/// sessions are named by their devices, 主机 too.
pub(crate) fn device(local_mode: bool, name: String) -> String {
    if local_mode && name == SESSION { tr!("主机") } else { name }
}

/// Makes `dir` and the directories above it that are missing, writable by the user alone: the
/// address file in it says where agents send their token, and the data goes in and out by renames.
pub(crate) fn private_dir(dir: &Path) -> std::io::Result<()> {
    let mut builder = std::fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(dir)
}

/// Makes the database the local user's (docs/local.md#本机用户), and returns their id.
pub(crate) fn local_user(c: &mut Connection, now: i64) -> Result<String, ApiError> {
    let tx = c.transaction()?;
    let users: Vec<(String, bool)> =
        tx.prepare("SELECT id, password_hash = '' FROM users")?.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
    let id = match users.as_slice() {
        [] => auth::create_user(&tx, USERNAME, &tr!("我"), "", false, now)?,
        [(id, true)] => id.clone(),
        [(id, false)] => {
            // A server's: its devices signed in there. Here only the app does, and the devices it pairs.
            tx.execute("DELETE FROM tokens WHERE user_id = ?1 AND kind = ?2", params![id, TokenKind::Session])?;
            id.clone()
        }
        _ => return Err(ApiError::conflict(tr!("数据库里有多个用户，不能在本机使用"))),
    };
    // No password verifies against an empty hash: no one signs in, and nothing needs a password.
    tx.execute(
        "UPDATE users SET username = ?1, display_name = ?2, password_hash = '', is_admin = 0 WHERE id = ?3",
        params![USERNAME, tr!("我"), id],
    )?;
    tx.execute("DELETE FROM invites", [])?;
    // Sealed with a server's key, which the app doesn't have.
    tx.execute("DELETE FROM ai_configs WHERE sealed", [])?;
    tx.commit()?;
    Ok(id)
}

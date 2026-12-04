//! The accounts on the server, as its administrator sees them (docs/design.md#账号): setting someone's
//! password, and deleting an account with all that is theirs.

use axum::extract::{Path, State};
use axum::http::StatusCode;
use nexttodo_core::model::FolderId;
use nexttodo_core::tr;
use rusqlite::{Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::auth::{self, Auth, TokenKind};
use crate::error::{ApiError, Json};
use crate::tools::text::ago;
use crate::{AppState, db, store};

#[derive(Serialize, TS)]
#[ts(export)]
pub struct Account {
    pub id: String,
    pub username: String,
    pub display_name: String,
    pub is_admin: bool,
    pub created_at: i64,
    /// When one of its sessions or API tokens was last used.
    pub last_used_at: Option<i64>,
}

/// Every account, the earliest first.
pub fn accounts(c: &Connection) -> rusqlite::Result<Vec<Account>> {
    c.prepare(
        "SELECT id, username, display_name, is_admin, created_at,
                (SELECT max(last_used_at) FROM tokens WHERE user_id = users.id AND kind != ?1)
         FROM users ORDER BY created_at, username",
    )?
    .query_map([TokenKind::Calendar], |r| {
        Ok(Account {
            id: r.get(0)?,
            username: r.get(1)?,
            display_name: r.get(2)?,
            is_admin: r.get(3)?,
            created_at: r.get(4)?,
            last_used_at: r.get(5)?,
        })
    })?
    .collect()
}

/// `bob（Bob），管理员，3 天前注册，刚刚用过`, for the `users` command.
pub fn describe(a: &Account, now: i64) -> String {
    let parts = [
        Some(tr!("{{v1}}（{{v2}}）", v1 = a.username, v2 = a.display_name)),
        a.is_admin.then(|| tr!("管理员")),
        Some(tr!("{{when}}注册", when = ago(now, a.created_at))),
        a.last_used_at.map(|at| tr!("{{when}}用过", when = ago(now, at))),
    ];
    parts.into_iter().flatten().collect::<Vec<_>>().join(&tr!("，"))
}

/// Deletes account `user` with all that is theirs. What they attached to others' tasks stays with those
/// tasks' owners, and what others took off with those who can undo it; a folder they were the last
/// member of is no longer shared, its tasks assigned to no one; the invite they came with goes, not to
/// be used again. The changes they made go too, some perhaps not yet on others' devices, so everyone's
/// copies download everything again. Returns whom to tell: everyone, and they, signed out.
pub fn delete(c: &mut Connection, user: &str, now: i64) -> Result<Vec<String>, ApiError> {
    // Writing from the start: the `delete-user` command runs beside the server.
    let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let admin: bool = tx
        .query_row("SELECT is_admin FROM users WHERE id = ?1", [user], |r| r.get(0))
        .optional()?
        .ok_or_else(|| ApiError::not_found(tr!("账号不存在")))?;
    if admin && tx.query_row("SELECT count(*) FROM users WHERE is_admin", [], |r| r.get::<_, i64>(0))? == 1 {
        return Err(ApiError::conflict(tr!("不能删除唯一的管理员")));
    }
    tx.execute(
        "UPDATE files SET owner_id = (SELECT t.owner_id FROM attachments a JOIN tasks t ON t.id = a.task_id WHERE a.id = files.id)
         WHERE owner_id = ?1 AND id IN (SELECT a.id FROM attachments a JOIN tasks t ON t.id = a.task_id WHERE t.owner_id != ?1)",
        [user],
    )?;
    // And those others took off, which their changes put back when undone: theirs, the last to. The
    // log is read once, `owner_id` being that of the row with `max(m.seq)` (SQLite's bare columns).
    tx.execute(
        "UPDATE files SET owner_id = taken.owner_id
         FROM (SELECT json_extract(e.value, '$.before.id') AS id, m.owner_id, max(m.seq)
               FROM mutations m, json_each(m.effects) e
               WHERE m.owner_id != ?1 AND json_extract(e.value, '$.kind') = 'attachment' AND json_extract(e.value, '$.after') IS NULL
               GROUP BY 1) AS taken
         WHERE files.id = taken.id AND files.owner_id = ?1 AND files.id NOT IN (SELECT id FROM attachments)",
        [user],
    )?;
    tx.execute(
        "WITH RECURSIVE sub(id) AS (
             SELECT folder_id FROM members m
             WHERE user_id = ?1 AND NOT EXISTS (SELECT 1 FROM members o WHERE o.folder_id = m.folder_id AND o.user_id != ?1)
             UNION SELECT f.id FROM folders f JOIN sub ON f.parent_id = sub.id)
         DELETE FROM assignees WHERE task_id IN (SELECT id FROM tasks WHERE folder_id IN sub)",
        [user],
    )?;
    tx.execute("DELETE FROM invites WHERE used_by = ?1", [user])?;
    // One by one, deepest first: a cascade through a deep tree would hit SQLite's trigger depth limit.
    let folders: Vec<FolderId> = tx
        .prepare(
            "WITH RECURSIVE d(id, depth) AS (SELECT id, 0 FROM folders WHERE owner_id = ?1 AND parent_id IS NULL
                 UNION ALL SELECT f.id, d.depth + 1 FROM folders f JOIN d ON f.parent_id = d.id)
             SELECT id FROM d ORDER BY depth DESC",
        )?
        .query_map([user], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    for f in folders {
        store::delete_folder(&tx, f)?;
    }
    tx.execute("DELETE FROM users WHERE id = ?1", [user])?;
    // Others' files on their tasks, cleared in time as any no longer used.
    tx.execute("UPDATE files SET unused_at = ?1 WHERE unused_at IS NULL AND id NOT IN (SELECT id FROM attachments)", [now])?;
    let cut = db::skip_seq(&tx)?;
    tx.execute("UPDATE users SET pruned_seq = ?1", [cut])?;
    let mut told: Vec<String> = tx.prepare("SELECT id FROM users")?.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
    tx.commit()?;
    told.push(user.to_owned());
    Ok(told)
}

/// Only the administrator, and from a device signed in: it is the server's, not the user's data.
fn admin(auth: &Auth) -> Result<(), ApiError> {
    auth.require_device()?;
    if auth.is_admin { Ok(()) } else { Err(ApiError::forbidden(tr!("仅管理员可以管理账号"))) }
}

pub async fn list(State(st): State<AppState>, auth: Auth) -> Result<Json<Vec<Account>>, ApiError> {
    admin(&auth)?;
    st.db.call(|c| Ok(accounts(c)?)).await.map(Json)
}

#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct SetPassword {
    password: String,
}

pub async fn set_password(
    State(st): State<AppState>,
    auth: Auth,
    Path(id): Path<String>,
    Json(req): Json<SetPassword>,
) -> Result<StatusCode, ApiError> {
    admin(&auth)?;
    if id == auth.user_id {
        return Err(ApiError::invalid(tr!("自己的密码请在“账号”里修改"), None));
    }
    let user = id.clone();
    if !st.db.call(move |c| Ok(c.query_row("SELECT EXISTS (SELECT 1 FROM users WHERE id = ?1)", [user], |r| r.get(0))?)).await? {
        return Err(ApiError::not_found(tr!("账号不存在")));
    }
    auth::reset_password(&st, id.clone(), req.password).await?;
    // Its connections see their sessions gone.
    st.hub.changed(&id);
    Ok(StatusCode::NO_CONTENT)
}

pub async fn remove(State(st): State<AppState>, auth: Auth, Path(id): Path<String>) -> Result<StatusCode, ApiError> {
    admin(&auth)?;
    if id == auth.user_id {
        return Err(ApiError::invalid(tr!("不能删除自己的账号"), None));
    }
    let (now, hub) = (st.clock.now(), st.hub.clone());
    st.db
        .call(move |c| {
            hub.notify(&delete(c, &id, now)?);
            Ok(())
        })
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

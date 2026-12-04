//! Notes for AI organizing, per folder (docs/ai.md#说明).

use std::collections::{HashMap, HashSet};

use axum::extract::State;
use axum::http::StatusCode;
use nexttodo_core::board::Board;
use nexttodo_core::model::{FolderId, NoteText};
use nexttodo_core::tr;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use ts_rs::TS;

use crate::AppState;
use crate::auth::Auth;
use crate::drive::{self, Route};
use crate::error::{ApiError, Json};
use crate::store;

/// Of the user's `notes`, those from the root to `folder`, outermost first, as the model is given them.
pub fn notes_along(board: &Board, notes: &HashMap<Option<FolderId>, NoteText>, folder: Option<FolderId>) -> Vec<Value> {
    let mut along = vec![folder];
    while let Some(Some(f)) = along.last() {
        along.push(board.folder(*f).and_then(|f| f.parent_id));
    }
    along.iter().rev().filter_map(|&f| notes.get(&f).map(|text| json!({ "folder": board.path(f), "text": text }))).collect()
}

/// A note for AI organizing (docs/ai.md#说明): the root's, with no folder, is for every folder.
#[derive(Serialize, Deserialize, TS)]
#[ts(export, rename = "AiNote")]
pub struct Note {
    folder_id: Option<FolderId>,
    text: NoteText,
}

/// The user's notes, of the folders they see.
pub async fn get_notes(State(st): State<AppState>, auth: Auth) -> Result<Json<Vec<Note>>, ApiError> {
    auth.require_device()?;
    st.db
        .call(move |c| {
            let seen: HashSet<FolderId> = store::snapshot(c, &auth.user_id)?.folders.iter().map(|f| f.id).collect();
            let notes = store::ai_notes(c, &auth.user_id)?;
            Ok(notes
                .into_iter()
                .filter(|(f, _)| f.is_none_or(|f| seen.contains(&f)))
                .map(|(folder_id, text)| Note { folder_id, text })
                .collect())
        })
        .await
        .map(Json)
}

/// Puts a note in place of the user's for its folder; an empty one clears it.
pub async fn put_note(State(st): State<AppState>, auth: Auth, Json(note): Json<Note>) -> Result<StatusCode, ApiError> {
    auth.require_device()?;
    let _direct = match st.drive.route().await {
        Route::Drive(d) => {
            d.note(auth.into(), note.folder_id, note.text, Some(tokio::time::Instant::now() + drive::WAIT)).await?;
            return Ok(StatusCode::NO_CONTENT);
        }
        Route::Direct(held) => held,
    };
    let now = st.clock.now();
    st.db
        .call(move |c| {
            set_note(c, &auth.user_id, note.folder_id, &note.text, now)?;
            Ok(StatusCode::NO_CONTENT)
        })
        .await
}

/// Puts `text` in place of `user`'s note for `folder`, which they have to see.
pub(crate) fn set_note(c: &Connection, user: &str, folder: Option<FolderId>, text: &NoteText, now: i64) -> Result<(), ApiError> {
    if let Some(f) = folder
        && !store::snapshot(c, user)?.folders.iter().any(|seen| seen.id == f)
    {
        return Err(ApiError::not_found(tr!("文件夹不存在")));
    }
    Ok(store::set_ai_note(c, user, folder, text, now)?)
}

//! The error shape of the API (`{code, message, details?}`) and a JSON extractor that reports
//! which field was wrong.

use axum::body::Bytes;
use axum::extract::{FromRequest, Request};
use axum::http::{StatusCode, header};
use axum::response::{IntoResponse, Response};
use nexttodo_core::model::{MutationId, TaskId};
use nexttodo_core::tr;
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::Value;
use ts_rs::TS;

/// How errors look in responses and sync messages.
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct ErrorBody {
    pub code: &'static str,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub details: Option<Value>,
}

#[derive(Debug)]
pub struct ApiError {
    status: StatusCode,
    code: &'static str,
    message: String,
    details: Option<Value>,
}

impl ApiError {
    fn new(status: StatusCode, code: &'static str, message: impl Into<String>) -> Self {
        ApiError { status, code, message: message.into(), details: None }
    }

    pub fn invalid(message: impl Into<String>, field: Option<String>) -> Self {
        let mut e = Self::new(StatusCode::BAD_REQUEST, "invalid", message);
        e.details = field.map(|f| serde_json::json!({ "field": f }));
        e
    }

    pub fn unauthenticated(message: impl Into<String>) -> Self {
        Self::new(StatusCode::UNAUTHORIZED, "unauthenticated", message)
    }

    pub fn forbidden(message: impl Into<String>) -> Self {
        Self::new(StatusCode::FORBIDDEN, "forbidden", message)
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new(StatusCode::NOT_FOUND, "not_found", message)
    }

    pub fn conflict(message: impl Into<String>) -> Self {
        Self::new(StatusCode::CONFLICT, "conflict", message)
    }

    /// A sign-in to a server with no account yet: the first administrator is to be made.
    pub fn setup_needed() -> Self {
        Self::new(StatusCode::CONFLICT, "setup_needed", tr!("服务器还没有账号，请先创建管理员"))
    }

    /// Signing in to a desktop in local mode is with a code from it (docs/local/lan.md#配对).
    pub fn pairing_needed() -> Self {
        Self::new(StatusCode::CONFLICT, "pairing_needed", tr!("这是一台电脑上的 NextTodo，请用配对码连接"))
    }

    /// An attachment's file is not on the server: never uploaded, or cleared away unused. The client
    /// uploads it again and sends the same change (docs/web.md#附件).
    pub fn file_missing() -> Self {
        Self::new(StatusCode::NOT_FOUND, "file_missing", tr!("附件的文件不在服务器上，请重新上传"))
    }

    /// Some of a backup's attachments' files were not uploaded for its import (docs/local/backup.md#导入),
    /// or not as the backup has them: `names`.
    pub fn not_uploaded(names: &[&str]) -> Self {
        let shown = names.iter().take(5).copied().collect::<Vec<_>>().join(&tr!("、"));
        let message = if names.len() > 5 {
            tr!("这些附件的文件没有上传成功：{{names}} 等 {{count}} 个", count = names.len(), names = shown)
        } else {
            tr!("这些附件的文件没有上传成功：{{names}}", names = shown)
        };
        Self::invalid(message, Some("files".into()))
    }

    pub fn too_large() -> Self {
        Self::new(StatusCode::PAYLOAD_TOO_LARGE, "too_large", tr!("文件不能超过 20 MB"))
    }

    /// `path` goes around the cycle and ends where it starts; `titles` spells it out for the user.
    pub fn cycle(path: Vec<TaskId>, titles: &str) -> Self {
        let mut e = Self::new(StatusCode::CONFLICT, "cycle", tr!("添加该依赖将形成循环：{{titles}}", titles = titles));
        e.details = Some(serde_json::json!({ "path": path }));
        e
    }

    pub fn folder_cycle() -> Self {
        Self::new(StatusCode::CONFLICT, "folder_cycle", tr!("文件夹不能移入自身或其子文件夹"))
    }

    /// A model's API failed to answer as asked.
    pub fn too_many(message: impl Into<String>) -> Self {
        Self::new(StatusCode::TOO_MANY_REQUESTS, "too_many", message)
    }

    pub fn upstream(message: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_GATEWAY, "upstream", message)
    }

    pub fn resync() -> Self {
        Self::new(StatusCode::GONE, "resync", tr!("本地数据已过期，需要重新下载"))
    }

    /// The server failed; what went wrong is in the log.
    pub fn internal() -> Self {
        Self::new(StatusCode::INTERNAL_SERVER_ERROR, "internal", tr!("服务器错误，请稍后重试"))
    }

    /// The drive's folder has data: syncing with it replaces this device's, which is asked first
    /// (docs/local/drive.md#开启).
    pub fn drive_has_data() -> Self {
        Self::new(StatusCode::CONFLICT, "has_data", tr!("网盘的这个文件夹里已有数据：开启会用它替换这台设备上的全部数据"))
    }

    /// Files of attachments in use are in the drive only, and can't be downloaded now: stopping
    /// syncing anyway leaves them unreadable here, which is asked first (docs/local/drive.md#停止).
    pub fn files_not_here() -> Self {
        Self::new(StatusCode::CONFLICT, "files_not_here", tr!("部分附件的文件尚未从网盘下载，现在停止同步将无法打开这些附件"))
    }

    /// What was asked could not be done for now, and nothing came of it: the drive local mode syncs
    /// through was out of reach (docs/local/drive.md#排定先后).
    pub fn unavailable(message: impl Into<String>) -> Self {
        Self::new(StatusCode::SERVICE_UNAVAILABLE, "unavailable", message)
    }

    /// A write went to the drive, which did not answer in time: it may be made. Change `id`, sent
    /// again as the same change, is made once at most, and answered as it was (docs/agent.md#重试);
    /// without one, it is a note for AI organizing, the same however often it is saved.
    pub fn outcome_unknown(id: Option<MutationId>) -> Self {
        let message = match id {
            Some(_) => tr!("网盘没有回应，这次改动可能已经生效：用同一个改动 ID 重发，生效过的不会再生效一次"),
            None => tr!("网盘没有回应，可能已经保存：再保存一次也一样"),
        };
        let mut e = Self::new(StatusCode::SERVICE_UNAVAILABLE, "outcome_unknown", message);
        e.details = id.map(|id| serde_json::json!({ "mutation_id": id }));
        e
    }
}

/// Words for the user about a failure, in their language (docs/design/languages.md#实现): what
/// `for_user` tells them, the rest of a failure going only to the log.
#[derive(Debug)]
pub struct Said {
    words: String,
    cause: Option<anyhow::Error>,
}

impl Said {
    pub fn new(words: String) -> Self {
        Said { words, cause: None }
    }
}

impl std::fmt::Display for Said {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.words)
    }
}

impl std::error::Error for Said {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        self.cause.as_ref().map(|cause| cause.as_ref() as _)
    }
}

/// Puts words for the user on a failure, as `anyhow::Context` puts others.
pub trait Say<T> {
    fn said(self, words: impl FnOnce() -> String) -> anyhow::Result<T>;
}

impl<T, E: Into<anyhow::Error>> Say<T> for Result<T, E> {
    fn said(self, words: impl FnOnce() -> String) -> anyhow::Result<T> {
        self.map_err(|cause| Said { words: words(), cause: Some(cause.into()) }.into())
    }
}

impl<T> Say<T> for Option<T> {
    fn said(self, words: impl FnOnce() -> String) -> anyhow::Result<T> {
        self.ok_or_else(|| Said::new(words()).into())
    }
}

/// What to tell the user of `e`, which made `what` fail, as docs/ui.md#文案 has it: `what` failed,
/// then why in words for them: those `e` says to them (`Said`, `ApiError`, `db::Newer`), and what the system's own words after them mean,
/// for the common failures of files. Without any, that it may be tried again. The system's words go to
/// the log, where they help: to the user they mean little. The log says where it failed, not `what`,
/// which is in the user's language.
#[track_caller]
pub fn for_user(what: &str, e: &(dyn std::error::Error + 'static)) -> String {
    let chain = || std::iter::successors(Some(e), |e| e.source());
    tracing::warn!("{}: {}", std::panic::Location::caller(), chain().map(ToString::to_string).collect::<Vec<_>>().join(": "));
    let said = chain().filter_map(|e| {
        if let Some(said) = e.downcast_ref::<Said>() {
            Some(said.words.clone())
        } else if let Some(api) = e.downcast_ref::<ApiError>() {
            Some(api.message.clone())
        } else {
            e.downcast_ref::<crate::db::Newer>().map(ToString::to_string)
        }
    });
    let why: Vec<String> = said.chain(chain().find_map(meaning)).collect();
    match why.is_empty() {
        true => tr!("{{what}}失败，请稍后重试", what = what),
        false => tr!("{{what}}失败：{{why}}", what = what, why = why.join(&tr!("："))),
    }
}

/// What a failure of files means, in words for the user.
fn meaning(e: &(dyn std::error::Error + 'static)) -> Option<String> {
    use std::io::ErrorKind;
    if let Some(e) = e.downcast_ref::<std::io::Error>() {
        return match e.kind() {
            ErrorKind::PermissionDenied | ErrorKind::ReadOnlyFilesystem => Some(tr!("没有权限访问这个位置")),
            ErrorKind::StorageFull | ErrorKind::QuotaExceeded => Some(tr!("存储空间不足")),
            ErrorKind::NotFound => Some(tr!("文件不存在")),
            _ => None,
        };
    }
    match e.downcast_ref::<rusqlite::Error>()?.sqlite_error_code()? {
        rusqlite::ErrorCode::DiskFull => Some(tr!("存储空间不足")),
        rusqlite::ErrorCode::ReadOnly | rusqlite::ErrorCode::PermissionDenied => Some(tr!("没有权限访问这个位置")),
        _ => None,
    }
}

impl ApiError {
    /// The message, with the field it is about when there is one.
    pub fn describe(&self) -> String {
        let detail = |key: &str| self.details.as_ref().and_then(|d| d[key].as_str());
        match (detail("field"), detail("mutation_id")) {
            (Some(field), _) => format!("{}（{field}）", self.message),
            // What a tool is sent again with.
            (None, Some(id)) => format!("{}（request_id：{id}）", self.message),
            (None, None) => self.message.clone(),
        }
    }
}

impl std::fmt::Display for ApiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for ApiError {}

impl From<rusqlite::Error> for ApiError {
    fn from(e: rusqlite::Error) -> Self {
        tracing::error!(error = %e, "database error");
        Self::internal()
    }
}

impl From<std::io::Error> for ApiError {
    fn from(e: std::io::Error) -> Self {
        tracing::error!(error = %e, "file error");
        Self::internal()
    }
}

impl From<serde_json::Error> for ApiError {
    fn from(e: serde_json::Error) -> Self {
        tracing::error!(error = %e, "stored JSON error");
        Self::internal()
    }
}

impl ApiError {
    pub fn code(&self) -> &'static str {
        self.code
    }

    pub fn body(&self) -> ErrorBody {
        ErrorBody { code: self.code, message: self.message.clone(), details: self.details.clone() }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.status, axum::Json(self.body())).into_response()
    }
}

/// Reads a value that came from outside; bad input becomes a 400 naming the field.
pub fn from_value<T: DeserializeOwned>(value: Value) -> Result<T, ApiError> {
    serde_path_to_error::deserialize(value).map_err(|e| {
        let path = e.path().to_string();
        ApiError::invalid(e.inner().to_string(), (path != ".").then_some(path))
    })
}

/// JSON body extractor and response. Bad input becomes a 400 naming the field, like `ops[0].due`.
///
/// Like axum's own, it insists on `Content-Type: application/json`: a cross-site form cannot send
/// that, which keeps other sites from posting to the API with the user's cookie.
pub struct Json<T>(pub T);

impl<S: Send + Sync, T: DeserializeOwned> FromRequest<S> for Json<T> {
    type Rejection = ApiError;

    async fn from_request(req: Request, state: &S) -> Result<Self, ApiError> {
        let is_json = req
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| v.split(';').next().is_some_and(|m| m.trim().eq_ignore_ascii_case("application/json")));
        if !is_json {
            return Err(ApiError::invalid(tr!("请求体须为 JSON，并设置 Content-Type: application/json"), None));
        }
        let bytes = Bytes::from_request(req, state).await.map_err(|e| ApiError::invalid(e.body_text(), None))?;
        let de = &mut serde_json::Deserializer::from_slice(&bytes);
        let value = serde_path_to_error::deserialize(&mut *de).map_err(|e| {
            let path = e.path().to_string();
            let message = e.inner().to_string();
            // serde_json appends the position, which means nothing to the user
            let message = message.rsplit_once(" at line ").map_or(message.as_str(), |(m, _)| m).to_owned();
            ApiError::invalid(message, (path != ".").then_some(path))
        })?;
        de.end().map_err(|_| ApiError::invalid(tr!("请求体在 JSON 之后含有多余内容"), None))?;
        Ok(Json(value))
    }
}

impl<T: Serialize> IntoResponse for Json<T> {
    fn into_response(self) -> Response {
        axum::Json(self.0).into_response()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tells_the_user_ours_not_the_systems() {
        let denied = || std::io::Error::new(std::io::ErrorKind::PermissionDenied, "Permission denied (os error 13)");
        let ours = Err::<(), _>(denied()).said(|| "备份失败".into()).unwrap_err();
        assert_eq!(for_user("恢复", ours.as_ref()), "恢复失败：备份失败：没有权限访问这个位置");
        let bare = for_user("读取备份", &std::io::Error::other("unexpected end of file"));
        assert_eq!(bare, "读取备份失败，请稍后重试");
        let written = anyhow::Error::new(Said::new("这不是 NextTodo 的备份，或者文件已损坏".into()));
        assert_eq!(for_user("读取备份", written.as_ref()), "读取备份失败：这不是 NextTodo 的备份，或者文件已损坏");
    }
}

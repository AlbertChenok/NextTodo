//! Accounts, sessions, API tokens and invites.

use std::sync::LazyLock;

use argon2::Argon2;
use argon2::password_hash::phc::PasswordHash;
use argon2::password_hash::{PasswordHasher, PasswordVerifier};
use axum::extract::{FromRequestParts, Path, State};
use axum::http::request::Parts;
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use nexttodo_core::i18n;
use nexttodo_core::model::{DeviceName as Named, Language, MutationId, line};
use nexttodo_core::ops::{Mutation, Op};
use nexttodo_core::tr;
use rusqlite::types::{FromSql, FromSqlError, FromSqlResult, ToSqlOutput, ValueRef};
use rusqlite::{Connection, OptionalExtension, ToSql, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::sync::Semaphore;
use ts_rs::TS;
use uuid::Uuid;

use crate::AppState;
use crate::error::{ApiError, Json};
use crate::mutate::{self, Actor};
use crate::store;
use crate::sync;

const COOKIE: &str = "nt_session";
const BASE62: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
/// Skip writing `last_used_at` when it was updated less than this long ago.
const LAST_USED_RESOLUTION_MS: i64 = 60_000;

pub(crate) fn random_string(len: usize) -> String {
    (0..len).map(|_| char::from(BASE62[rand::random_range(0..BASE62.len())])).collect()
}

/// What a setup code is made of: no 0, O, 1, I or L, which are read wrong for each other.
const SETUP: &[u8] = b"23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/// A code to make the first administrator with, for a server with no account yet to log
/// (docs/deploy.md#第一个管理员).
pub fn setup_code() -> String {
    (0..8).map(|_| char::from(SETUP[rand::random_range(0..SETUP.len())])).collect()
}

pub fn no_account(c: &Connection) -> rusqlite::Result<bool> {
    c.query_row("SELECT NOT EXISTS (SELECT 1 FROM users)", [], |r| r.get(0))
}

/// 43 base62 characters carry 256 bits.
fn new_secret() -> String {
    format!("nt_{}", random_string(43))
}

pub(crate) fn secret_hash(secret: &str) -> Vec<u8> {
    Sha256::digest(secret.as_bytes()).to_vec()
}

fn hash_password(password: &str) -> String {
    Argon2::default().hash_password(password.as_bytes()).expect("argon2 hashing").to_string()
}

fn verify_password(password: &str, hash: &str) -> bool {
    PasswordHash::new(hash).is_ok_and(|h| Argon2::default().verify_password(password.as_bytes(), &h).is_ok())
}

/// Checked when the username does not exist, so that a failed login takes as long either way.
static DUMMY_HASH: LazyLock<String> = LazyLock::new(|| hash_password(&random_string(16)));

/// Each password hash takes about 19 MiB and tens of milliseconds. Anyone can ask for one by trying
/// to log in, so only this many run at once and the rest wait their turn.
static HASHING: Semaphore = Semaphore::const_new(2);

/// Runs password hashing or verification on a blocking thread, a few at a time. The permit stays
/// with the work, so a request that is cancelled midway still counts until its hashing is done.
async fn hashing<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> T {
    let permit = HASHING.acquire().await.expect("the semaphore is never closed");
    crate::spawn_blocking(move || {
        let _permit = permit;
        f()
    })
    .await
    .expect("hashing task panicked")
}

macro_rules! field {
    ($name:ident, $check:expr) => {
        #[derive(Deserialize, TS)]
        #[serde(try_from = "String")]
        #[ts(type = "string")]
        pub struct $name(String);

        impl TryFrom<String> for $name {
            type Error = String;

            fn try_from(s: String) -> Result<Self, String> {
                let check: fn(String) -> Result<String, String> = $check;
                check(s).map(Self)
            }
        }
    };
}

field!(Username, |s| if (3..=32).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_') {
    Ok(s)
} else {
    Err(tr!("用户名须为 3–32 位字母、数字或下划线"))
});
field!(Password, |s| match s.chars().count() {
    0 => Err(tr!("密码不能为空")),
    1..=128 => Ok(s),
    _ => Err(tr!("密码最多 128 位")),
});
field!(DisplayName, |s| line(s, || tr!("显示名"), 50));
field!(DeviceName, |s| line(s, || tr!("设备名"), 100));
field!(TokenName, |s| line(s, || tr!("令牌名"), 50));
field!(LinkName, |s| line(s, || tr!("名字"), 50));

macro_rules! sql_enum {
    ($name:ident { $($variant:ident = $text:literal),* }) => {
        #[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
        #[serde(rename_all = "lowercase")]
        #[ts(export)]
        pub enum $name { $($variant),* }

        impl ToSql for $name {
            fn to_sql(&self) -> rusqlite::Result<ToSqlOutput<'_>> {
                Ok(match self { $(Self::$variant => $text),* }.into())
            }
        }

        impl FromSql for $name {
            fn column_result(v: ValueRef<'_>) -> FromSqlResult<Self> {
                match v.as_str()? { $($text => Ok(Self::$variant),)* _ => Err(FromSqlError::InvalidType) }
            }
        }
    };
}

sql_enum!(Scope { Read = "read", Write = "write" });
// `Calendar` tokens only read the calendar to subscribe to (docs/design/ical.md), with no other API.
sql_enum!(TokenKind { Session = "session", Api = "api", Calendar = "calendar" });

/// The authenticated caller.
#[derive(Clone)]
pub struct Auth {
    pub user_id: String,
    pub token_id: String,
    pub kind: TokenKind,
    pub scope: Scope,
    pub name: String,
    pub is_admin: bool,
    /// What the server writes for them in (docs/design/languages.md#用哪种).
    pub language: Language,
}

impl Auth {
    /// The source recorded on changes: the token name for API tokens, none for the user's own devices.
    pub fn via(&self) -> Option<&str> {
        (self.kind == TokenKind::Api).then_some(self.name.as_str())
    }

    pub fn require_write(&self) -> Result<(), ApiError> {
        if self.scope == Scope::Write { Ok(()) } else { Err(ApiError::forbidden(tr!("此令牌为只读"))) }
    }

    /// For what only the user's own devices do, such as handling the keys of their AI models.
    pub fn require_device(&self) -> Result<(), ApiError> {
        if self.kind == TokenKind::Session { Ok(()) } else { Err(ApiError::forbidden(tr!("只能在已登录的设备上使用"))) }
    }

    fn require_session(&self) -> Result<(), ApiError> {
        if self.kind == TokenKind::Session {
            Ok(())
        } else {
            Err(ApiError::forbidden(tr!("令牌和邀请码只能在已登录的设备上管理")))
        }
    }
}

pub fn presented_secret(headers: &HeaderMap) -> Option<String> {
    let bearer = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("Bearer "));
    if let Some(secret) = bearer {
        return Some(secret.trim().to_owned());
    }
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .find_map(|pair| pair.trim().strip_prefix("nt_session="))
        .map(str::to_owned)
}

impl FromRequestParts<AppState> for Auth {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        let secret = presented_secret(&parts.headers).ok_or_else(|| ApiError::unauthenticated(tr!("请先登录")))?;
        authenticate(state, secret, asked(&parts.headers)).await
    }
}

/// The language a request asks for in `Accept-Language`, which the apps set to the interface's: the
/// first, or English where there is no translation into it, as with the systems'
/// (docs/design/languages.md#用哪种).
pub fn asked(headers: &HeaderMap) -> Option<Language> {
    let first = headers.get(header::ACCEPT_LANGUAGE)?.to_str().ok()?.split([',', ';', '-', '_']).next()?;
    Some(i18n::language(&first.trim().to_ascii_lowercase()).unwrap_or(Language::En))
}

/// The language the server writes in for a user: theirs if they set one, else the one asked for, else
/// that of the device they opened last.
pub fn language_of(set: Option<Language>, asked: Option<Language>, system: Option<Language>) -> Language {
    set.or(asked).or(system).unwrap_or(Language::Zh)
}

/// The caller holding this token secret, a request asking for `asked`; answers it in their language
/// from here on.
pub async fn authenticate(state: &AppState, secret: String, asked: Option<Language>) -> Result<Auth, ApiError> {
    let now = state.clock.now();
    let auth = state
        .db
        .call(move |c| {
            let (auth, last_used): (Auth, Option<i64>) = c
                .query_row(
                    "SELECT t.id, t.user_id, t.kind, t.scope, t.name, u.is_admin, t.last_used_at,
                            u.prefs ->> 'language', u.prefs ->> 'system_language'
                         FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.secret_hash = ?1 AND t.kind != ?2",
                    params![secret_hash(&secret), TokenKind::Calendar],
                    |r| {
                        let known = |i| r.get::<_, Option<String>>(i).map(|code| code.as_deref().and_then(i18n::language));
                        let auth = Auth {
                            token_id: r.get(0)?,
                            user_id: r.get(1)?,
                            kind: r.get(2)?,
                            scope: r.get(3)?,
                            name: r.get(4)?,
                            is_admin: r.get(5)?,
                            language: language_of(known(7)?, asked, known(8)?),
                        };
                        Ok((auth, r.get(6)?))
                    },
                )
                .optional()?
                .ok_or_else(|| ApiError::unauthenticated(tr!("登录已失效，请重新登录")))?;
            used(c, &auth.token_id, last_used, now)?;
            Ok(auth)
        })
        .await?;
    i18n::answer_in(auth.language);
    Ok(auth)
}

/// Whose calendar the secret of a `calendar` token reads; answers in their language from here on, that
/// of the device they opened last unless they set one: a calendar app isn't one of their devices.
pub async fn calendar_user(state: &AppState, secret: String) -> Result<String, ApiError> {
    let now = state.clock.now();
    let (user, language) = state
        .db
        .call(move |c| {
            let (id, user, last_used, set, system): (String, String, Option<i64>, Option<String>, Option<String>) = c
                .query_row(
                    "SELECT t.id, t.user_id, t.last_used_at, u.prefs ->> 'language', u.prefs ->> 'system_language'
                         FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.secret_hash = ?1 AND t.kind = ?2",
                    params![secret_hash(&secret), TokenKind::Calendar],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
                )
                .optional()?
                .ok_or_else(|| ApiError::unauthenticated(tr!("订阅链接不对或已停用")))?;
            used(c, &id, last_used, now)?;
            Ok((user, language_of(set.as_deref().and_then(i18n::language), None, system.as_deref().and_then(i18n::language))))
        })
        .await?;
    i18n::answer_in(language);
    Ok(user)
}

/// Notes that token `id` was used `now`, last `last_used`: once a minute at most.
fn used(c: &Connection, id: &str, last_used: Option<i64>, now: i64) -> rusqlite::Result<()> {
    if last_used.is_none_or(|t| now - t >= LAST_USED_RESOLUTION_MS) {
        c.execute("UPDATE tokens SET last_used_at = ?1 WHERE id = ?2", params![now, id])?;
    }
    Ok(())
}

#[derive(Serialize, TS)]
#[ts(export)]
pub struct User {
    id: String,
    username: String,
    display_name: String,
    is_admin: bool,
    /// The user of an app in local mode (docs/local.md#本机用户), also on the devices that connect
    /// to it (docs/local/lan.md): no password, and the backups are the app's.
    local: bool,
    /// The address the user verified for email reminders, and whether they are on
    /// (docs/design/email.md#用户的设置).
    email: Option<String>,
    email_reminders: bool,
}

pub(crate) fn load_user(c: &Connection, id: &str) -> rusqlite::Result<User> {
    // The local user's password is the empty hash (local::local_user).
    let sql = "SELECT id, username, display_name, is_admin, password_hash = '', email, email_reminders FROM users WHERE id = ?1";
    c.query_row(sql, [id], |r| {
        Ok(User {
            id: r.get(0)?,
            username: r.get(1)?,
            display_name: r.get(2)?,
            is_admin: r.get(3)?,
            local: r.get(4)?,
            email: r.get(5)?,
            email_reminders: r.get(6)?,
        })
    })
}

pub(crate) fn create_user(
    c: &Connection,
    username: &str,
    display_name: &str,
    password_hash: &str,
    is_admin: bool,
    now: i64,
) -> Result<String, ApiError> {
    let taken: bool = c.query_row("SELECT EXISTS (SELECT 1 FROM users WHERE username = ?1)", [username], |r| r.get(0))?;
    if taken {
        return Err(ApiError::conflict(tr!("用户名已被占用")));
    }
    let id = Uuid::now_v7().to_string();
    c.execute(
        "INSERT INTO users (id, username, display_name, password_hash, is_admin, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![id, username, display_name, password_hash, is_admin, now],
    )?;
    Ok(id)
}

/// Creates an administrator; used by the `create-admin` command.
pub async fn create_admin(state: &AppState, username: String, display_name: String, password: String) -> Result<(), ApiError> {
    let username = Username::try_from(username).map_err(|m| ApiError::invalid(m, Some("username".into())))?;
    let display_name = DisplayName::try_from(display_name).map_err(|m| ApiError::invalid(m, Some("display_name".into())))?;
    let password = Password::try_from(password).map_err(|m| ApiError::invalid(m, Some("password".into())))?;
    let hash = hashing(move || hash_password(&password.0)).await;
    let now = state.clock.now();
    state.db.call(move |c| create_user(c, &username.0, &display_name.0, &hash, true, now).map(drop)).await
}

/// The id of the user named `username`; used by the `reset-password` command.
pub async fn user_named(state: &AppState, username: String) -> Result<String, ApiError> {
    state
        .db
        .call(move |c| {
            c.query_row("SELECT id FROM users WHERE username = ?1", [&username], |r| r.get::<_, String>(0))
                .optional()?
                .ok_or_else(|| ApiError::not_found(tr!("没有用户“{{username}}”", username = username)))
        })
        .await
}

/// Sets the password of a user who has forgotten it, and signs out their devices as changing it
/// does; used by the `reset-password` command. API tokens keep working.
pub async fn reset_password(state: &AppState, user_id: String, password: String) -> Result<(), ApiError> {
    let password = Password::try_from(password).map_err(|m| ApiError::invalid(m, Some("password".into())))?;
    let hash = hashing(move || hash_password(&password.0)).await;
    state
        .db
        .call(move |c| {
            let tx = c.transaction()?;
            tx.execute("UPDATE users SET password_hash = ?1 WHERE id = ?2", params![hash, user_id])?;
            tx.execute("DELETE FROM tokens WHERE user_id = ?1 AND kind = ?2", params![user_id, TokenKind::Session])?;
            tx.commit()?;
            Ok(())
        })
        .await
}

#[derive(Serialize, TS)]
#[ts(export)]
struct Session {
    secret: String,
    user: User,
}

pub(crate) fn create_session(c: &Connection, user_id: &str, device: &str, now: i64) -> rusqlite::Result<String> {
    let secret = new_secret();
    c.execute(
        "INSERT INTO tokens (id, user_id, kind, name, scope, secret_hash, created_at, last_used_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
        params![Uuid::now_v7().to_string(), user_id, TokenKind::Session, device, Scope::Write, secret_hash(&secret), now],
    )?;
    Ok(secret)
}

fn with_session_cookie(headers: &HeaderMap, session: Session) -> Response {
    ([(header::SET_COOKIE, cookie(headers, &session.secret, 34_560_000))], Json(session)).into_response()
}

/// The session cookie, `Secure` unless the page is on plain HTTP (a server used without HTTPS,
/// docs/design.md#直接用-http): its browser would not keep it then. Browsers say which page it is in
/// `Origin` on any request that changes something.
fn cookie(headers: &HeaderMap, value: &str, max_age: u32) -> HeaderValue {
    let plain = headers.get(header::ORIGIN).is_some_and(|o| o.as_bytes().starts_with(b"http://"));
    let secure = if plain { "" } else { " Secure;" };
    HeaderValue::from_str(&format!("{COOKIE}={value}; HttpOnly;{secure} SameSite=Lax; Path=/; Max-Age={max_age}")).expect("cookie is ASCII")
}

#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Login {
    username: String,
    password: String,
    device: DeviceName,
}

pub async fn login(State(st): State<AppState>, headers: HeaderMap, Json(req): Json<Login>) -> Result<Response, ApiError> {
    // No one has a password there.
    if st.local.is_some() {
        return Err(ApiError::pairing_needed());
    }
    let username = req.username;
    let found: Option<(String, String)> = st
        .db
        .call(move |c| {
            Ok(c.query_row("SELECT id, password_hash FROM users WHERE username = ?1", [username], |r| Ok((r.get(0)?, r.get(1)?)))
                .optional()?)
        })
        .await?;
    let (password, stored) = (req.password, found.as_ref().map(|(_, h)| h.clone()));
    // The dummy hash is made on first use, so that goes inside the limit too.
    let matches = hashing(move || verify_password(&password, stored.as_deref().unwrap_or(&DUMMY_HASH))).await;
    let Some((user_id, verified)) = found.filter(|_| matches) else {
        return Err(if st.db.call(|c| Ok(no_account(c)?)).await? {
            ApiError::setup_needed()
        } else {
            ApiError::unauthenticated(tr!("用户名或密码错误"))
        });
    };
    let (now, device) = (st.clock.now(), req.device.0);
    let session = st
        .db
        .call(move |c| {
            // The password may have changed while this one was being checked.
            let current: String = c.query_row("SELECT password_hash FROM users WHERE id = ?1", [&user_id], |r| r.get(0))?;
            if current != verified {
                return Err(ApiError::unauthenticated(tr!("用户名或密码错误")));
            }
            let secret = create_session(c, &user_id, &device, now)?;
            Ok(Session { secret, user: load_user(c, &user_id)? })
        })
        .await?;
    Ok(with_session_cookie(&headers, session))
}

#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Pair {
    code: String,
    device: DeviceName,
}

/// Signs another device in as the local user, with the code shown on the desktop (docs/local/lan.md#配对).
pub async fn pair(State(st): State<AppState>, headers: HeaderMap, Json(req): Json<Pair>) -> Result<Response, ApiError> {
    if st.local.is_none() {
        return Err(ApiError::not_found(tr!("接口不存在")));
    }
    let now = st.clock.now();
    if !st.pairing.redeem(&req.code, now) {
        return Err(ApiError::invalid(tr!("配对码不对或已过期，请在电脑上重新添加设备"), Some("code".into())));
    }
    let device = req.device.0;
    let session = st
        .db
        .call(move |c| {
            // Local mode has the one user.
            let user: String = c.query_row("SELECT id FROM users", [], |r| r.get(0))?;
            let secret = create_session(c, &user, &device, now)?;
            Ok(Session { secret, user: load_user(c, &user)? })
        })
        .await?;
    Ok(with_session_cookie(&headers, session))
}

#[derive(Serialize, TS)]
#[ts(export)]
pub struct SetupNeeded {
    needed: bool,
    /// Signing in is with a code from the desktop, which other devices connect to (docs/local/lan.md).
    pairing: bool,
}

pub async fn setup_needed(State(st): State<AppState>) -> Result<Json<SetupNeeded>, ApiError> {
    let pairing = st.local.is_some();
    st.db.call(move |c| Ok(SetupNeeded { needed: no_account(c)?, pairing })).await.map(Json)
}

#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Setup {
    code: String,
    username: Username,
    password: Password,
    display_name: DisplayName,
    device: DeviceName,
}

/// The first administrator, made with the code the server logged as it started with no account, and
/// signed in.
pub async fn setup(State(st): State<AppState>, headers: HeaderMap, Json(req): Json<Setup>) -> Result<Response, ApiError> {
    let Setup { code, username, password, display_name, device } = req;
    let taken = || ApiError::conflict(tr!("服务器已经有账号，请登录"));
    // Checked before the costly hashing, and again in the transaction that makes it.
    if !st.db.call(|c| Ok(no_account(c)?)).await? {
        return Err(taken());
    }
    if st.setup.as_deref() != Some(code.trim().to_uppercase().as_str()) {
        return Err(ApiError::invalid(tr!("设置码不对，请看服务端日志里最新的一个"), Some("code".into())));
    }
    let hash = hashing(move || hash_password(&password.0)).await;
    let now = st.clock.now();
    let session = st
        .db
        .call(move |c| {
            // Writing from the start: `create-admin`, another process, may make one after a deferred read.
            let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            if !no_account(&tx)? {
                return Err(taken());
            }
            let user_id = create_user(&tx, &username.0, &display_name.0, &hash, true, now)?;
            let secret = create_session(&tx, &user_id, &device.0, now)?;
            let user = load_user(&tx, &user_id)?;
            tx.commit()?;
            Ok(Session { secret, user })
        })
        .await?;
    Ok(with_session_cookie(&headers, session))
}

#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Register {
    invite: String,
    username: Username,
    password: Password,
    display_name: DisplayName,
    device: DeviceName,
}

fn check_invite(c: &Connection, code: &str) -> Result<(), ApiError> {
    let used_by: Option<Option<String>> = c.query_row("SELECT used_by FROM invites WHERE code = ?1", [code], |r| r.get(0)).optional()?;
    match used_by {
        None => Err(ApiError::not_found(tr!("邀请码不存在"))),
        Some(Some(_)) => Err(ApiError::conflict(tr!("邀请码已被使用"))),
        Some(None) => Ok(()),
    }
}

pub async fn register(State(st): State<AppState>, headers: HeaderMap, Json(req): Json<Register>) -> Result<Response, ApiError> {
    let Register { invite, username, password, display_name, device } = req;
    // Checked before the costly hashing, and again in the transaction that uses it up.
    let code = invite.clone();
    st.db.call(move |c| check_invite(c, &code)).await?;
    let hash = hashing(move || hash_password(&password.0)).await;
    let now = st.clock.now();
    let session = st
        .db
        .call(move |c| {
            let tx = c.transaction()?;
            check_invite(&tx, &invite)?;
            let user_id = create_user(&tx, &username.0, &display_name.0, &hash, false, now)?;
            tx.execute("UPDATE invites SET used_by = ?1, used_at = ?2 WHERE code = ?3", params![user_id, now, invite])?;
            let secret = create_session(&tx, &user_id, &device.0, now)?;
            let user = load_user(&tx, &user_id)?;
            tx.commit()?;
            Ok(Session { secret, user })
        })
        .await?;
    Ok(with_session_cookie(&headers, session))
}

pub async fn logout(State(st): State<AppState>, auth: Auth, headers: HeaderMap) -> Result<Response, ApiError> {
    auth.require_session()?;
    let hub = st.hub.clone();
    st.db
        .call(move |c| {
            c.execute("DELETE FROM tokens WHERE id = ?1", [auth.token_id])?;
            // Open sync connections check their token again and close.
            hub.changed(&auth.user_id);
            Ok(())
        })
        .await?;
    Ok((StatusCode::NO_CONTENT, [(header::SET_COOKIE, cookie(&headers, "", 0))]).into_response())
}

pub async fn me(State(st): State<AppState>, auth: Auth) -> Result<Json<User>, ApiError> {
    st.db.call(move |c| Ok(load_user(c, &auth.user_id)?)).await.map(Json)
}

#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Profile {
    #[serde(default)]
    #[ts(optional)]
    display_name: Option<DisplayName>,
    #[serde(default)]
    #[ts(optional)]
    email_reminders: Option<bool>,
}

/// Changes the user's display name, which the people they share folders with see too, or turns email
/// reminders on or off: on only with an address verified (docs/design/email.md#用户的设置).
pub async fn update_me(State(st): State<AppState>, auth: Auth, Json(req): Json<Profile>) -> Result<Json<User>, ApiError> {
    auth.require_session()?;
    let (hub, now) = (st.hub.clone(), st.clock.now());
    st.db
        .call(move |c| {
            let tx = c.transaction()?;
            if let Some(on) = req.email_reminders {
                let set = "UPDATE users SET email_reminders = ?1 WHERE id = ?2 AND (NOT ?1 OR email IS NOT NULL)";
                if tx.execute(set, params![on, auth.user_id])? == 0 {
                    return Err(ApiError::invalid(tr!("须先验证邮箱"), Some("email_reminders".into())));
                }
            }
            let before = store::person(&tx, &auth.user_id)?;
            let recorded = match req.display_name.filter(|name| name.0 != before.display_name) {
                Some(name) => {
                    tx.execute("UPDATE users SET display_name = ?1 WHERE id = ?2", params![name.0, auth.user_id])?;
                    let after = store::person(&tx, &auth.user_id)?;
                    let actor = Actor { user: &auth.user_id, token_id: &auth.token_id, via: None };
                    Some(mutate::renamed(&tx, &actor, before, after, now)?)
                }
                None => None,
            };
            let user = load_user(&tx, &auth.user_id)?;
            tx.commit()?;
            if let Some(recorded) = recorded {
                hub.notify(&recorded.to);
            }
            Ok(user)
        })
        .await
        .map(Json)
}

#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct NewPassword {
    old_password: String,
    new_password: Password,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PasswordCheck {
    password: String,
}

/// Says whether `password` is the user's: the privacy lock unlocks with it (docs/design.md#隐私锁).
pub async fn verify(State(st): State<AppState>, auth: Auth, Json(req): Json<PasswordCheck>) -> Result<StatusCode, ApiError> {
    auth.require_device()?;
    let user_id = auth.user_id;
    let stored: String =
        st.db.call(move |c| Ok(c.query_row("SELECT password_hash FROM users WHERE id = ?1", [user_id], |r| r.get(0))?)).await?;
    if !hashing(move || verify_password(&req.password, &stored)).await {
        return Err(ApiError::invalid(tr!("密码错误"), Some("password".into())));
    }
    Ok(StatusCode::NO_CONTENT)
}

/// Changes the password and signs out the user's other devices; API tokens keep working.
pub async fn change_password(State(st): State<AppState>, auth: Auth, Json(req): Json<NewPassword>) -> Result<StatusCode, ApiError> {
    auth.require_session()?;
    let user_id = auth.user_id.clone();
    let stored: String =
        st.db.call(move |c| Ok(c.query_row("SELECT password_hash FROM users WHERE id = ?1", [user_id], |r| r.get(0))?)).await?;
    let NewPassword { old_password, new_password } = req;
    let verified = stored.clone();
    let hash = hashing(move || verify_password(&old_password, &verified).then(|| hash_password(&new_password.0))).await;
    let hash = hash.ok_or_else(|| ApiError::invalid(tr!("当前密码错误"), Some("old_password".into())))?;
    let hub = st.hub.clone();
    st.db
        .call(move |c| {
            let tx = c.transaction()?;
            // While hashing, this session may have been signed out, or the password changed from
            // another device; then the old password checked above no longer counts.
            let signed_in: bool = tx.query_row("SELECT EXISTS (SELECT 1 FROM tokens WHERE id = ?1)", [&auth.token_id], |r| r.get(0))?;
            if !signed_in {
                return Err(ApiError::unauthenticated(tr!("登录已失效，请重新登录")));
            }
            let changed = tx
                .execute("UPDATE users SET password_hash = ?1 WHERE id = ?2 AND password_hash = ?3", params![hash, auth.user_id, stored])?;
            if changed == 0 {
                return Err(ApiError::conflict(tr!("密码刚在其他设备上修改，请使用新密码重试")));
            }
            tx.execute(
                "DELETE FROM tokens WHERE user_id = ?1 AND kind = ?2 AND id <> ?3",
                params![auth.user_id, TokenKind::Session, auth.token_id],
            )?;
            tx.commit()?;
            hub.changed(&auth.user_id);
            Ok(StatusCode::NO_CONTENT)
        })
        .await
}

#[derive(Serialize, TS)]
#[ts(export)]
pub struct TokenInfo {
    id: String,
    kind: TokenKind,
    /// A session's: as the user named it, else as its device did.
    name: String,
    /// A session's name as its device gave it, for one named otherwise to go back to.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    default_name: Option<String>,
    scope: Scope,
    created_at: i64,
    last_used_at: Option<i64>,
    current: bool,
}

pub async fn list_tokens(State(st): State<AppState>, auth: Auth) -> Result<Json<Vec<TokenInfo>>, ApiError> {
    auth.require_session()?;
    let local_mode = st.local.is_some();
    st.db
        .call(move |c| {
            let mut stmt = c.prepare(
                "SELECT id, kind, name, scope, created_at, last_used_at, renamed FROM tokens WHERE user_id = ?1 ORDER BY created_at DESC",
            )?;
            let tokens = stmt.query_map([&auth.user_id], |r| {
                let (id, kind, name): (String, TokenKind, String) = (r.get(0)?, r.get(1)?, r.get(2)?);
                let renamed: Option<String> = r.get(6)?;
                let (name, default_name) = match kind {
                    TokenKind::Session => {
                        let own = crate::local::device(local_mode, name);
                        (renamed.unwrap_or_else(|| own.clone()), Some(own))
                    }
                    _ => (name, None),
                };
                Ok(TokenInfo {
                    current: id == auth.token_id,
                    id,
                    kind,
                    name,
                    default_name,
                    scope: r.get(3)?,
                    created_at: r.get(4)?,
                    last_used_at: r.get(5)?,
                })
            })?;
            Ok(tokens.collect::<rusqlite::Result<_>>()?)
        })
        .await
        .map(Json)
}

#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct NewToken {
    name: TokenName,
    scope: Scope,
}

#[derive(Serialize, TS)]
#[ts(export)]
pub struct CreatedToken {
    token: TokenInfo,
    secret: String,
}

#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct NewCalendarToken {
    name: LinkName,
}

pub async fn create_token(State(st): State<AppState>, auth: Auth, Json(req): Json<NewToken>) -> Result<Json<CreatedToken>, ApiError> {
    new_token(st, auth, TokenKind::Api, req.name.0, req.scope).await
}

/// A link to subscribe to the calendar with (docs/design/ical.md).
pub async fn create_calendar_token(
    State(st): State<AppState>,
    auth: Auth,
    Json(req): Json<NewCalendarToken>,
) -> Result<Json<CreatedToken>, ApiError> {
    new_token(st, auth, TokenKind::Calendar, req.name.0, Scope::Read).await
}

async fn new_token(st: AppState, auth: Auth, kind: TokenKind, name: String, scope: Scope) -> Result<Json<CreatedToken>, ApiError> {
    auth.require_session()?;
    let now = st.clock.now();
    st.db
        .call(move |c| {
            let (id, secret) = (Uuid::now_v7().to_string(), new_secret());
            c.execute(
                "INSERT INTO tokens (id, user_id, kind, name, scope, secret_hash, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![id, auth.user_id, kind, name, scope, secret_hash(&secret), now],
            )?;
            let token = TokenInfo { id, kind, name, default_name: None, scope, created_at: now, last_used_at: None, current: false };
            Ok(CreatedToken { token, secret })
        })
        .await
        .map(Json)
}

#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct SessionName {
    /// None, or blank, for the name its device gave it.
    #[ts(type = "string | null")]
    name: Option<String>,
}

/// Names one of the user's sessions, and the devices registered through it with it, as if they said
/// so themselves, so through a drive too (docs/ui/settings.md).
pub async fn rename_session(
    State(st): State<AppState>,
    auth: Auth,
    Path(id): Path<String>,
    Json(req): Json<SessionName>,
) -> Result<StatusCode, ApiError> {
    auth.require_session()?;
    let name = req
        .name
        .map(|n| n.trim().to_owned())
        .filter(|n| !n.is_empty())
        .map(Named::try_from)
        .transpose()
        .map_err(|e| ApiError::invalid(e, Some("name".into())))?;
    let (session, user, renamed) = (id.clone(), auth.user_id.clone(), name.clone());
    let (was, devices) = st
        .db
        .call(move |c| {
            let kind: Option<TokenKind> =
                c.query_row("SELECT kind FROM tokens WHERE id = ?1 AND user_id = ?2", params![session, user], |r| r.get(0)).optional()?;
            match kind {
                None => Err(ApiError::not_found(tr!("令牌不存在"))),
                Some(TokenKind::Session) => {
                    Ok((store::rename_session(c, &session, renamed.as_ref())?, store::session_devices(c, &session)?))
                }
                Some(_) => Err(ApiError::invalid(tr!("只能给已登录的设备改名"), None)),
            }
        })
        .await?;
    // Its devices then, as any other change, through a drive too. Not made, the session is named back;
    // maybe made, it stays as it is once the change goes in, as the drive sees to.
    if !devices.is_empty() {
        let ops = devices.into_iter().map(|d| Op::DeviceAlias { id: d.id, alias: name.clone() }).collect();
        let m = Mutation { id: MutationId(Uuid::now_v7()), ops, today: None, time: None };
        if let Err(e) = sync::submit(&st, auth.into(), m).await {
            if e.code() != "outcome_unknown" {
                st.db.call(move |c| Ok(store::rename_session(c, &id, was.as_ref())?)).await?;
            }
            return Err(e);
        }
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn delete_token(State(st): State<AppState>, auth: Auth, Path(id): Path<String>) -> Result<StatusCode, ApiError> {
    auth.require_session()?;
    let hub = st.hub.clone();
    st.db
        .call(move |c| match c.execute("DELETE FROM tokens WHERE id = ?1 AND user_id = ?2", params![id, auth.user_id])? {
            0 => Err(ApiError::not_found(tr!("令牌不存在"))),
            _ => {
                hub.changed(&auth.user_id);
                Ok(StatusCode::NO_CONTENT)
            }
        })
        .await
}

#[derive(Serialize, TS)]
#[ts(export)]
pub struct Invite {
    code: String,
    created_at: i64,
    /// Username of whoever registered with it.
    used_by: Option<String>,
    used_at: Option<i64>,
}

fn require_admin(auth: &Auth) -> Result<(), ApiError> {
    auth.require_session()?;
    if auth.is_admin { Ok(()) } else { Err(ApiError::forbidden(tr!("仅管理员可管理邀请码"))) }
}

pub async fn list_invites(State(st): State<AppState>, auth: Auth) -> Result<Json<Vec<Invite>>, ApiError> {
    require_admin(&auth)?;
    st.db
        .call(move |c| {
            let mut stmt = c.prepare(
                "SELECT i.code, i.created_at, u.username, i.used_at FROM invites i LEFT JOIN users u ON u.id = i.used_by
                 WHERE i.created_by = ?1 ORDER BY i.created_at DESC",
            )?;
            let invites = stmt.query_map([&auth.user_id], |r| {
                Ok(Invite { code: r.get(0)?, created_at: r.get(1)?, used_by: r.get(2)?, used_at: r.get(3)? })
            })?;
            Ok(invites.collect::<rusqlite::Result<_>>()?)
        })
        .await
        .map(Json)
}

pub async fn create_invite(State(st): State<AppState>, auth: Auth) -> Result<Json<Invite>, ApiError> {
    require_admin(&auth)?;
    let now = st.clock.now();
    st.db
        .call(move |c| {
            let code = random_string(12);
            c.execute("INSERT INTO invites (code, created_by, created_at) VALUES (?1, ?2, ?3)", params![code, auth.user_id, now])?;
            Ok(Invite { code, created_at: now, used_by: None, used_at: None })
        })
        .await
        .map(Json)
}

//! A user's model configs (docs/ai.md#模型配置), kept on the server sealed with its key or synced through a
//! drive, and the API that lists, keeps, tries and clears them.

use std::collections::HashSet;
use std::time::Duration;

use axum::extract::State;
use axum::http::StatusCode;
use nexttodo_core::model::{AiConfigId, AiConfigName};
use nexttodo_core::tr;
use rusqlite::types::{FromSql, FromSqlError, FromSqlResult, ToSqlOutput, ValueRef};
use rusqlite::{Connection, OptionalExtension, ToSql, params};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use super::llm::{Config, Endpoint, Failure, Format, PROVIDERS, Provider, Reply, Thinking};
use super::secret::SecretKey;
use super::{organize, timed, usage};
use crate::AppState;
use crate::auth::Auth;
use crate::drive::{self, Route};
use crate::error::{ApiError, Json};

const TEST_TIMEOUT: Duration = Duration::from_secs(60);

impl ToSql for Format {
    fn to_sql(&self) -> rusqlite::Result<ToSqlOutput<'_>> {
        Ok(self.as_str().into())
    }
}

impl FromSql for Format {
    fn column_result(v: ValueRef<'_>) -> FromSqlResult<Self> {
        let s = v.as_str()?;
        [Format::Chat, Format::Responses].into_iter().find(|f| f.as_str() == s).ok_or(FromSqlError::InvalidType)
    }
}

impl ToSql for Thinking {
    fn to_sql(&self) -> rusqlite::Result<ToSqlOutput<'_>> {
        Ok(self.as_str().into())
    }
}

impl FromSql for Thinking {
    fn column_result(v: ValueRef<'_>) -> FromSqlResult<Self> {
        Thinking::parse(v.as_str()?).ok_or(FromSqlError::InvalidType)
    }
}

/// One of a user's model configs kept on the server (docs/ai.md#模型配置).
pub(super) struct Kept {
    id: AiConfigId,
    name: Option<AiConfigName>,
    provider: String,
    base_url: String,
    model: String,
    thinking: Thinking,
    vision: bool,
    format: Format,
    api_key: KeptKey,
    active: bool,
}

enum KeptKey {
    /// With the server's key.
    Sealed(Vec<u8>),
    /// As given: synced through a drive, by an app that has no key to seal it with
    /// (docs/ai.md#保存位置和安全).
    Plain(String),
}

const KEPT: &str =
    "SELECT id, name, provider, base_url, model, thinking, vision, format, api_key, sealed, active FROM ai_configs WHERE user_id = ?1";

fn kept_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<Kept> {
    let key: Vec<u8> = r.get(8)?;
    let api_key = if r.get(9)? {
        KeptKey::Sealed(key)
    } else {
        KeptKey::Plain(
            String::from_utf8(key).map_err(|e| rusqlite::Error::FromSqlConversionFailure(8, rusqlite::types::Type::Blob, e.into()))?,
        )
    };
    Ok(Kept {
        id: r.get(0)?,
        name: r.get(1)?,
        provider: r.get(2)?,
        base_url: r.get(3)?,
        model: r.get(4)?,
        thinking: r.get(5)?,
        vision: r.get(6)?,
        format: r.get(7)?,
        api_key,
        active: r.get(10)?,
    })
}

/// The config `owner` uses now.
pub(super) fn kept(c: &Connection, owner: &str) -> rusqlite::Result<Option<Kept>> {
    c.query_row(&format!("{KEPT} AND active"), [owner], kept_row).optional()
}

/// All of `owner`'s configs, as listed.
fn kept_all(c: &Connection, owner: &str) -> rusqlite::Result<Vec<Kept>> {
    c.prepare_cached(&format!("{KEPT} ORDER BY rowid"))?.query_map([owner], kept_row)?.collect()
}

/// A user's configs synced through a drive, as they go in a commit: all of them, and the one in use.
#[derive(Clone, Serialize, Deserialize)]
#[serde(untagged)]
pub(crate) enum Synced {
    All {
        configs: Vec<Named>,
        active: AiConfigId,
        at: i64,
    },
    /// The one there was in commits from before there could be more.
    One {
        config: Config,
        at: i64,
    },
}

/// One of the configs synced, by its id.
#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct Named {
    id: AiConfigId,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    name: Option<AiConfigName>,
    config: Config,
}

/// Without the keys, which are not to go in a log.
impl std::fmt::Debug for Synced {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let (models, at): (Vec<_>, _) = match self {
            Synced::All { configs, at, .. } => (configs.iter().map(|n| &n.config.model).collect(), at),
            Synced::One { config, at } => (vec![&config.model], at),
        };
        f.debug_struct("Synced").field("models", &models).field("at", at).finish_non_exhaustive()
    }
}

/// Puts `user`'s configs synced through a drive in place, or clears them with none, as made here: those
/// given without a key with the one kept for them then, which another device may have changed since
/// they were asked for. What was put in place, for the drive.
pub(crate) fn put_synced(c: &Connection, user: &str, settings: Option<&Synced>) -> Result<Option<Synced>, ApiError> {
    let mut settings = settings.cloned();
    if let Some(Synced::All { configs, .. }) = &mut settings {
        let kept = kept_all(c, user)?;
        for n in configs {
            if n.config.api_key.is_empty() {
                n.config.api_key = kept_key(&kept, None, user, Some(n.id))?;
            }
            n.config.check().map_err(|m| ApiError::invalid(m, None))?;
        }
    }
    keep_synced(c, user, settings.as_ref())?;
    Ok(settings)
}

/// Puts `user`'s configs synced through a drive in place, or clears them with none: as read in from
/// the drive.
pub(crate) fn keep_synced(c: &Connection, user: &str, synced: Option<&Synced>) -> rusqlite::Result<()> {
    c.execute("DELETE FROM ai_configs WHERE user_id = ?1", [user])?;
    match synced {
        Some(Synced::All { configs, active, at }) => {
            for n in configs {
                insert(c, user, n, n.config.api_key.as_bytes(), false, n.id == *active, *at)?;
            }
        }
        Some(Synced::One { config, at }) => {
            // As the one kept on the server then became (migration 037).
            let id = Uuid::parse_str(user).ok().and_then(|u| AiConfigId::try_from(u).ok()).expect("a user's id is a UUIDv7");
            insert(c, user, &Named { id, name: None, config: config.clone() }, config.api_key.as_bytes(), false, true, *at)?;
        }
        None => {}
    }
    Ok(())
}

/// Writes one of `user`'s configs with its key as kept: sealed with the server's key, or as given.
fn insert(c: &Connection, user: &str, n: &Named, key: &[u8], sealed: bool, active: bool, at: i64) -> rusqlite::Result<()> {
    let k = &n.config;
    c.execute(
        "INSERT INTO ai_configs (id, user_id, name, provider, base_url, model, thinking, vision, format, api_key, sealed, active, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
        params![n.id, user, n.name, k.provider, k.base_url, k.model, k.thinking, k.vision, k.format, key, sealed, active, at],
    )?;
    Ok(())
}

impl KeptKey {
    /// As it is written: the bytes, and whether they are sealed.
    fn stored(&self) -> (Vec<u8>, bool) {
        match self {
            KeptKey::Sealed(sealed) => (sealed.clone(), true),
            KeptKey::Plain(key) => (key.as_bytes().to_vec(), false),
        }
    }
}

impl Kept {
    /// The key; none when this server's key does not open it, having changed say.
    pub(super) fn key(&self, secret: Option<&SecretKey>, owner: &str) -> Option<String> {
        match &self.api_key {
            KeptKey::Sealed(sealed) => secret?.open(owner, sealed),
            KeptKey::Plain(key) => Some(key.clone()),
        }
    }

    pub(super) fn config(self, api_key: String) -> Config {
        Config {
            provider: self.provider,
            base_url: self.base_url,
            model: self.model,
            thinking: self.thinking,
            vision: self.vision,
            format: self.format,
            api_key,
        }
    }
}

pub(super) fn unopened() -> String {
    tr!("服务器解不开保存的 API 密钥，请在设置里重新填写")
}

#[derive(Serialize, TS)]
#[ts(export, rename = "AiProviders")]
pub struct Providers {
    providers: &'static [Provider],
    /// Where settings can be synced to; none when only kept on the device.
    sync: Option<SyncTo>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, rename = "AiSync")]
pub enum SyncTo {
    /// Sealed with `NEXTTODO_SECRET_KEY`.
    Server,
    /// In local mode, while syncing through a drive.
    Drive,
}

pub async fn providers(State(st): State<AppState>, _auth: Auth) -> Json<Providers> {
    Json(Providers { providers: PROVIDERS, sync: sync_to(&st).await })
}

async fn sync_to(st: &AppState) -> Option<SyncTo> {
    if st.ai.secret.is_some() {
        Some(SyncTo::Server)
    } else if st.local.is_some() && matches!(st.drive.route().await, Route::Drive(_)) {
        Some(SyncTo::Drive)
    } else {
        None
    }
}

/// One config to keep or to try out; without a key, with the one kept for it.
#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, rename = "AiConfigInput")]
pub struct ConfigInput {
    id: AiConfigId,
    #[serde(default)]
    #[ts(optional)]
    name: Option<AiConfigName>,
    provider: String,
    base_url: String,
    model: String,
    thinking: Thinking,
    /// As in `Config`.
    #[serde(default)]
    vision: bool,
    /// As in `Config`.
    #[serde(default)]
    format: Format,
    #[ts(optional)]
    api_key: Option<String>,
}

impl ConfigInput {
    /// As it goes with `api_key`; not checked yet.
    fn named(self, api_key: String) -> Named {
        let config = Config {
            provider: self.provider,
            base_url: self.base_url,
            model: self.model,
            thinking: self.thinking,
            vision: self.vision,
            format: self.format,
            api_key,
        };
        Named { id: self.id, name: self.name, config }
    }
}

const MAX_CONFIGS: usize = 20;

/// The configs to keep, as listed, and the one to use.
#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, rename = "AiSettingsInput")]
pub struct SettingsInput {
    configs: Vec<ConfigInput>,
    active: AiConfigId,
}

impl SettingsInput {
    /// Whether it is a list to keep: one at least, each once, the one to use among them.
    fn check(&self) -> Result<(), ApiError> {
        let ids: HashSet<_> = self.configs.iter().map(|c| c.id).collect();
        if self.configs.len() > MAX_CONFIGS {
            return Err(ApiError::invalid(tr!("模型配置最多 {{MAX_CONFIGS}} 套", MAX_CONFIGS = MAX_CONFIGS), None));
        }
        if ids.len() < self.configs.len() || !ids.contains(&self.active) {
            return Err(ApiError::invalid(tr!("模型配置的列表有误：每套的 id 不同，正在用的那套在其中"), None));
        }
        Ok(())
    }
}

/// One config kept, as shown: the key by its last characters.
#[derive(Serialize, TS)]
#[ts(export, rename = "AiConfigView")]
pub struct ConfigView {
    id: AiConfigId,
    name: Option<AiConfigName>,
    provider: String,
    base_url: String,
    model: String,
    thinking: Thinking,
    vision: bool,
    format: Format,
    /// The key's last 4 characters; `null` when the server cannot open it, and it has to be given again.
    key_end: Option<String>,
}

/// The configs kept on the server or synced through a drive, as listed, and the one in use.
#[derive(Serialize, TS)]
#[ts(export, rename = "AiSettings")]
pub struct SettingsView {
    configs: Vec<ConfigView>,
    active: AiConfigId,
}

fn view(id: AiConfigId, name: Option<AiConfigName>, c: &Config, key_end: Option<String>) -> ConfigView {
    ConfigView {
        id,
        name,
        provider: c.provider.clone(),
        base_url: c.base_url.clone(),
        model: c.model.clone(),
        thinking: c.thinking,
        vision: c.vision,
        format: c.format,
        key_end,
    }
}

/// The configs `kept`, as shown; none when there are none.
fn listed(kept: Vec<Kept>, secret: Option<&SecretKey>, owner: &str) -> Option<SettingsView> {
    let active = kept.iter().find(|k| k.active)?.id;
    let configs = kept
        .into_iter()
        .map(|k| {
            let (id, name, key) = (k.id, k.name.clone(), k.key(secret, owner));
            view(id, name, &k.config(String::new()), key.as_deref().map(key_end))
        })
        .collect();
    Some(SettingsView { configs, active })
}

fn key_end(key: &str) -> String {
    key.chars().rev().take(4).collect::<Vec<_>>().into_iter().rev().collect()
}

pub(super) fn checked(c: Config) -> Result<Config, ApiError> {
    c.check().map_err(|m| ApiError::invalid(m, None))?;
    Ok(c)
}

/// The key kept for config `id`.
fn kept_key(kept: &[Kept], secret: Option<&SecretKey>, owner: &str, id: Option<AiConfigId>) -> Result<String, ApiError> {
    let k = kept.iter().find(|k| Some(k.id) == id).ok_or_else(no_key)?;
    k.key(secret, owner).ok_or_else(|| ApiError::conflict(unopened()))
}

fn no_key() -> ApiError {
    ApiError::invalid(tr!("请填写 API 密钥"), Some("api_key".into()))
}

/// The key `given`, or the one kept on the server for config `id` when none is.
async fn key(st: &AppState, owner: String, id: Option<AiConfigId>, given: Option<String>) -> Result<String, ApiError> {
    if let Some(key) = given {
        return Ok(key);
    }
    let ai = st.ai.clone();
    st.db.call(move |c| kept_key(&kept_all(c, &owner)?, ai.secret.as_ref(), &owner, id)).await
}

pub async fn get_settings(State(st): State<AppState>, auth: Auth) -> Result<Json<Option<SettingsView>>, ApiError> {
    auth.require_device()?;
    let ai = st.ai.clone();
    st.db
        .call(move |c| {
            let owner = auth.user_id;
            Ok(listed(kept_all(c, &owner)?, ai.secret.as_ref(), &owner))
        })
        .await
        .map(Json)
}

/// Keeps the configs given in place of the user's, each without a key with the one kept for it.
pub async fn put_settings(
    State(st): State<AppState>,
    auth: Auth,
    Json(input): Json<SettingsInput>,
) -> Result<Json<SettingsView>, ApiError> {
    auth.require_device()?;
    input.check()?;
    let now = st.clock.now();
    let SettingsInput { configs, active } = input;
    if st.ai.secret.is_none() {
        let (Some(_), Route::Drive(drive)) = (&st.local, st.drive.route().await) else {
            return Err(ApiError::conflict(if st.local.is_some() {
                tr!("没有借网盘同步，AI 整理的配置只能保存在本机")
            } else {
                tr!("服务器没有设置 NEXTTODO_SECRET_KEY，AI 整理的配置只能保存在本机")
            }));
        };
        // Checked, the keys that are kept taken, as they are put in place: this device may not have
        // read in the latest yet.
        let configs = configs
            .into_iter()
            .map(|mut i| {
                let key = i.api_key.take().unwrap_or_default();
                i.named(key)
            })
            .collect();
        let owner = auth.user_id.clone();
        let synced = Synced::All { configs, active, at: now };
        drive.ai_settings(auth.into(), Some(synced), Some(tokio::time::Instant::now() + drive::WAIT)).await?;
        let put = st.db.call(move |c| Ok(listed(kept_all(c, &owner)?, None, &owner))).await?;
        return put.map(Json).ok_or_else(|| ApiError::conflict(tr!("配置刚在另一台设备上被清除")));
    }
    let (ai, hub, owner) = (st.ai.clone(), st.hub.clone(), auth.user_id);
    st.db
        .call(move |c| {
            let secret = ai.secret.as_ref().expect("checked above");
            let kept = kept_all(c, &owner)?;
            // One given without a key keeps the one kept for it as it is, unopened: one this server can
            // no longer open, its key changed, keeps none of the others from being changed meanwhile.
            let rows = configs
                .into_iter()
                .map(|mut i| {
                    let given = i.api_key.take();
                    let n = i.named(given.clone().unwrap_or_default());
                    let key = match given {
                        Some(key) => {
                            n.config.check().map_err(|m| ApiError::invalid(m, None))?;
                            (secret.seal(&owner, &key), true)
                        }
                        None => {
                            n.config.check_but_key().map_err(|m| ApiError::invalid(m, None))?;
                            kept.iter().find(|k| k.id == n.id).ok_or_else(no_key)?.api_key.stored()
                        }
                    };
                    Ok((n, key))
                })
                .collect::<Result<Vec<_>, ApiError>>()?;
            let tx = c.transaction()?;
            tx.execute("DELETE FROM ai_configs WHERE user_id = ?1", [&owner])?;
            for (n, (key, sealed)) in &rows {
                insert(&tx, &owner, n, key, *sealed, n.id == active, now)?;
            }
            tx.commit()?;
            // The queue hears of it too, and starts the jobs that were waiting for settings.
            hub.changed(&owner);
            Ok(Json(listed(kept_all(c, &owner)?, Some(secret), &owner).expect("one is in use")))
        })
        .await
}

pub async fn delete_settings(State(st): State<AppState>, auth: Auth) -> Result<StatusCode, ApiError> {
    auth.require_device()?;
    let _direct = match st.drive.route().await {
        Route::Drive(d) => {
            d.ai_settings(auth.into(), None, Some(tokio::time::Instant::now() + drive::WAIT)).await?;
            return Ok(StatusCode::NO_CONTENT);
        }
        Route::Direct(held) => held,
    };
    st.db
        .call(move |c| {
            c.execute("DELETE FROM ai_configs WHERE user_id = ?1", [auth.user_id])?;
            Ok(StatusCode::NO_CONTENT)
        })
        .await
}

#[derive(Serialize, TS)]
#[ts(export, rename = "AiTestResult")]
pub struct TestResult {
    ok: bool,
    message: String,
    /// Whether the model sees pictures; `null` when the API could not be reached.
    vision: Option<bool>,
}

/// Sends a minimal chat with the config given, as a job would; then, once that reaches the model, one
/// with a picture.
pub async fn test(State(st): State<AppState>, auth: Auth, Json(mut input): Json<ConfigInput>) -> Result<Json<TestResult>, ApiError> {
    auth.require_device()?;
    let api_key = key(&st, auth.user_id.clone(), Some(input.id), input.api_key.take()).await?;
    let config = checked(input.named(api_key).config)?;
    let (api, model, at) = (st.ai.api.clone(), config.model.clone(), st.clock.now());
    let ((answer, took), seen) = crate::spawn_blocking(move || {
        let answer = timed(|| api.chat(&config, &organize::test_prompt(), true, TEST_TIMEOUT));
        let seen = answer.0.is_ok().then(|| timed(|| api.chat(&config, &organize::vision_prompt(), true, TEST_TIMEOUT)));
        (answer, seen)
    })
    .await
    .expect("chat task panicked");
    // Many APIs answer a picture they cannot take with an error: the model does not see pictures.
    let vision = seen.as_ref().map(|(seen, _)| seen.as_ref().is_ok_and(|r| organize::sees_red(&r.text)));
    let result = match &answer {
        Ok(r) if serde_json::from_str::<serde_json::Value>(organize::unwrap(&r.text)).is_ok() => {
            TestResult {
                ok: true, message: tr!("连接成功，用时 {{seconds}} 秒", seconds = format!("{:.1}", took.as_secs_f32())), vision
            }
        }
        Ok(_) => {
            TestResult { ok: false, message: tr!("连接成功，但模型没有按要求只输出 JSON，整理时可能失败"), vision }
        }
        Err(f) => TestResult { ok: false, message: f.message.clone(), vision },
    };
    let test = |at, model, answer: &Result<Reply, Failure>, took, error| {
        let spent = answer.as_ref().map_or_else(|f| f.spent, |r| r.spent);
        usage::Call { at, kind: usage::Kind::Test, model, spent, took, error }
    };
    let mut calls = vec![test(at, model.clone(), &answer, took, (!result.ok).then(|| result.message.clone()))];
    if let Some((seen, seen_took)) = &seen {
        let at = at + i64::try_from(took.as_millis()).unwrap_or(i64::MAX);
        calls.push(test(at, model, seen, *seen_took, seen.as_ref().err().map(|f| f.message.clone())));
    }
    let (owner, now) = (auth.user_id, st.clock.now());
    st.db
        .call(move |c| {
            for call in &calls {
                usage::record(c, &owner, call, now)?;
            }
            Ok(())
        })
        .await?;
    Ok(Json(result))
}

#[derive(Serialize, TS)]
#[ts(export, rename = "AiModels")]
pub struct Models {
    models: Vec<String>,
}

/// Where to list the models from; without a key, with the one kept for config `id`. No model: the list
/// is often what one is picked from.
#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, rename = "AiModelsInput")]
pub struct ModelsInput {
    base_url: String,
    #[ts(optional)]
    api_key: Option<String>,
    #[serde(default)]
    #[ts(optional)]
    id: Option<AiConfigId>,
}

pub async fn models(State(st): State<AppState>, auth: Auth, Json(input): Json<ModelsInput>) -> Result<Json<Models>, ApiError> {
    auth.require_device()?;
    let api_key = key(&st, auth.user_id, input.id, input.api_key).await?;
    Endpoint { base_url: &input.base_url, api_key: &api_key }.check().map_err(|m| ApiError::invalid(m, None))?;
    let api = st.ai.api.clone();
    let listed = crate::spawn_blocking(move || api.models(Endpoint { base_url: &input.base_url, api_key: &api_key }))
        .await
        .expect("models task panicked");
    listed.map(|models| Json(Models { models })).map_err(|f| ApiError::upstream(f.message))
}

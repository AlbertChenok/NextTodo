//! AI organizing: jobs turned into tasks in the background, or into suggestions for a folder's
//! tasks, with each user's own model. See `docs/ai.md`.

pub mod llm;
pub mod organize;
pub mod secret;
pub mod tidy;
pub mod usage;

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use axum::extract::{Path, State};
use axum::http::StatusCode;
use nexttodo_core::board::{Board, Now};
use nexttodo_core::model::{
    AiConfigId, AiConfigName, AiJob, AiJobId, Attachment, CompletionMark, Date, FolderId, Holder, JobKind, JobState, JobText, MutationId,
    NoteText, Suggestion, Time,
};
use nexttodo_core::ops::Op;
use rusqlite::types::{FromSql, FromSqlError, FromSqlResult, ToSqlOutput, ValueRef};
use rusqlite::{Connection, OptionalExtension, ToSql, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::sync::broadcast::error::RecvError;
use tokio::sync::{Notify, Semaphore, oneshot};
use ts_rs::TS;
use uuid::Uuid;

use crate::auth::Auth;
use crate::drive::{self, Drive, Maker, Route, StepFn};
use crate::error::{ApiError, Json};
use crate::mutate::{self, Actor, Done};
use crate::store;
use crate::{AppState, Hub};
use llm::{Api, Config, Endpoint, Failure, Format, PROVIDERS, Provider, Reply, Thinking};
use secret::SecretKey;

/// Who the changes made for jobs are by.
pub const ACTOR: &str = "AI 整理";

/// How long a job's model may take to answer.
const TIMEOUT: Duration = Duration::from_secs(300);
const TEST_TIMEOUT: Duration = Duration::from_secs(60);
/// How many jobs are organized at once, of all users together.
const SLOTS: usize = 4;

fn check_completion_mark(done: &Option<CompletionMark>) -> Result<(), ApiError> {
    if let Some(CompletionMark::Date(date)) = done {
        mutate::check_completion_date(date).map_err(|e| ApiError::invalid(e, Some("done".into())))?;
    }
    Ok(())
}

/// Who the changes made for jobs are by.
fn actor(owner: &str) -> Actor<'_> {
    Actor { user: owner, token_id: "", via: Some(ACTOR) }
}

fn maker(owner: &str) -> Maker {
    Maker { user: owner.to_owned(), token_id: String::new(), via: Some(ACTOR.to_owned()) }
}

pub struct Ai {
    /// Opens the API keys kept on the server; without it they can only be kept on devices.
    secret: Option<SecretKey>,
    api: Arc<dyn Api>,
    /// Users with a job being organized: one at a time each, as some providers take one request at
    /// a time.
    busy: Mutex<HashSet<String>>,
    slots: Semaphore,
    /// A job has ended, and its user may have another waiting.
    freed: Notify,
}

impl Ai {
    pub fn new(secret: Option<SecretKey>, api: Arc<dyn Api>) -> Self {
        Ai { secret, api, busy: Mutex::default(), slots: Semaphore::new(SLOTS), freed: Notify::new() }
    }

    /// `owner`'s turn to have a job organized; none while they have one being organized.
    fn claim(self: &Arc<Self>, owner: &str) -> Option<Turn> {
        let mut busy = self.busy.lock().unwrap_or_else(PoisonError::into_inner);
        busy.insert(owner.to_owned()).then(|| Turn { ai: self.clone(), owner: owner.to_owned() })
    }
}

/// A user's turn to have a job organized, over when dropped.
struct Turn {
    ai: Arc<Ai>,
    owner: String,
}

impl Drop for Turn {
    fn drop(&mut self) {
        self.ai.busy.lock().unwrap_or_else(PoisonError::into_inner).remove(&self.owner);
        self.ai.freed.notify_one();
    }
}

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
struct Kept {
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
fn kept(c: &Connection, owner: &str) -> rusqlite::Result<Option<Kept>> {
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
    fn key(&self, secret: Option<&SecretKey>, owner: &str) -> Option<String> {
        match &self.api_key {
            KeptKey::Sealed(sealed) => secret?.open(owner, sealed),
            KeptKey::Plain(key) => Some(key.clone()),
        }
    }

    fn config(self, api_key: String) -> Config {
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

const UNOPENED: &str = "服务器解不开保存的 API 密钥，请在设置里重新填写";

// The queue.

/// Organizes the jobs of users whose settings are on the server, until the server stops: each change
/// to a user's data, and each job that ends, has it look for a job to start.
pub async fn run_queue(st: AppState) {
    let mut changes = st.hub.subscribe();
    let mut owner = None;
    loop {
        let _ = start_waiting(&st, owner.take()).await;
        owner = tokio::select! {
            note = changes.recv() => match note {
                Ok(o) => Some(o.to_string()),
                Err(RecvError::Lagged(_)) => None,
                Err(RecvError::Closed) => return,
            },
            () = st.ai.freed.notified() => None,
        };
    }
}

/// Fails the jobs that were being organized when the server stopped. Syncing through a drive, those of
/// the rounds this device started (docs/local/drive.md#运行): queued before any request, and not waited for,
/// as the drive may be out of reach.
pub async fn interrupted(st: &AppState) -> Result<(), ApiError> {
    let _direct = match st.drive.route().await {
        Route::Drive(drive) => {
            cut_rounds(st, &drive, own_rounds(st).await?, CUT);
            return Ok(());
        }
        Route::Direct(held) => held,
    };
    let (now, hub) = (st.clock.now(), st.hub.clone());
    st.db.call(move |c| fail_running(c, &hub, CUT, now)).await
}

/// Fails the jobs being organized, with `error`, directly: as the server starts without a drive, and
/// as syncing through one is turned on, before its first snapshot (docs/local/drive.md#运行).
pub(crate) fn fail_running(c: &mut Connection, hub: &Hub, error: &str, now: i64) -> Result<(), ApiError> {
    let running: Vec<(String, AiJobId)> = c
        .prepare("SELECT owner_id, id FROM ai_jobs WHERE state = 'running'")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    for (owner, id) in running {
        mutate::set_job_state(c, &actor(&owner), id, JobState::Running, JobState::Failed, Some(error.into()), now)?;
        hub.changed(&owner);
    }
    Ok(())
}

/// Starts the oldest waiting job of each user with settings on the server, `owner` alone if given,
/// unless they have one being organized.
async fn start_waiting(st: &AppState, owner: Option<String>) -> Result<(), ApiError> {
    let waiting = st
        .db
        .call(move |c| {
            let rows = c
                .prepare_cached(
                    "SELECT j.owner_id, j.id FROM ai_jobs j JOIN ai_configs s ON s.user_id = j.owner_id AND s.active
                     WHERE j.state = 'waiting' AND (?1 IS NULL OR j.owner_id = ?1) ORDER BY j.id",
                )?
                .query_map([owner], |r| Ok((r.get::<_, String>(0)?, r.get::<_, AiJobId>(1)?)))?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        })
        .await?;
    let mut seen = HashSet::new();
    for (owner, job) in waiting {
        if !seen.insert(owner.clone()) {
            continue;
        }
        let Some(turn) = st.ai.claim(&owner) else { continue };
        let ai = st.ai.clone();
        // Gone meanwhile, to be kept on the user's devices: the job waits for one of them.
        let Some(kept) = st.db.call(move |c| Ok(kept(c, &owner)?)).await? else { continue };
        match kept.key(ai.secret.as_ref(), &turn.owner) {
            Some(key) => {
                start(st, turn, job, kept.config(key)).await?;
            }
            None => {
                let (owner, now, hub) = (turn.owner.clone(), st.clock.now(), st.hub.clone());
                st.db
                    .call(move |c| {
                        mutate::set_job_state(c, &actor(&owner), job, JobState::Waiting, JobState::Failed, Some(UNOPENED.into()), now)?;
                        hub.changed(&owner);
                        Ok(())
                    })
                    .await?;
            }
        }
    }
    Ok(())
}

/// A round this device started, as `sync_runs` keeps it: the change that began it, its job, and the
/// job's owner.
pub(crate) type OwnRound = (MutationId, AiJobId, String);

/// The rounds this device started that may still be on.
pub(crate) async fn own_rounds(st: &AppState) -> Result<Vec<OwnRound>, ApiError> {
    st.db
        .call(|c| {
            let mut rows = c.prepare("SELECT run, job_id, (SELECT id FROM users) FROM sync_runs")?;
            Ok(rows.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<Result<_, _>>()?)
        })
        .await
}

/// Fails, with `error`, the jobs of `rounds` still in them, through `drive`: rounds whose organizing
/// has ended, as the server stopped, or as syncing did and resumed after stopping failed.
pub(crate) fn cut_rounds(st: &AppState, drive: &Drive, rounds: Vec<OwnRound>, error: &str) {
    for (run, failed) in fail_rounds(drive, rounds, error) {
        let st = st.clone();
        tokio::spawn(async move {
            if failed.await.is_ok() {
                forget(&st, run).await;
            }
        });
    }
}

/// Fails the jobs this device is organizing, as syncing through `drive` stops (docs/local/drive.md#运行),
/// waiting a while only: those whose failure isn't written by then stay as they are on the other
/// devices, to be deleted there.
pub(crate) async fn end_rounds(st: &AppState, drive: &Drive) {
    // A failure to read them is logged as it is made; syncing stops all the same.
    let Ok(rounds) = own_rounds(st).await else { return };
    let failing = fail_rounds(drive, rounds, STOPPED);
    let _ = tokio::time::timeout(drive::WAIT, async {
        for (_, failed) in failing {
            let _ = failed.await;
        }
    })
    .await;
}

/// Queues failing, with `error`, the jobs of `rounds` still in them: each round, and its failure's
/// answer.
fn fail_rounds(
    drive: &Drive,
    rounds: Vec<OwnRound>,
    error: &str,
) -> Vec<(MutationId, impl Future<Output = Result<bool, ApiError>> + use<>)> {
    rounds
        .into_iter()
        .map(|(run, job, owner)| {
            let cut = moved(job, JobState::Running, JobState::Failed, Some(error.to_owned()));
            (run, drive.step(maker(&owner), MutationId(Uuid::now_v7()), within(job, run, cut)))
        })
        .collect()
}

const CUT: &str = "服务器重启，整理中断";
pub(crate) const STOPPED: &str = "停止同步，整理中断";

/// Starts organizing `job` in `turn`; whether it was still waiting to be. Syncing through a drive, it
/// starts once that is in the drive, however long it takes, and the request waits a while only.
async fn start(st: &AppState, turn: Turn, job: AiJobId, config: Config) -> Result<bool, ApiError> {
    let _direct = match st.drive.route().await {
        Route::Drive(drive) => return start_synced(st, drive, turn, job, config).await,
        Route::Direct(held) => held,
    };
    let (owner, now, hub) = (turn.owner.clone(), st.clock.now(), st.hub.clone());
    let started = st
        .db
        .call(move |c| {
            let started = mutate::set_job_state(c, &actor(&owner), job, JobState::Waiting, JobState::Running, None, now)?.is_some();
            if started {
                hub.changed(&owner);
            }
            Ok(started)
        })
        .await?;
    if started {
        tokio::spawn(organize(st.clone(), turn, job, config, Round::Here { since: st.drive.turned_on() }));
    }
    Ok(started)
}

/// Starts organizing `job` through `drive`: once that is in the drive, however long it takes. The
/// request waits a while only.
async fn start_synced(st: &AppState, drive: Arc<Drive>, turn: Turn, job: AiJobId, config: Config) -> Result<bool, ApiError> {
    // Kept before the start is written: should the app stop before the start is in here, the next
    // start of the app knows to end the round.
    let run = MutationId(Uuid::now_v7());
    st.db.call(move |c| Ok(c.execute("INSERT INTO sync_runs (run, job_id) VALUES (?1, ?2)", params![run, job])?)).await?;
    let started = drive.step(maker(&turn.owner), run, moved(job, JobState::Waiting, JobState::Running, None));
    let (tell, told) = oneshot::channel();
    let st = st.clone();
    tokio::spawn(async move {
        let started = started.await;
        let go = matches!(started, Ok(true));
        // The request may have stopped waiting.
        let _ = tell.send(started);
        if go {
            organize(st, turn, job, config, Round::Synced { drive, run }).await;
        } else {
            forget(&st, run).await;
        }
    });
    match tokio::time::timeout(drive::WAIT, told).await {
        Ok(started) => started.expect("the task tells"),
        Err(_) => Err(ApiError::unavailable("暂时无法连接网盘，连接后开始整理")),
    }
}

/// Where the changes of one round of organizing a job go: made here at once; or, syncing through a
/// drive, through it, and only while the job is still in the round, which change `run` started
/// (docs/local/drive.md#运行).
enum Round {
    /// Begun without a drive, as syncing had been turned on `since` times: over once it is again,
    /// as the job is failed then.
    Here {
        since: u64,
    },
    Synced {
        drive: Arc<Drive>,
        run: MutationId,
    },
}

/// Makes the change to `owner`'s job `job` that `make` works out, in `round`: whether it applied.
async fn change(st: &AppState, owner: &str, job: AiJobId, round: &Round, make: StepFn) -> Result<bool, ApiError> {
    let since = match round {
        Round::Synced { drive, run } => return drive.step(maker(owner), MutationId(Uuid::now_v7()), within(job, *run, make)).await,
        Round::Here { since } => *since,
    };
    let _direct = match st.drive.route().await {
        Route::Drive(_) => return Ok(false),
        Route::Direct(held) => held,
    };
    // Syncing was turned on since the round began, and the job may be in another device's round now.
    if st.drive.turned_on() != since {
        return Ok(false);
    }
    let (owner, now, hub) = (owner.to_owned(), st.clock.now(), st.hub.clone());
    st.db
        .call(move |c| {
            let tx = c.transaction()?;
            let actor = actor(&owner);
            let Some((ops, done)) = make(&tx, &actor, now)? else { return Ok(false) };
            let recorded = mutate::record(&tx, &actor, MutationId(Uuid::now_v7()), &ops, &done, now)?;
            tx.commit()?;
            hub.notify(&recorded.to);
            Ok(true)
        })
        .await
}

/// `make`, while job `job` is in round `run`: so that a round's late answer does not count in one
/// started since, after the job was deleted and that undone, say.
fn within(job: AiJobId, run: MutationId, make: StepFn) -> StepFn {
    Box::new(move |c, actor, now| {
        let current: Option<MutationId> = c.query_row("SELECT run FROM ai_jobs WHERE id = ?1", [job], |r| r.get(0)).optional()?.flatten();
        if current == Some(run) { make(c, actor, now) } else { Ok(None) }
    })
}

/// Moves job `job` on from state `from` to `to`, with `error`.
fn moved(job: AiJobId, from: JobState, to: JobState, error: Option<String>) -> StepFn {
    Box::new(move |c, actor, now| {
        let moved = |j| AiJob { state: to, error: error.clone(), ..j };
        Ok(mutate::job_change(c, actor, job, from, moved, now)?.map(|(_, done)| (Vec::new(), done)))
    })
}

/// Forgets round `run`, over. Should that fail, the next start of the app ends it again, to no effect.
async fn forget(st: &AppState, run: MutationId) {
    // The error is logged as it is made.
    let _ = st.db.call(move |c| Ok(c.execute("DELETE FROM sync_runs WHERE run = ?1", [run])?)).await;
}

/// What `f` gives, and how long it took.
fn timed<T>(f: impl FnOnce() -> T) -> (T, Duration) {
    let began = Instant::now();
    (f(), began.elapsed())
}

/// How a job ended.
#[derive(Debug)]
enum Ended {
    Done,
    Failed,
    /// It was deleted, or is no longer being organized for some other reason: what was organized
    /// for it is thrown away.
    Dropped,
}

/// What a job's model was shown, to read its answer by.
enum Shown {
    Organize(organize::Shown),
    Tidy(Box<tidy::Shown>),
}

/// What a job's model answered: tasks, with the refs of the attachments each lists; or suggestions.
enum Answer {
    Tasks(organize::Organized, organize::Shown),
    Suggestions(Vec<Suggestion>),
}

/// Asks the model and adds what it answers, or keeps its suggestions, or fails the job.
async fn organize(st: AppState, turn: Turn, job: AiJobId, config: Config, round: Round) {
    let _slot = st.ai.slots.acquire().await.expect("the semaphore stays open");
    let began = Instant::now();
    let (owner, vision) = (turn.owner.clone(), config.vision);
    let read = st
        .db
        .call(move |c| {
            let Some(j) = store::load_job(c, &owner, job)?.filter(|j| j.state == JobState::Running) else { return Ok(None) };
            let snap = store::snapshot(c, &owner)?;
            // Organizing reads no task's status, for which the board needs the user's day.
            let board = Board::new(&snap, Now::utc(j.created_at), &owner);
            let notes = notes_along(&board, &store::ai_notes(c, &owner)?, j.folder_id);
            Ok(Some(match j.kind {
                JobKind::Organize => {
                    let mut attached: Vec<&Attachment> = snap.attachments.iter().filter(|a| a.holder == Holder::Job(j.id)).collect();
                    // Ids are UUIDv7, made as the files were added.
                    attached.sort_by_key(|a| a.id);
                    let (prompt, shown, pictures) = organize::prompt(&j, &board, notes, &attached, vision);
                    // With no text, the pictures are what there is to organize; a model not shown one
                    // has nothing (docs/ai.md#附件).
                    if j.text.as_str().trim().is_empty() && pictures.is_empty() {
                        return Ok(Some(Err("没有原文，模型又看不到图片".to_owned())));
                    }
                    Ok((prompt, Shown::Organize(shown), pictures))
                }
                JobKind::Tidy => {
                    let (prompt, shown) = tidy::prompt(&j, snap, &owner, notes);
                    Ok((prompt, Shown::Tidy(Box::new(shown)), Vec::new()))
                }
            }))
        })
        .await;
    let (mut status, outcome, call) = match read {
        Ok(None) => return,
        Ok(Some(Err(message))) => (None, Err(message), None),
        Ok(Some(Ok((mut prompt, shown, pictures)))) => {
            let (api, files, model) = (st.ai.api.clone(), st.files.clone(), config.model.clone());
            let at = st.clock.now();
            let asked = tokio::task::spawn_blocking(move || {
                prompt.pictures = pictures.into_iter().map(|p| p.read(&files)).collect::<std::io::Result<_>>().map_err(|e| {
                    tracing::error!(job = %job, error = %e, "reading a picture for the model");
                    "读取附件里的图片失败".to_owned()
                })?;
                Ok(timed(|| api.chat(&config, &prompt, true, TIMEOUT)))
            })
            .await
            .expect("chat task panicked");
            match asked {
                Ok((answer, took)) => {
                    let kind = match shown {
                        Shown::Organize(_) => usage::Kind::Organize,
                        Shown::Tidy(_) => usage::Kind::Tidy,
                    };
                    let (spent, status, error) = match &answer {
                        Ok(r) => (r.spent, None, None),
                        Err(f) => (f.spent, f.status, Some(f.message.clone())),
                    };
                    let outcome = match (answer, shown) {
                        (Err(f), _) => Err(f.message),
                        (Ok(r), Shown::Organize(shown)) => {
                            organize::parse(&r.text, &shown).map(|organized| Answer::Tasks(organized, shown))
                        }
                        (Ok(r), Shown::Tidy(shown)) => tidy::parse(&r.text, &shown).map(Answer::Suggestions),
                    };
                    (status, outcome, Some(usage::Call { at, kind, model, spent, took, error }))
                }
                Err(message) => (None, Err(message), None),
            }
        }
        Err(e) => (None, Err(e.describe()), None),
    };
    if outcome.is_ok() {
        status = Some(200);
    }
    let ended = finish(&st, &turn.owner, job, outcome, &round).await;
    if let (Ok(_), Round::Synced { run, .. }) = (&ended, &round) {
        forget(&st, *run).await;
    }
    if let Some(mut call) = call {
        // Answered, the job failed for the answer: unreadable, or not to be added, its plan making a cycle
        // say. Not with the job's reason, which may name the tasks in it.
        if call.error.is_none() && matches!(ended, Ok(Ended::Failed)) {
            call.error = Some(UNUSABLE.into());
        }
        // A failure to keep it is logged as it is made: the job has ended.
        let (owner, now) = (turn.owner.clone(), st.clock.now());
        let _ = st.db.call(move |c| Ok(usage::record(c, &owner, &call, now)?)).await;
    }
    tracing::info!(job = %job, ended = ?ended.ok(), status, ms = began.elapsed().as_millis(), "ai job");
}

/// Why a call is said to have failed when the model's answer could not be used (docs/ai.md#用量).
const UNUSABLE: &str = "模型的回复不符合要求";

/// Ends a job being organized in `round`: its tasks added and the job deleted, in one change, or left
/// with what it asks of tasks there are; a tidying ready, with its suggestions; or the job failed.
async fn finish(st: &AppState, owner: &str, job: AiJobId, outcome: Result<Answer, String>, round: &Round) -> Result<Ended, ApiError> {
    let failure = match outcome {
        Err(message) => message,
        Ok(Answer::Suggestions(suggestions)) => {
            let ready: StepFn = Box::new(move |c, actor, now| {
                let ready = |j| AiJob { state: JobState::Ready, suggestions: Some(suggestions.clone()), ..j };
                Ok(mutate::job_change(c, actor, job, JobState::Running, ready, now)?.map(|(_, done)| (Vec::new(), done)))
            });
            return Ok(if change(st, owner, job, round, ready).await? { Ended::Done } else { Ended::Dropped });
        }
        Ok(Answer::Tasks(organized, shown)) => {
            let add: StepFn = Box::new(move |c, actor, now| added(c, actor, job, &organized, &shown, now));
            match change(st, owner, job, round, add).await {
                Ok(added) => return Ok(if added { Ended::Done } else { Ended::Dropped }),
                Err(e) if e.code() == "internal" => return Err(e),
                // Nothing of the plan is kept.
                Err(e) => e.describe(),
            }
        }
    };
    let failed = change(st, owner, job, round, moved(job, JobState::Running, JobState::Failed, Some(failure))).await?;
    Ok(if failed { Ended::Failed } else { Ended::Dropped })
}

/// What job `job`'s text asks of tasks there are, left to it: organizing only adds tasks.
const TO_TIDY: &str = "这里只能新建事项，修改已有事项请用 AI 整理事项";

/// The tasks job `job`'s model answered added, the job's attachments put under them, and the job
/// deleted; or, when the answer left what the text asks of tasks there are, the job failed with that as
/// its text, for tidying the folder. Nothing when it is gone or no longer being organized.
fn added(
    c: &Connection,
    actor: &Actor,
    job: AiJobId,
    answer: &organize::Organized,
    shown: &organize::Shown,
    now: i64,
) -> Result<Option<(Vec<Op>, Done)>, ApiError> {
    let owner = actor.user;
    let Some(j) = store::load_job(c, owner, job)?.filter(|j| j.state == JobState::Running) else { return Ok(None) };
    let snap = store::snapshot(c, owner)?;
    let local = asked(&j);
    let mut ops = Vec::new();
    if !answer.tasks.is_empty() {
        let board = Board::new(&snap, local.clone(), owner);
        let plan = organize::plan(&board, j.folder_id, &answer.tasks, shown, j.created_at, j.reminders.as_ref())?;
        let holders: Vec<Op> = snap
            .attachments
            .iter()
            .filter(|a| a.holder == Holder::Job(job))
            .map(|a| Op::AttachmentUpdate { id: a.id, name: None, task_id: Some(plan.holder(a.id)) })
            .collect();
        ops = plan.ops;
        ops.extend(holders);
    }
    if answer.edits.is_empty() {
        ops.push(Op::AiJobDelete { id: job, if_updated_at: None });
        let done = mutate::run(c, actor, &ops, now, &local)?;
        return Ok(Some((ops, done)));
    }
    let text = JobText::try_from(answer.edits.join("\n")).map_err(|e| ApiError::invalid(format!("模型摘出的要修改的部分：{e}"), None))?;
    let left = AiJob { text, state: JobState::Failed, error: Some(TO_TIDY.into()), to_tidy: true, updated_at: now, ..j.clone() };
    let done = mutate::run_then(c, actor, &ops, (j, left), now, &local)?;
    Ok(Some((ops, done)))
}

/// The day and time job `j` was asked on its device, as its `local_time` has them first,
/// `2026-11-04 16:30 星期三`; UTC's when it was made when it doesn't.
pub(super) fn asked(j: &AiJob) -> Now {
    let mut parts = j.local_time.as_str().split_whitespace();
    let today = parts.next().and_then(|d| Date::try_from(d.to_owned()).ok());
    let time = parts.next().and_then(|t| Time::try_from(t.to_owned()).ok());
    today.map_or_else(|| Now::utc(j.created_at), |today| Now { today, time })
}

// The API.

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
            return Err(ApiError::invalid(format!("模型配置最多 {MAX_CONFIGS} 套"), None));
        }
        if ids.len() < self.configs.len() || !ids.contains(&self.active) {
            return Err(ApiError::invalid("模型配置的列表有误：每套的 id 不同，正在用的那套在其中", None));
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

fn checked(c: Config) -> Result<Config, ApiError> {
    c.check().map_err(|m| ApiError::invalid(m, None))?;
    Ok(c)
}

/// The key kept for config `id`.
fn kept_key(kept: &[Kept], secret: Option<&SecretKey>, owner: &str, id: Option<AiConfigId>) -> Result<String, ApiError> {
    let k = kept.iter().find(|k| Some(k.id) == id).ok_or_else(no_key)?;
    k.key(secret, owner).ok_or_else(|| ApiError::conflict(UNOPENED))
}

fn no_key() -> ApiError {
    ApiError::invalid("请填写 API 密钥", Some("api_key".into()))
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
                "没有借网盘同步，AI 整理的配置只能保存在本机"
            } else {
                "服务器没有设置 NEXTTODO_SECRET_KEY，AI 整理的配置只能保存在本机"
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
        return put.map(Json).ok_or_else(|| ApiError::conflict("配置刚在另一台设备上被清除"));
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
        return Err(ApiError::not_found("文件夹不存在"));
    }
    Ok(store::set_ai_note(c, user, folder, text, now)?)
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
    let ((answer, took), seen) = tokio::task::spawn_blocking(move || {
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
            TestResult { ok: true, message: format!("连接成功，用时 {:.1} 秒", took.as_secs_f32()), vision }
        }
        Ok(_) => TestResult {
            ok: false, message: "连接成功，但模型没有按要求只输出 JSON，整理时可能失败".into(), vision
        },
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
    let listed = tokio::task::spawn_blocking(move || api.models(Endpoint { base_url: &input.base_url, api_key: &api_key }))
        .await
        .expect("models task panicked");
    listed.map(|models| Json(Models { models })).map_err(|f| ApiError::upstream(f.message))
}

/// A device keeping its settings to itself hands them over for one job, which starts at once. They
/// stay in memory only for as long as it takes.
pub async fn run(
    State(st): State<AppState>,
    auth: Auth,
    Path(id): Path<String>,
    Json(config): Json<Config>,
) -> Result<StatusCode, ApiError> {
    auth.require_device()?;
    let id = Uuid::parse_str(&id).ok().and_then(|u| AiJobId::try_from(u).ok()).ok_or_else(|| ApiError::not_found("AI 整理请求不存在"))?;
    let config = checked(config)?;
    let turn = st.ai.claim(&auth.user_id).ok_or_else(|| ApiError::conflict("正在整理另一条请求，请稍后重试"))?;
    if start(&st, turn, id, config).await? { Ok(StatusCode::ACCEPTED) } else { Err(ApiError::conflict("这条请求不在等待整理")) }
}

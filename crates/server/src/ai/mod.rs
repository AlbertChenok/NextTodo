//! AI organizing: jobs turned into tasks in the background, or into suggestions for a folder's
//! tasks, with each user's own model. See `docs/ai.md`.

pub mod llm;
pub mod notes;
pub mod organize;
pub mod secret;
pub mod settings;
pub mod tidy;
pub mod usage;

use std::collections::HashSet;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use axum::extract::{Path, State};
use axum::http::StatusCode;
use nexttodo_core::board::{Board, Now};
use nexttodo_core::i18n;
use nexttodo_core::model::{
    AiJob, AiJobId, Attachment, CompletionMark, Date, Holder, JobKind, JobState, JobText, MutationId, Suggestion, Tag, Time,
};
use nexttodo_core::ops::Op;
use nexttodo_core::tags;
use nexttodo_core::tr;
use rusqlite::{Connection, OptionalExtension, params};
use tokio::sync::broadcast::error::RecvError;
use tokio::sync::{Notify, Semaphore, oneshot};
use uuid::Uuid;

use crate::auth::Auth;
use crate::drive::{self, Drive, Maker, Route, StepFn};
use crate::error::{ApiError, Json};
use crate::mutate::{self, Actor, Done};
use crate::rt::Instant;
use crate::store;
use crate::{AppState, Hub};
use llm::{Api, Config};
use notes::notes_along;
use secret::SecretKey;
use settings::{checked, kept, unopened};

/// Who the changes made for jobs are by.
pub const ACTOR: &str = "AI 整理";

/// How long a job's model may take to answer.
const TIMEOUT: Duration = Duration::from_secs(300);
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
            let rounds = own_rounds(st).await?;
            // No request to answer: in the language of the one they are of, as without a drive.
            if let Some((_, _, owner)) = rounds.first() {
                let owner = owner.clone();
                let language = st.db.call(move |c| Ok(store::language(c, &owner)?)).await?;
                i18n::answering(language, async { cut_rounds(st, &drive, rounds, &cut()) }).await;
            }
            return Ok(());
        }
        Route::Direct(held) => held,
    };
    let (now, hub) = (st.clock.now(), st.hub.clone());
    st.db.call(move |c| fail_running(c, &hub, cut, now)).await
}

/// Fails the jobs being organized, with `error` in their owners' languages, directly: as the server
/// starts without a drive, and as syncing through one is turned on, before its first snapshot
/// (docs/local/drive.md#运行).
pub(crate) fn fail_running(c: &mut Connection, hub: &Hub, error: fn() -> String, now: i64) -> Result<(), ApiError> {
    let running: Vec<(String, AiJobId)> = c
        .prepare("SELECT owner_id, id FROM ai_jobs WHERE state = 'running'")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    for (owner, id) in running {
        let error = i18n::answering_blocking(store::language(c, &owner)?, error);
        mutate::set_job_state(c, &actor(&owner), id, JobState::Running, JobState::Failed, Some(error), now)?;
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
        let (kept, language) = st.db.call(move |c| Ok((kept(c, &owner)?, store::language(c, &owner)?))).await?;
        // Gone meanwhile, to be kept on the user's devices: the job waits for one of them.
        let Some(kept) = kept else { continue };
        // In its owner's language: what it fails with, and the job, which goes on with no request of theirs.
        i18n::answering(language, async {
            match kept.key(ai.secret.as_ref(), &turn.owner) {
                Some(key) => {
                    start(st, turn, job, kept.config(key)).await?;
                }
                None => {
                    let (owner, now, hub) = (turn.owner.clone(), st.clock.now(), st.hub.clone());
                    st.db
                        .call(move |c| {
                            mutate::set_job_state(c, &actor(&owner), job, JobState::Waiting, JobState::Failed, Some(unopened()), now)?;
                            hub.changed(&owner);
                            Ok(())
                        })
                        .await?;
                }
            }
            Ok::<_, ApiError>(())
        })
        .await?;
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
        crate::spawn(async move {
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
    let failing = fail_rounds(drive, rounds, &stopped());
    let _ = crate::rt::timeout(drive::WAIT, async {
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

fn cut() -> String {
    tr!("服务器重启，整理中断")
}

pub(crate) fn stopped() -> String {
    tr!("停止同步，整理中断")
}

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
        crate::spawn(organize(st.clone(), turn, job, config, Round::Here { since: st.drive.turned_on() }));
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
    crate::spawn(async move {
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
    match crate::rt::timeout(drive::WAIT, told).await {
        Ok(started) => started.expect("the task tells"),
        Err(_) => Err(ApiError::unavailable(tr!("暂时无法连接网盘，连接后开始整理"))),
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
async fn timed<T>(f: impl Future<Output = T>) -> (T, Duration) {
    let began = Instant::now();
    (f.await, began.elapsed())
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
                    let styles = snap.prefs.tag_styles.as_ref().map_or(&[][..], |s| s.get());
                    let tags: Vec<&Tag> = tags::used(&snap.tasks, styles).into_iter().map(|(name, _)| name).collect();
                    let kept = snap.prefs.ai_pictures.unwrap_or_default();
                    let (prompt, shown, pictures) = organize::prompt(&j, &board, &tags, notes, &attached, vision, kept);
                    // With no text, the pictures are what there is to organize; a model not shown one
                    // has nothing (docs/ai.md#附件).
                    if j.text.as_str().trim().is_empty() && pictures.is_empty() {
                        return Ok(Some(Err(tr!("没有原文，模型又看不到图片"))));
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
            let (files, model) = (st.files.clone(), config.model.clone());
            let at = st.clock.now();
            let read = crate::spawn_blocking(move || pictures.into_iter().map(|p| p.read(&files)).collect::<std::io::Result<_>>())
                .await
                .expect("reading pictures panicked");
            let asked = match read {
                Ok(pictures) => {
                    prompt.pictures = pictures;
                    Ok(timed(st.ai.api.chat(config, prompt, true, TIMEOUT)).await)
                }
                Err(e) => {
                    tracing::error!(job = %job, error = %e, "reading a picture for the model");
                    Err(tr!("读取附件里的图片失败"))
                }
            };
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
            call.error = Some(unusable());
        }
        // A failure to keep it is logged as it is made: the job has ended.
        let (owner, now) = (turn.owner.clone(), st.clock.now());
        let _ = st.db.call(move |c| Ok(usage::record(c, &owner, &call, now)?)).await;
    }
    tracing::info!(job = %job, ended = ?ended.ok(), status, ms = began.elapsed().as_millis(), "ai job");
}

/// Why a call is said to have failed when the model's answer could not be used (docs/ai.md#用量).
fn unusable() -> String {
    tr!("模型的回复不符合要求")
}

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
fn to_tidy() -> String {
    tr!("这里只能新建事项，修改已有事项请用 AI 整理事项")
}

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
            .map(|a| match plan.holder(a.id, shown) {
                Some(task) => Op::AttachmentUpdate { id: a.id, name: None, task_id: Some(task) },
                None => Op::AttachmentDelete { id: a.id },
            })
            .collect();
        ops = plan.ops;
        ops.extend(holders);
    }
    if answer.edits.is_empty() {
        ops.push(Op::AiJobDelete { id: job, if_updated_at: None });
        let done = mutate::run(c, actor, &ops, now, &local)?;
        return Ok(Some((ops, done)));
    }
    let text =
        JobText::try_from(answer.edits.join("\n")).map_err(|e| ApiError::invalid(tr!("模型摘出的要修改的部分：{{e}}", e = e), None))?;
    let left = AiJob { text, state: JobState::Failed, error: Some(to_tidy()), to_tidy: true, updated_at: now, ..j.clone() };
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

/// A device keeping its settings to itself hands them over for one job, which starts at once. They
/// stay in memory only for as long as it takes.
pub async fn run(
    State(st): State<AppState>,
    auth: Auth,
    Path(id): Path<String>,
    Json(config): Json<Config>,
) -> Result<StatusCode, ApiError> {
    auth.require_device()?;
    let id =
        Uuid::parse_str(&id).ok().and_then(|u| AiJobId::try_from(u).ok()).ok_or_else(|| ApiError::not_found(tr!("AI 整理请求不存在")))?;
    let config = checked(config)?;
    let turn = st.ai.claim(&auth.user_id).ok_or_else(|| ApiError::conflict(tr!("正在整理另一条请求，请稍后重试")))?;
    if start(&st, turn, id, config).await? {
        Ok(StatusCode::ACCEPTED)
    } else {
        Err(ApiError::conflict(tr!("这条请求不在等待整理")))
    }
}

//! Real-time sync over WebSocket; in the browser, over the page's messages (docs/local/web.md#做法).
//! See `docs/api.md#同步协议`.

use std::convert::Infallible;
use std::fmt::Display;
use std::time::Duration;

#[cfg(not(target_family = "wasm"))]
use axum::Extension;
#[cfg(not(target_family = "wasm"))]
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
#[cfg(not(target_family = "wasm"))]
use axum::extract::{Query, State};
#[cfg(not(target_family = "wasm"))]
use axum::http::{HeaderMap, header};
#[cfg(not(target_family = "wasm"))]
use axum::response::Response;
use nexttodo_core::i18n;
use nexttodo_core::model::{Device, Language, MutationId, Prefs};
use nexttodo_core::ops::Mutation;
use nexttodo_core::tr;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::sync::broadcast::error::RecvError;
use tokio::sync::mpsc;
#[cfg(not(target_family = "wasm"))]
use tokio::sync::watch;
use ts_rs::TS;

use crate::AppState;
use crate::auth::{self, Auth};
use crate::drive::{Maker, Route};
use crate::error::{ApiError, ErrorBody, from_value};
use crate::rt::{self, Instant};
use crate::sync::{LogEntry, changes_since};
use crate::{mutate, store};

const HELLO_TIMEOUT: Duration = Duration::from_secs(10);
/// Often enough that reverse proxies do not close an idle connection.
const PING_EVERY: Duration = Duration::from_secs(30);
/// No pong or message for this long ends the connection.
const SILENT_LIMIT: Duration = Duration::from_secs(75);
#[cfg(not(target_family = "wasm"))]
const MAX_MESSAGE: usize = 2 << 20;

#[derive(Deserialize, TS)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
#[ts(export)]
pub enum ClientMessage {
    Hello {
        #[ts(optional)]
        token: Option<String>,
        since: i64,
        /// The account the client's local copy belongs to. A different one signed in meanwhile
        /// (another tab, say) must not receive or change that copy.
        user: String,
    },
    /// Read in two steps, so that a malformed mutation can still be rejected by its id.
    Mutate {
        #[ts(as = "Mutation")]
        mutation: Value,
    },
}

#[derive(Serialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export)]
pub enum ServerMessage {
    Changes {
        seq: i64,
        changes: Vec<LogEntry>,
        /// The settings that go with the account, and its devices, in the first answer to `hello`: a
        /// copy may lack them, made while the server was too old to keep them.
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        prefs: Option<Prefs>,
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        devices: Option<Vec<Device>>,
    },
    Resync,
    Ack {
        id: MutationId,
        seq: i64,
    },
    Reject {
        id: MutationId,
        #[serde(flatten)]
        error: ErrorBody,
    },
    Error(ErrorBody),
}

/// What a sync connection goes over.
pub(crate) trait Link {
    type Error: Display;
    /// What the client said next, cancel safe; none once it is gone, or said it is going.
    async fn recv(&mut self) -> Option<Result<Heard, Self::Error>>;
    async fn send(&mut self, said: Said) -> Result<(), Self::Error>;
}

pub(crate) enum Heard {
    Text(String),
    /// Anything else, a pong say: the client is still there.
    Other,
}

pub(crate) enum Said {
    Text(String),
    Ping,
    Close,
}

#[cfg(not(target_family = "wasm"))]
impl Link for WebSocket {
    type Error = axum::Error;

    async fn recv(&mut self) -> Option<Result<Heard, axum::Error>> {
        match WebSocket::recv(self).await? {
            Ok(Message::Close(_)) => None,
            Ok(Message::Text(text)) => Some(Ok(Heard::Text(text.as_str().to_owned()))),
            Ok(_) => Some(Ok(Heard::Other)),
            Err(e) => Some(Err(e)),
        }
    }

    async fn send(&mut self, said: Said) -> Result<(), axum::Error> {
        let msg = match said {
            Said::Text(text) => Message::text(text),
            Said::Ping => Message::Ping(Default::default()),
            Said::Close => Message::Close(None),
        };
        WebSocket::send(self, msg).await
    }
}

/// The page's side of a sync connection in the browser (docs/local/web.md#做法): what it says comes
/// through `heard`, which closing ends the connection; the answers go to `say`.
pub struct Page<F> {
    heard: mpsc::UnboundedReceiver<String>,
    say: F,
    pong: bool,
}

impl<F: FnMut(String)> Page<F> {
    pub fn new(heard: mpsc::UnboundedReceiver<String>, say: F) -> Self {
        Page { heard, say, pong: false }
    }
}

impl<F: FnMut(String)> Link for Page<F> {
    type Error = Infallible;

    async fn recv(&mut self) -> Option<Result<Heard, Infallible>> {
        // In the same tab, the page is there as long as this runs: a ping is answered at once.
        if std::mem::take(&mut self.pong) {
            return Some(Ok(Heard::Other));
        }
        Some(Ok(Heard::Text(self.heard.recv().await?)))
    }

    async fn send(&mut self, said: Said) -> Result<(), Infallible> {
        match said {
            Said::Text(text) => (self.say)(text),
            Said::Ping => self.pong = true,
            // The connection ends next, which the page hears of as it does.
            Said::Close => {}
        }
        Ok(())
    }
}

/// Serves the page's sync connection in the browser, signed in with `secret`, until either side ends
/// it.
pub async fn serve_page(st: AppState, mut page: Page<impl FnMut(String)>, secret: String) {
    // In Chinese until the account's language is known, as a request (`in_language`).
    let Ok(()) = i18n::answering(Language::Zh, connection(st, &mut page, Some(secret), None)).await;
}

/// Ends the sync connections that came in through a port as it closes: the one other devices connect
/// to local mode at (docs/local/lan.md). Its sender goes with the port.
#[cfg(not(target_family = "wasm"))]
#[derive(Clone)]
pub struct Closing(pub watch::Receiver<()>);

/// The query of `/sync`: the interface's language, which a page can't put in the headers.
#[cfg(not(target_family = "wasm"))]
#[derive(Deserialize)]
pub struct Opening {
    language: Option<String>,
}

#[cfg(not(target_family = "wasm"))]
pub async fn sync(
    ws: WebSocketUpgrade,
    State(st): State<AppState>,
    headers: HeaderMap,
    Query(opening): Query<Opening>,
    closing: Option<Extension<Closing>>,
) -> Response {
    let presented = same_origin(&headers).then(|| auth::presented_secret(&headers)).flatten();
    let mut closing = closing.map(|Extension(Closing(closing))| closing);
    let asked = opening.language.map(|code| i18n::language(&code).unwrap_or(Language::En)).or_else(|| auth::asked(&headers));
    let language = auth::language_of(None, asked, None);
    ws.max_message_size(MAX_MESSAGE).on_upgrade(move |mut socket| async move {
        // Whatever it waits for: a change made meanwhile goes in or not as a whole, and the client
        // sends again what it heard no answer to.
        let ended = tokio::select! {
            biased;
            () = closed(&mut closing) => Ok(()),
            ended = i18n::answering(language, connection(st, &mut socket, presented, asked)) => ended,
        };
        if let Err(e) = ended {
            tracing::debug!(error = %e, "sync connection ended");
        }
    })
}

/// Browsers send the session cookie with a WebSocket opened by any page of the same site, so the
/// cookie only counts when the page is this one, which browsers always say in `Origin`. Apps sign in
/// with a token.
#[cfg(not(target_family = "wasm"))]
fn same_origin(headers: &HeaderMap) -> bool {
    let Some(origin) =
        headers.get(header::ORIGIN).and_then(|o| o.to_str().ok()).and_then(|o| o.split_once("://")).map(|(_, authority)| authority)
    else {
        return false;
    };
    // Behind a reverse proxy the page's host may arrive as `X-Forwarded-Host`.
    ["x-forwarded-host", "host"]
        .iter()
        .any(|name| headers.get(*name).and_then(|h| h.to_str().ok()).is_some_and(|h| h.eq_ignore_ascii_case(origin)))
}

/// Once the port the connection came in through has closed; never for the others.
#[cfg(not(target_family = "wasm"))]
async fn closed(closing: &mut Option<watch::Receiver<()>>) {
    match closing {
        // Nothing is sent: the sender going is the news.
        Some(closing) => _ = closing.changed().await,
        None => std::future::pending().await,
    }
}

async fn send<L: Link>(link: &mut L, msg: ServerMessage) -> Result<(), L::Error> {
    link.send(Said::Text(serde_json::to_string(&msg).expect("messages serialize"))).await
}

/// Tells the client what went wrong and closes the connection.
async fn fail<L: Link>(link: &mut L, e: ApiError) -> Result<(), L::Error> {
    send(link, ServerMessage::Error(e.body())).await?;
    link.send(Said::Close).await
}

async fn connection<L: Link>(st: AppState, link: &mut L, presented: Option<String>, asked: Option<Language>) -> Result<(), L::Error> {
    let hello = match rt::timeout(HELLO_TIMEOUT, link.recv()).await {
        Ok(Some(Ok(Heard::Text(text)))) => serde_json::from_str::<ClientMessage>(&text).ok(),
        _ => return Ok(()),
    };
    let Some(ClientMessage::Hello { token, since, user }) = hello else {
        return fail(link, ApiError::invalid(tr!("连接后的第一条消息须为 hello"), None)).await;
    };
    let Some(secret) = token.or(presented) else {
        return fail(link, ApiError::unauthenticated(tr!("请先登录"))).await;
    };
    let auth = match auth::authenticate(&st, secret.clone(), asked).await {
        Ok(auth) if auth.user_id == user => auth,
        Ok(_) => return fail(link, ApiError::unauthenticated(tr!("本机已切换账号，请重新登录"))).await,
        Err(e) => return fail(link, e).await,
    };
    // Subscribed before the first read, so nothing committed in between is missed.
    let mut hub = st.hub.subscribe();
    let mut sent = since;
    if !push(&st, link, &auth, &mut sent, true).await? {
        return Ok(());
    }
    // Answers to mutations the sync task makes later, while this goes on (docs/local/drive.md#排定先后).
    let (answers, mut answered) = mpsc::unbounded_channel();
    let mut ping = rt::interval(PING_EVERY);
    ping.tick().await;
    // A client that stopped answering is gone, even if the connection looks open.
    let mut heard = Instant::now();
    loop {
        tokio::select! {
            msg = link.recv() => match msg {
                Some(Ok(Heard::Text(text))) => {
                    heard = Instant::now();
                    if let Err(e) = handle(&st, link, (&secret, asked), &text, &answers).await? {
                        return fail(link, e).await;
                    }
                }
                None => return Ok(()),
                // Pongs to our pings and anything else show the client is still there.
                Some(Ok(Heard::Other)) => heard = Instant::now(),
                Some(Err(e)) => return Err(e),
            },
            note = hub.recv() => {
                let mine = match note {
                    Ok(owner) => *owner == *auth.user_id,
                    // Missed some notes: just look for anything new.
                    Err(RecvError::Lagged(_)) => true,
                    Err(RecvError::Closed) => return Ok(()),
                };
                if mine && !push(&st, link, &auth, &mut sent, false).await? {
                    return Ok(());
                }
            }
            answer = answered.recv() => match answer.expect("this holds a sender") {
                Ok(reply) => send(link, reply).await?,
                Err(e) => return fail(link, e).await,
            },
            _ = rt::sleep_until(heard + SILENT_LIMIT) => return Ok(()),
            _ = ping.tick() => {
                link.send(Said::Ping).await?;
                // The command line works in a process of its own, unheard here: a session it ended
                // (`reset-password`), or shared data it took away (`delete-user`), shows by the next ping.
                if !push(&st, link, &auth, &mut sent, false).await? {
                    return Ok(());
                }
            }
        }
    }
}

/// Sends the changes after `sent`; the first answer to `hello` goes even if there are none. Returns
/// false once the connection is closed: after telling the client to download everything again (it
/// reconnects from its new snapshot), or on an error.
async fn push<L: Link>(st: &AppState, link: &mut L, auth: &Auth, sent: &mut i64, first: bool) -> Result<bool, L::Error> {
    let (owner, token, since) = (auth.user_id.clone(), auth.token_id.clone(), *sent);
    let read = st.db.call(move |c| {
        // A token revoked or a session signed out since `hello` gets nothing more.
        let valid: bool =
            c.query_row("SELECT EXISTS (SELECT 1 FROM tokens WHERE id = ?1 AND user_id = ?2)", params![token, owner], |r| r.get(0))?;
        if !valid {
            return Err(ApiError::unauthenticated(tr!("登录已失效，请重新登录")));
        }
        let batch = changes_since(c, &owner, since)?;
        Ok((batch, if first { Some((store::prefs(c, &owner)?, store::devices(c, &owner)?)) } else { None }))
    });
    match read.await {
        Ok((batch, account)) => {
            if first || !batch.changes.is_empty() {
                let (prefs, devices) = account.unzip();
                send(link, ServerMessage::Changes { seq: batch.seq, changes: batch.changes, prefs, devices }).await?;
            }
            *sent = batch.seq;
            Ok(true)
        }
        Err(e) if e.code() == "resync" => {
            send(link, ServerMessage::Resync).await?;
            link.send(Said::Close).await?;
            Ok(false)
        }
        Err(e) => {
            fail(link, e).await?;
            Ok(false)
        }
    }
}

/// Handles a message after `hello`. A mutation is acknowledged, or rejected when the change itself
/// does not hold. Anything that is not a mutation carrying an id cannot be answered and ends the
/// connection, as does a mutation after the session ended or one the server failed at: that is no
/// fault of the change, which may still go through in the next session or after reconnecting. When
/// syncing through a drive, the sync task makes it and the answer comes through `answers`.
async fn handle<L: Link>(
    st: &AppState,
    link: &mut L,
    signed_in: (&str, Option<Language>),
    text: &str,
    answers: &mpsc::UnboundedSender<Result<ServerMessage, ApiError>>,
) -> Result<Result<(), ApiError>, L::Error> {
    let Ok(ClientMessage::Mutate { mutation }) = serde_json::from_str::<ClientMessage>(text) else {
        return Ok(Err(ApiError::invalid(tr!("无法识别的消息"), None)));
    };
    let Some(id) = mutation.get("id").and_then(|id| serde_json::from_value::<MutationId>(id.clone()).ok()) else {
        return Ok(Err(ApiError::invalid(tr!("改动缺少有效的 id"), None)));
    };
    let applied = match apply(st, signed_in, mutation).await {
        Ok((maker, m)) => match st.drive.route().await {
            Route::Drive(drive) => {
                let waiting = drive.mutate(maker, m, None);
                let answers = answers.clone();
                crate::spawn(async move {
                    // The connection may have closed meanwhile.
                    let _ = answers.send(reply(id, waiting.await.map(|a| a.seq)));
                });
                return Ok(Ok(()));
            }
            Route::Direct(_held) => direct(st, (maker, m)).await,
        },
        Err(e) => Err(e),
    };
    match reply(id, applied) {
        Ok(reply) => send(link, reply).await?,
        Err(e) => return Ok(Err(e)),
    }
    Ok(Ok(()))
}

/// What to tell the client of mutation `id`: acknowledged, rejected, or, when the session ended or
/// the server failed, nothing but the error that ends the connection.
fn reply(id: MutationId, applied: Result<i64, ApiError>) -> Result<ServerMessage, ApiError> {
    match applied {
        Ok(seq) => Ok(ServerMessage::Ack { id, seq }),
        Err(e) if matches!(e.code(), "unauthenticated" | "internal") => Err(e),
        Err(e) => Ok(ServerMessage::Reject { id, error: e.body() }),
    }
}

/// Who makes `mutation`, read, checked on every mutation so a token revoked meanwhile stops working
/// at once.
async fn apply(st: &AppState, (secret, asked): (&str, Option<Language>), mutation: Value) -> Result<(Maker, Mutation), ApiError> {
    let auth = auth::authenticate(st, secret.to_owned(), asked).await?;
    auth.require_write()?;
    let m: Mutation = from_value(mutation)?;
    Ok((auth.into(), m))
}

async fn direct(st: &AppState, (maker, m): (Maker, Mutation)) -> Result<i64, ApiError> {
    let now = st.clock.now();
    let hub = st.hub.clone();
    st.db
        .call(move |c| {
            let (applied, to) = mutate::apply(c, &maker.actor(), &m, now)?;
            hub.notify(&to);
            Ok(applied.seq)
        })
        .await
}

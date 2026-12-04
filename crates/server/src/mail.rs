//! Email reminders (docs/design/email.md): the mailbox they come from, the user's address verified with
//! a code, and each reminder sent as it comes.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use anyhow::{Context, bail};
use axum::extract::State;
use axum::http::StatusCode;
use jiff::{Timestamp, civil, tz};
use lettre::message::{Mailbox, header::ContentType};
use lettre::transport::smtp::authentication::Credentials;
use lettre::{Address, AsyncFileTransport, AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};
use nexttodo_core::board::{Board, Now};
use nexttodo_core::i18n;
use nexttodo_core::model::{Date, TaskId, Time};
use nexttodo_core::reminders::{self, Zone};
use nexttodo_core::tr;
use rusqlite::{Connection, params};
use serde::Deserialize;
use ts_rs::TS;
use uuid::Uuid;

use crate::auth::{self, Auth, User};
use crate::error::{ApiError, Json};
use crate::{AppState, store};

const MINUTE: i64 = 60_000;
const DAY: i64 = 24 * 60 * MINUTE;
/// How long a code to verify an address with holds.
const CODE_HOLDS: i64 = 10 * MINUTE;
/// How often a code may be entered wrong before it no longer holds.
const CODE_TRIES: u8 = 5;
/// How many codes a user may be sent in a day.
const CODES_A_DAY: usize = 10;
/// How long after its time a reminder is still sent.
const LATE: i64 = 10 * MINUTE;
/// How many reminders a user may be sent in a day.
const REMINDERS_A_DAY: usize = 200;

/// Where email goes out from.
pub struct Mail {
    from: Mailbox,
    transport: Transport,
    /// By user, the codes sent to verify an address with.
    asked: Mutex<HashMap<String, Asked>>,
    /// The users and time zones logged as unknown here, once each: a device may give one the database
    /// here doesn't have.
    unknown: Mutex<HashSet<(String, String)>>,
}

enum Transport {
    Smtp(AsyncSmtpTransport<Tokio1Executor>),
    /// For development: each message a file in a directory, not sent.
    Dir(AsyncFileTransport<Tokio1Executor>),
}

#[derive(Default)]
struct Asked {
    /// When codes were sent in the last day, the latest last.
    sent: Vec<i64>,
    code: Option<Code>,
}

struct Code {
    address: Address,
    digits: String,
    until: i64,
    tries: u8,
}

impl Mail {
    /// As the variables `var` gives set it (docs/design/email.md#发信邮箱); none without a mail server.
    pub fn new(var: impl Fn(&str) -> Option<String>) -> anyhow::Result<Option<Mail>> {
        // Compose passes an empty one for what `.env` has not.
        let var = |name: &str| var(name).filter(|v| !v.is_empty());
        let (transport, from) = if let Some(dir) = var("NEXTTODO_MAIL_DIR") {
            std::fs::create_dir_all(&dir)?;
            (Transport::Dir(AsyncFileTransport::new(dir)), var("NEXTTODO_MAIL_FROM").unwrap_or_else(|| "nexttodo@localhost".into()))
        } else if let Some(host) = var("NEXTTODO_SMTP_HOST") {
            let port =
                var("NEXTTODO_SMTP_PORT").map(|p| p.parse::<u16>()).transpose().with_context(|| tr!("NEXTTODO_SMTP_PORT 须为端口号"))?;
            let smtp = match port {
                None | Some(465) => AsyncSmtpTransport::<Tokio1Executor>::relay(&host)?,
                Some(port) => AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(&host)?.port(port),
            };
            let username = var("NEXTTODO_SMTP_USERNAME");
            let smtp = match (&username, var("NEXTTODO_SMTP_PASSWORD")) {
                (Some(username), Some(password)) => smtp.credentials(Credentials::new(username.clone(), password)),
                (None, None) => smtp,
                _ => bail!(tr!("NEXTTODO_SMTP_USERNAME 和 NEXTTODO_SMTP_PASSWORD 须同时设置")),
            };
            let from = var("NEXTTODO_MAIL_FROM")
                .or(username)
                .with_context(|| tr!("缺少发件地址：请设置 NEXTTODO_MAIL_FROM 或 NEXTTODO_SMTP_USERNAME"))?;
            (Transport::Smtp(smtp.timeout(Some(Duration::from_secs(20))).build()), from)
        } else {
            return Ok(None);
        };
        let from = from.parse().with_context(|| tr!("发件地址 {{from}} 格式错误", from = from))?;
        Ok(Some(Mail { from: Mailbox::new(Some("NextTodo".into()), from), transport, asked: Mutex::default(), unknown: Mutex::default() }))
    }

    /// Sends `body` to `to` under `subject`. On failure, why, without the address: what the mail
    /// server answered may have it.
    async fn send(&self, to: Address, subject: &str, body: String) -> Result<(), String> {
        let message = Message::builder()
            .message_id(Some(format!("<{}@{}>", Uuid::now_v7(), self.from.email.domain())))
            .from(self.from.clone())
            .to(Mailbox::new(None, to))
            .subject(subject)
            .header(ContentType::TEXT_PLAIN)
            .body(body)
            .expect("a sender and a recipient");
        match &self.transport {
            Transport::Smtp(smtp) => smtp.send(message).await.map(drop).map_err(|e| match e.status() {
                Some(code) => format!("the mail server answered {code}"),
                None => e.to_string(),
            }),
            Transport::Dir(dir) => dir.send(message).await.map(drop).map_err(|e| e.to_string()),
        }
    }
}

impl AppState {
    pub fn with_mail(self, mail: Mail) -> Self {
        AppState { mail: Some(Arc::new(mail)), ..self }
    }
}

fn mail(st: &AppState) -> Result<&Mail, ApiError> {
    st.mail.as_deref().ok_or_else(|| ApiError::not_found(tr!("服务器未配置发信邮箱")))
}

#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct EmailAddress {
    address: String,
}

/// Sends a code to verify `address` with (docs/design/email.md#用户的设置).
pub async fn send_code(State(st): State<AppState>, auth: Auth, Json(req): Json<EmailAddress>) -> Result<StatusCode, ApiError> {
    auth.require_device()?;
    let mail = mail(&st)?;
    let address: Address = req.address.trim().parse().map_err(|_| ApiError::invalid(tr!("邮箱地址格式错误"), Some("address".into())))?;
    let now = st.clock.now();
    {
        let mut asked = mail.asked.lock().expect("not poisoned");
        let sent = &mut asked.entry(auth.user_id.clone()).or_default().sent;
        sent.retain(|&at| at > now - DAY);
        if sent.last().is_some_and(|&at| at > now - MINUTE) {
            return Err(ApiError::too_many(tr!("发送过于频繁，请 1 分钟后重试")));
        }
        if sent.len() >= CODES_A_DAY {
            return Err(ApiError::too_many(tr!("今天发送验证码的次数已达上限，请明天重试")));
        }
        sent.push(now);
    }
    let digits = format!("{:06}", rand::random_range(0..1_000_000));
    let body = tr!("验证码：{{digits}}\n\n10 分钟内有效。如非本人在 NextTodo 中验证邮箱，请忽略此邮件。", digits = digits);
    if let Err(why) = mail.send(address.clone(), &tr!("NextTodo 验证码"), body).await {
        tracing::warn!(user = auth.user_id, why, "verification code not sent");
        return Err(ApiError::upstream(tr!("无法发送验证码，请检查邮箱地址，或联系管理员检查发信邮箱")));
    }
    let code = Code { address, digits, until: now + CODE_HOLDS, tries: 0 };
    mail.asked.lock().expect("not poisoned").entry(auth.user_id).or_default().code = Some(code);
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct EmailCode {
    code: String,
}

/// Takes the address the code was sent to as the user's, with email reminders on.
pub async fn verify(State(st): State<AppState>, auth: Auth, Json(req): Json<EmailCode>) -> Result<Json<User>, ApiError> {
    auth.require_device()?;
    let mail = mail(&st)?;
    let now = st.clock.now();
    let address = {
        let mut asked = mail.asked.lock().expect("not poisoned");
        let wrong = |message: String| ApiError::invalid(message, Some("code".into()));
        let asked = asked.entry(auth.user_id.clone()).or_default();
        let Some(code) = asked.code.as_mut().filter(|c| c.until > now) else {
            return Err(wrong(tr!("验证码已过期，请重新发送")));
        };
        if code.digits != req.code.trim() {
            code.tries += 1;
            if code.tries < CODE_TRIES {
                return Err(wrong(tr!("验证码错误")));
            }
            asked.code = None;
            return Err(wrong(tr!("验证码错误次数过多，请重新发送")));
        }
        asked.code.take().expect("checked").address
    };
    let user = auth.user_id;
    st.db
        .call(move |c| {
            c.execute("UPDATE users SET email = ?1, email_reminders = 1 WHERE id = ?2", params![address.to_string(), user])?;
            Ok(auth::load_user(c, &user)?)
        })
        .await
        .map(Json)
}

/// Sends the reminders that have come, at the start of each minute (docs/design/email.md#什么时候发).
pub async fn run(st: AppState) {
    loop {
        let wait = MINUTE - st.clock.now().rem_euclid(MINUTE);
        tokio::time::sleep(Duration::from_millis(wait.unsigned_abs())).await;
        send_due(&st).await;
    }
}

/// Sends the reminders that have come by now, not long ago, and have not been sent. A failure is
/// logged, and tried again the next time while not too late, with the user's others after it: waiting
/// on the mail server once, not for each, should it or the address keep failing.
pub async fn send_due(st: &AppState) {
    let mail = st.mail.as_deref().expect("a server that sends email");
    let now = st.clock.now();
    // A failure is already logged by the error conversion, here and below.
    let Ok(users) = st.db.call(move |c| Ok(users(c, now)?)).await else { return };
    for (user, address, zone) in users {
        let zone = match tz::TimeZone::get(&zone) {
            Ok(zone) => Local(zone),
            Err(_) => {
                if mail.unknown.lock().expect("not poisoned").insert((user.clone(), zone.clone())) {
                    tracing::warn!(user, zone, "unknown time zone, no email reminders");
                }
                continue;
            }
        };
        let id = user.clone();
        let Ok(due) = st.db.call(move |c| due(c, &id, &zone, now)).await else { continue };
        let address: Address = address.parse().expect("an address verified");
        for r in due {
            if let Err(why) = mail.send(address.clone(), &r.title, r.body).await {
                tracing::warn!(user, why, "email reminder not sent");
                break;
            }
            let (user, sent) = (user.clone(), st.clock.now());
            let _ = st
                .db
                .call(move |c| {
                    c.execute(
                        "INSERT INTO email_sent (user_id, task_id, at, sent_at) VALUES (?1, ?2, ?3, ?4)",
                        params![user, r.task, r.at, sent],
                    )?;
                    Ok(())
                })
                .await;
        }
    }
}

/// The users with email reminders on and a time zone: id, address and time zone. Clears what was
/// sent a day ago and before, which counts no more.
fn users(c: &Connection, now: i64) -> rusqlite::Result<Vec<(String, String, String)>> {
    c.execute("DELETE FROM email_sent WHERE sent_at <= ?1", [now - DAY])?;
    c.prepare_cached("SELECT id, email, prefs ->> 'time_zone' FROM users WHERE email_reminders AND prefs ->> 'time_zone' IS NOT NULL")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect()
}

struct Due {
    task: TaskId,
    at: i64,
    title: String,
    body: String,
}

/// The reminders of `user` that have come by `now`, not too late, and not sent yet, as many as the day
/// has room for; their bodies in the user's language.
fn due(c: &Connection, user: &str, zone: &Local, now: i64) -> Result<Vec<Due>, ApiError> {
    let snap = store::snapshot(c, user)?;
    let board = Board::new(&snap, Now::utc(now), user);
    let sent: HashSet<(TaskId, i64)> = c
        .prepare_cached("SELECT task_id, at FROM email_sent WHERE user_id = ?1 AND at > ?2")?
        .query_map(params![user, now - LATE], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    let today: u32 =
        c.query_row("SELECT count(*) FROM email_sent WHERE user_id = ?1 AND sent_at > ?2", params![user, now - DAY], |r| r.get(0))?;
    let due: Vec<Due> = i18n::answering_blocking(store::language(c, user)?, || {
        let off = tr!("可在 NextTodo 的“设置 → 提醒”中关闭邮件提醒。");
        reminders::reminders(&board, zone)
            .into_iter()
            .filter(|r| r.at > now - LATE && r.at <= now && !sent.contains(&(r.task.id, r.at)))
            .map(|r| Due {
                task: r.task.id,
                at: r.at,
                title: r.task.title.as_str().to_owned(),
                body: if r.body.is_empty() { off.clone() } else { format!("{}\n\n{off}", r.body) },
            })
            .collect()
    });
    let room = REMINDERS_A_DAY.saturating_sub(today as usize);
    if due.len() > room {
        tracing::warn!(user, "over the email reminders a day");
    }
    Ok(due.into_iter().take(room).collect())
}

/// A time zone of the database here.
struct Local(tz::TimeZone);

impl Zone for Local {
    fn moment(&self, date: &Date, time: &Time) -> Option<i64> {
        let date: civil::Date = date.as_str().parse().expect("YYYY-MM-DD");
        let time: civil::Time = time.as_str().parse().expect("HH:MM");
        self.0.to_timestamp(date.to_datetime(time)).ok().map(Timestamp::as_millisecond)
    }

    fn date(&self, ms: i64) -> Option<Date> {
        let d = self.0.to_datetime(Timestamp::from_millisecond(ms).ok()?).date();
        Date::try_from(format!("{:04}-{:02}-{:02}", d.year(), d.month(), d.day())).ok()
    }
}

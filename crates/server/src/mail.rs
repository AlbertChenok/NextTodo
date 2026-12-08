//! Email reminders (docs/design/email.md): the mailbox they come from, which the administrator sets, the
//! user's address verified with a code, and each reminder sent as it comes.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};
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
use serde::{Deserialize, Serialize};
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

/// The mailbox reminders go out from, as its administrator sets it (docs/design/email.md#发信邮箱).
#[derive(Serialize, Deserialize, TS, Clone)]
#[serde(deny_unknown_fields)]
#[ts(export, rename = "SmtpSettings")]
pub struct Smtp {
    /// The mail server, such as `smtp.qq.com`.
    pub host: String,
    /// 465, encrypted as it connects; any other, with STARTTLS.
    pub port: u16,
    /// Empty to send without signing in.
    pub username: String,
    /// Never given back: empty there, and when saving, kept as it was.
    pub password: String,
    /// The address it comes from; none for the username.
    #[ts(optional)]
    pub from: Option<String>,
    /// The name it comes from.
    pub name: String,
}

impl Smtp {
    /// As the environment `var` gave it before the app could set it (docs/deploy.md); none without a
    /// mail server.
    pub fn from_env(var: impl Fn(&str) -> Option<String>) -> anyhow::Result<Option<Smtp>> {
        let Some(host) = var("NEXTTODO_SMTP_HOST") else { return Ok(None) };
        let port = var("NEXTTODO_SMTP_PORT").map(|p| p.parse()).transpose().with_context(|| tr!("NEXTTODO_SMTP_PORT 须为端口号"))?;
        let (username, password) = (var("NEXTTODO_SMTP_USERNAME").unwrap_or_default(), var("NEXTTODO_SMTP_PASSWORD").unwrap_or_default());
        if username.is_empty() != password.is_empty() {
            bail!(tr!("NEXTTODO_SMTP_USERNAME 和 NEXTTODO_SMTP_PASSWORD 须同时设置"));
        }
        let smtp = Smtp { host, port: port.unwrap_or(465), username, password, from: var("NEXTTODO_MAIL_FROM"), name: "NextTodo".into() };
        smtp.sender(None)?;
        Ok(Some(smtp))
    }

    /// What sends from it; into the files of `dir` instead, where one is given.
    fn sender(&self, dir: Option<&Path>) -> Result<Sender, ApiError> {
        let wrong = |message: String, field: &str| ApiError::invalid(message, Some(field.into()));
        let from = self.from.as_deref().filter(|f| !f.trim().is_empty()).unwrap_or(&self.username).trim();
        if from.is_empty() {
            return Err(wrong(tr!("请填写发件地址"), "from"));
        }
        let from: Address = from.parse().map_err(|_| wrong(tr!("发件地址 {{from}} 格式错误", from = from), "from"))?;
        let name = self.name.trim();
        if name.is_empty() || name.chars().count() > 64 {
            return Err(wrong(tr!("发件人名称须为 1–64 个字符"), "name"));
        }
        let host = self.host.trim();
        if !host_name(host) {
            return Err(wrong(tr!("发信服务器地址格式错误"), "host"));
        }
        let transport = match dir {
            Some(dir) => Transport::Dir(AsyncFileTransport::new(dir)),
            None => {
                let smtp = match self.port {
                    465 => AsyncSmtpTransport::<Tokio1Executor>::relay(host),
                    port => AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(host).map(|t| t.port(port)),
                }
                .map_err(|_| wrong(tr!("发信服务器地址格式错误"), "host"))?;
                let smtp = match self.username.trim() {
                    "" => smtp,
                    username => smtp.credentials(Credentials::new(username.into(), self.password.clone())),
                };
                Transport::Smtp(smtp.timeout(Some(Duration::from_secs(20))).build())
            }
        };
        Ok(Sender { from: Mailbox::new(Some(name.into()), from), transport })
    }
}

/// Where email goes out from: the mailbox set, should there be one, and the codes asked for.
pub struct Mail {
    sender: RwLock<Option<Arc<Sender>>>,
    /// For development: each message a file in it, not sent (`NEXTTODO_MAIL_DIR`).
    dir: Option<PathBuf>,
    /// By user, the codes sent to verify an address with.
    asked: Mutex<HashMap<String, Asked>>,
    /// The users and time zones logged as unknown here, once each: a device may give one the database
    /// here doesn't have.
    unknown: Mutex<HashSet<(String, String)>>,
}

struct Sender {
    from: Mailbox,
    transport: Transport,
}

enum Transport {
    Smtp(AsyncSmtpTransport<Tokio1Executor>),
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
    /// Sending from the mailbox `smtp`, as kept; into the files of `dir` instead, for development, from
    /// there whatever is kept.
    pub fn new(smtp: Option<Smtp>, dir: Option<PathBuf>) -> anyhow::Result<Mail> {
        let sender = match (&dir, smtp) {
            (Some(dir), smtp) => {
                std::fs::create_dir_all(dir)?;
                let smtp = smtp.unwrap_or_else(|| Smtp {
                    host: "localhost".into(),
                    port: 465,
                    username: String::new(),
                    password: String::new(),
                    from: Some("nexttodo@localhost".into()),
                    name: "NextTodo".into(),
                });
                Some(Arc::new(smtp.sender(Some(dir))?))
            }
            // Kept by the app, it was good then.
            (None, Some(smtp)) => Some(Arc::new(smtp.sender(None)?)),
            (None, None) => None,
        };
        Ok(Mail { sender: RwLock::new(sender), dir, asked: Mutex::default(), unknown: Mutex::default() })
    }

    /// Whether a mailbox is set to send from.
    pub fn sends(&self) -> bool {
        self.sender.read().expect("not poisoned").is_some()
    }

    fn sender(&self) -> Option<Arc<Sender>> {
        self.sender.read().expect("not poisoned").clone()
    }

    /// Sends `body` to `to` under `subject`; on failure, why, to be logged.
    async fn send(&self, to: Address, subject: &str, body: String) -> Result<(), String> {
        let sender = self.sender().ok_or("no mailbox")?;
        send(&sender, to, subject, body).await.map_err(|why| why.logged)
    }
}

/// Why a message was not sent.
struct Unsent {
    /// All of it, for the administrator trying the mailbox out.
    told: String,
    /// For the log: of what the mail server answered, the code alone, as what it said may have the address.
    logged: String,
}

/// Whether `host` is a domain name, written with the root's dot at the end or not, or an IP address, as
/// a mail server's is given: not a URL.
fn host_name(host: &str) -> bool {
    let label = |l: &str| {
        (1..=63).contains(&l.len()) && !l.starts_with('-') && !l.ends_with('-') && l.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    };
    let name = host.strip_suffix('.').unwrap_or(host);
    host.parse::<std::net::IpAddr>().is_ok() || (name.len() <= 253 && name.split('.').all(label))
}

/// Sends `body` from `sender` to `to` under `subject`.
async fn send(sender: &Sender, to: Address, subject: &str, body: String) -> Result<(), Unsent> {
    let message = Message::builder()
        .message_id(Some(format!("<{}@{}>", Uuid::now_v7(), sender.from.email.domain())))
        .from(sender.from.clone())
        .to(Mailbox::new(None, to))
        .subject(subject)
        .header(ContentType::TEXT_PLAIN)
        .body(body)
        .expect("a sender and a recipient");
    match &sender.transport {
        Transport::Smtp(smtp) => smtp.send(message).await.map(drop).map_err(|e| Unsent {
            told: e.to_string(),
            logged: e.status().map_or_else(|| e.to_string(), |code| format!("the mail server answered {code}")),
        }),
        Transport::Dir(dir) => dir.send(message).await.map(drop).map_err(|e| Unsent { told: e.to_string(), logged: e.to_string() }),
    }
}

impl AppState {
    pub fn with_mail(self, mail: Mail) -> Self {
        AppState { mail: Some(Arc::new(mail)), ..self }
    }
}

fn mail(st: &AppState) -> Result<&Mail, ApiError> {
    st.mail.as_deref().filter(|m| m.sends()).ok_or_else(|| ApiError::not_found(tr!("服务器未配置发信邮箱")))
}

/// The mailbox kept, with its password.
pub fn kept(c: &Connection) -> rusqlite::Result<Option<Smtp>> {
    let smtp: Option<String> = c.query_row("SELECT smtp FROM server_settings", [], |r| r.get(0))?;
    Ok(smtp.map(|s| serde_json::from_str(&s).expect("written by `put_mailbox`")))
}

/// The administrator's, on a server that can send email: none other may see or change the mailbox.
fn admin(st: &AppState, auth: &Auth) -> Result<Arc<Mail>, ApiError> {
    auth.require_device()?;
    if !auth.is_admin {
        return Err(ApiError::forbidden(tr!("仅管理员可以改服务器的设置")));
    }
    st.mail.clone().ok_or_else(|| ApiError::not_found(tr!("这台服务器不能发邮件")))
}

/// The mailbox reminders go out from, without its password; none until it is set.
pub async fn get_mailbox(State(st): State<AppState>, auth: Auth) -> Result<Json<Option<Smtp>>, ApiError> {
    admin(&st, &auth)?;
    let smtp = st.db.call(|c| Ok(kept(c)?)).await?;
    Ok(Json(smtp.map(|s| Smtp { password: String::new(), ..s })))
}

/// `smtp` with the password kept, where it gives none.
fn with_password(c: &Connection, smtp: Smtp) -> Result<Smtp, ApiError> {
    if !smtp.password.is_empty() || smtp.username.trim().is_empty() {
        return Ok(smtp);
    }
    let kept = kept(c)?.filter(|k| k.username == smtp.username);
    let password = kept.map(|k| k.password).ok_or_else(|| ApiError::invalid(tr!("请填写密码"), Some("password".into())))?;
    Ok(Smtp { password, ..smtp })
}

/// Sends from `smtp` from now on.
pub async fn put_mailbox(State(st): State<AppState>, auth: Auth, Json(smtp): Json<Smtp>) -> Result<Json<Smtp>, ApiError> {
    let mail = admin(&st, &auth)?;
    // In one turn of the database, so that the password kept is the one saved last, and what sends is
    // what was saved.
    let smtp = st
        .db
        .call(move |c| {
            let smtp = with_password(c, smtp)?;
            let sender = Arc::new(smtp.sender(mail.dir.as_deref())?);
            c.execute("UPDATE server_settings SET smtp = ?1", [serde_json::to_string(&smtp).expect("plain data")])?;
            *mail.sender.write().expect("not poisoned") = Some(sender);
            Ok(smtp)
        })
        .await?;
    Ok(Json(Smtp { password: String::new(), ..smtp }))
}

/// Sends no email from now on: reminders, and codes to verify addresses.
pub async fn delete_mailbox(State(st): State<AppState>, auth: Auth) -> Result<StatusCode, ApiError> {
    let mail = admin(&st, &auth)?;
    st.db
        .call(move |c| {
            c.execute("UPDATE server_settings SET smtp = NULL", [])?;
            *mail.sender.write().expect("not poisoned") = None;
            Ok(())
        })
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Serialize, TS)]
#[ts(export)]
pub struct MailboxTested {
    /// Where the message went: the administrator's address, or else the mailbox's own.
    to: String,
}

/// Sends a message from `smtp`, not kept, to the administrator's verified address, or else to itself;
/// what failed, as the mail server answered it.
pub async fn test_mailbox(State(st): State<AppState>, auth: Auth, Json(smtp): Json<Smtp>) -> Result<Json<MailboxTested>, ApiError> {
    let mail = admin(&st, &auth)?;
    let smtp = st.db.call(move |c| with_password(c, smtp)).await?;
    let sender = smtp.sender(mail.dir.as_deref())?;
    let user = auth.user_id.clone();
    let own: Option<String> = st.db.call(move |c| Ok(c.query_row("SELECT email FROM users WHERE id = ?1", [user], |r| r.get(0))?)).await?;
    let to = own.and_then(|a| a.parse().ok()).unwrap_or_else(|| sender.from.email.clone());
    let body = tr!("这是一封测试邮件。收到它，说明 NextTodo 能从这个邮箱发出邮件提醒。");
    send(&sender, to.clone(), &tr!("NextTodo 测试邮件"), body)
        .await
        .map_err(|why| ApiError::upstream(tr!("发送失败：{{why}}", why = why.told)))?;
    Ok(Json(MailboxTested { to: to.to_string() }))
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
    let Some(mail) = st.mail.as_deref().filter(|m| m.sends()) else { return };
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

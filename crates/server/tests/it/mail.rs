//! Email reminders (docs/design/email.md).

use axum::http::StatusCode;
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use nexttodo_server::mail::send_due;
use serde_json::{Value, json};

use crate::common::TestApp;

/// What was sent since the last time: to whom, under what subject, saying what, in no particular order.
fn take(t: &TestApp) -> Vec<(String, String, String)> {
    let mut sent = Vec::new();
    for file in std::fs::read_dir(t.mail_dir()).unwrap() {
        let path = file.unwrap().path();
        let message = std::fs::read_to_string(&path).unwrap().replace("\r\n", "\n");
        std::fs::remove_file(path).unwrap();
        let (head, body) = message.split_once("\n\n").unwrap();
        let head = head.replace("\n ", " ");
        let header = |name: &str| head.lines().find_map(|l| l.strip_prefix(&format!("{name}: "))).unwrap().to_owned();
        let decode = |b64: &str| String::from_utf8(STANDARD.decode(b64.replace('\n', "")).unwrap()).unwrap();
        // Encoded words, `=?utf-8?b?…?=`, with no space between two of them.
        let mut subject = String::new();
        let mut encoded = false;
        for word in header("Subject").split(' ') {
            match word.strip_prefix("=?utf-8?b?").and_then(|w| w.strip_suffix("?=")) {
                Some(b64) => {
                    if !subject.is_empty() && !encoded {
                        subject.push(' ');
                    }
                    subject.push_str(&decode(b64));
                    encoded = true;
                }
                None => {
                    if !subject.is_empty() {
                        subject.push(' ');
                    }
                    subject.push_str(word);
                    encoded = false;
                }
            }
        }
        let body = match header("Content-Transfer-Encoding").as_str() {
            "base64" => decode(body),
            // As text that is mostly ASCII goes.
            "quoted-printable" => unquote(body),
            other => panic!("{other}"),
        };
        sent.push((header("To"), subject, body.replace("\r\n", "\n")));
    }
    sent.sort();
    sent
}

/// Quoted-printable text, decoded.
fn unquote(text: &str) -> String {
    let text = text.replace("=\n", "");
    let mut bytes = Vec::new();
    let mut rest = text.as_bytes();
    while let Some((&b, tail)) = rest.split_first() {
        if b == b'=' {
            bytes.push(u8::from_str_radix(std::str::from_utf8(&tail[..2]).unwrap(), 16).unwrap());
            rest = &tail[2..];
        } else {
            bytes.push(b);
            rest = tail;
        }
    }
    String::from_utf8(bytes).unwrap()
}

/// The code in the one message sent since the last time, to `address`.
fn code_sent(t: &TestApp, address: &str) -> String {
    let sent = take(t);
    assert_eq!(sent.iter().map(|(to, subject, _)| (to.as_str(), subject.as_str())).collect::<Vec<_>>(), [(address, "NextTodo 验证码")]);
    sent[0].2.strip_prefix("验证码：").unwrap()[..6].to_owned()
}

/// Has the user of session `secret` take `address`, verified, and returns the user.
async fn verify(t: &TestApp, secret: &str, address: &str) -> Value {
    let r = t.call("POST", "/me/email", Some(secret), Some(json!({ "address": address }))).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{}", r.body);
    let code = code_sent(t, address);
    let r = t.call("POST", "/me/email/verify", Some(secret), Some(json!({ "code": code }))).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    r.body
}

#[tokio::test]
async fn an_address_is_the_users_once_the_code_sent_to_it_is_entered() {
    let t = TestApp::with_mail();
    let alice = t.admin().await;
    assert_eq!(t.call("GET", "/settings", Some(&alice), None).await.body["mail"], true);
    let plain = TestApp::new();
    assert_eq!(plain.call("GET", "/settings", Some(&plain.admin().await), None).await.body["mail"], false);
    let me = t.call("GET", "/me", Some(&alice), None).await.body;
    assert_eq!((&me["email"], &me["email_reminders"]), (&Value::Null, &json!(false)));
    let r = t.call("PATCH", "/me", Some(&alice), Some(json!({ "email_reminders": true }))).await;
    assert_eq!((r.status, &r.body["message"]), (StatusCode::BAD_REQUEST, &json!("须先验证邮箱")));
    let r = t.call("POST", "/me/email", Some(&alice), Some(json!({ "address": "alice" }))).await;
    assert_eq!((r.status, &r.body["details"]["field"]), (StatusCode::BAD_REQUEST, &json!("address")));

    let r = t.call("POST", "/me/email", Some(&alice), Some(json!({ "address": " alice@example.com " }))).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{}", r.body);
    let code = code_sent(&t, "alice@example.com");
    let r = t.call("POST", "/me/email", Some(&alice), Some(json!({ "address": "alice@example.com" }))).await;
    assert_eq!(r.status, StatusCode::TOO_MANY_REQUESTS, "once a minute");
    let wrong = format!("{:06}", (code.parse::<u32>().unwrap() + 1) % 1_000_000);
    let r = t.call("POST", "/me/email/verify", Some(&alice), Some(json!({ "code": wrong }))).await;
    assert_eq!(
        (r.status, &r.body["details"]["field"], &r.body["message"]),
        (StatusCode::BAD_REQUEST, &json!("code"), &json!("验证码错误"))
    );
    let r = t.call("POST", "/me/email/verify", Some(&alice), Some(json!({ "code": code }))).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!((&r.body["email"], &r.body["email_reminders"]), (&json!("alice@example.com"), &json!(true)));
    let r = t.call("POST", "/me/email/verify", Some(&alice), Some(json!({ "code": code }))).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST, "used up");

    // Off and on again, with the address kept.
    let r = t.call("PATCH", "/me", Some(&alice), Some(json!({ "email_reminders": false }))).await;
    assert_eq!((&r.body["email"], &r.body["email_reminders"]), (&json!("alice@example.com"), &json!(false)));
    let r = t.call("PATCH", "/me", Some(&alice), Some(json!({ "email_reminders": true }))).await;
    assert_eq!(r.body["email_reminders"], true);

    // Another address: the one before until the code sent to it is entered.
    t.advance(61_000);
    let r = t.call("POST", "/me/email", Some(&alice), Some(json!({ "address": "a@example.org" }))).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT);
    let code = code_sent(&t, "a@example.org");
    assert_eq!(t.call("GET", "/me", Some(&alice), None).await.body["email"], "alice@example.com");
    let r = t.call("POST", "/me/email/verify", Some(&alice), Some(json!({ "code": code }))).await;
    assert_eq!(r.body["email"], "a@example.org");

    // Only from a device signed in: a token could send to any address.
    let token = t.call("POST", "/tokens", Some(&alice), Some(json!({ "name": "agent", "scope": "write" }))).await.body["secret"].clone();
    let token = token.as_str().unwrap();
    t.advance(61_000);
    assert_eq!(t.call("POST", "/me/email", Some(token), Some(json!({ "address": "x@example.org" }))).await.status, StatusCode::FORBIDDEN);
    assert_eq!(t.call("PATCH", "/me", Some(token), Some(json!({ "email_reminders": false }))).await.status, StatusCode::FORBIDDEN);
    assert!(take(&t).is_empty());
}

#[tokio::test]
async fn a_code_holds_ten_minutes_and_five_tries_and_ten_are_sent_a_day() {
    let t = TestApp::with_mail();
    let alice = t.admin().await;
    let send = || t.call("POST", "/me/email", Some(&alice), Some(json!({ "address": "alice@example.com" })));
    let enter = |code: String| t.call("POST", "/me/email/verify", Some(&alice), Some(json!({ "code": code })));
    assert_eq!(send().await.status, StatusCode::NO_CONTENT);
    let code = code_sent(&t, "alice@example.com");
    let wrong = format!("{:06}", (code.parse::<u32>().unwrap() + 1) % 1_000_000);
    for _ in 0..4 {
        assert_eq!(enter(wrong.clone()).await.body["message"], "验证码错误");
    }
    assert_eq!(enter(wrong).await.body["message"], "验证码错误次数过多，请重新发送");
    assert_eq!(enter(code).await.body["message"], "验证码已过期，请重新发送");

    t.advance(61_000);
    assert_eq!(send().await.status, StatusCode::NO_CONTENT);
    let code = code_sent(&t, "alice@example.com");
    t.advance(10 * 60_000);
    assert_eq!(enter(code).await.body["message"], "验证码已过期，请重新发送");

    for _ in 2..10 {
        t.advance(61_000);
        assert_eq!(send().await.status, StatusCode::NO_CONTENT);
    }
    t.advance(61_000);
    let r = send().await;
    assert_eq!((r.status, &r.body["message"]), (StatusCode::TOO_MANY_REQUESTS, &json!("今天发送验证码的次数已达上限，请明天重试")));
    t.advance(24 * 3_600_000 - 9 * 61_000);
    assert_eq!(send().await.status, StatusCode::NO_CONTENT, "a day after the first of them");
}

#[tokio::test]
async fn reminders_go_out_once_as_they_come_by_the_users_clock_while_not_too_late() {
    let t = TestApp::with_mail();
    let alice = t.admin().await;
    let bob = t.user(&alice, "bob").await;
    verify(&t, &alice, "alice@example.com").await;
    verify(&t, &bob, "bob@example.com").await;
    // Alice is in Shanghai, where the clock is at 2025-11-01 20:26:40 (12:26:40 UTC); Bob's devices
    // have not said where he is.
    assert_eq!(t.mutate(&alice, json!([{ "op": "prefs.set", "time_zone": "Asia/Shanghai" }])).await.status, StatusCode::OK);
    t.ok(&alice, "mkdir", json!({ "path": "/工作" })).await;
    t.ok(&alice, "add", json!({ "title": "交周报", "folder": "/工作", "due": "2025-11-01 20:30", "remind": 0 })).await;
    t.ok(&alice, "add", json!({ "title": "早就过了", "due": "2025-11-01 20:16", "remind": 0 })).await;
    t.ok(&alice, "add", json!({ "title": "明天", "due": "2025-11-02 09:00", "remind": 0 })).await;
    t.ok(&bob, "add", json!({ "title": "鲍勃的", "due": "2025-11-01 20:30", "remind": 0 })).await;
    // Reminded before the first date there is: never.
    t.ok(&alice, "add", json!({ "title": "公元元年", "due": "0000-01-01 00:00", "remind": 5 })).await;
    send_due(&t.state).await;
    assert_eq!(take(&t), []);

    t.advance(4 * 60_000);
    send_due(&t.state).await;
    let footer = "可在 NextTodo 的“设置 → 提醒”中关闭邮件提醒。";
    let sent = |title: &str, body: &str| ("alice@example.com".to_owned(), title.to_owned(), format!("{body}\n\n{footer}"));
    assert_eq!(take(&t), [sent("交周报", "今天 20:30 截止 · 工作")]);
    send_due(&t.state).await;
    assert_eq!(take(&t), [], "sent once");

    // Its time moved, it is reminded again.
    t.ok(&alice, "edit", json!({ "task": 1, "due": "2025-11-01 20:31" })).await;
    t.advance(60_000);
    send_due(&t.state).await;
    assert_eq!(take(&t), [sent("交周报", "今天 20:31 截止 · 工作")]);

    // Not sent, it is tried again the next minute.
    std::fs::remove_dir_all(t.mail_dir()).unwrap();
    t.ok(&alice, "add", json!({ "title": "再试", "due": "2025-11-01 20:32", "remind": 0 })).await;
    t.advance(60_000);
    send_due(&t.state).await;
    std::fs::create_dir(t.mail_dir()).unwrap();
    t.advance(60_000);
    send_due(&t.state).await;
    assert_eq!(take(&t), [sent("再试", "今天 20:32 截止")]);

    // Off, none.
    t.call("PATCH", "/me", Some(&alice), Some(json!({ "email_reminders": false }))).await;
    t.ok(&alice, "add", json!({ "title": "关了", "due": "2025-11-01 20:34", "remind": 0 })).await;
    t.advance(60_000);
    send_due(&t.state).await;
    assert_eq!(take(&t), []);
}

#[tokio::test]
async fn a_reminder_is_written_in_its_users_language() {
    let t = TestApp::with_mail();
    let alice = t.admin().await;
    verify(&t, &alice, "alice@example.com").await;
    let prefs = json!([{ "op": "prefs.set", "language": "en", "time_zone": "Asia/Shanghai" }]);
    assert_eq!(t.mutate(&alice, prefs).await.status, StatusCode::OK);
    t.ok(&alice, "mkdir", json!({ "path": "/Work" })).await;
    t.ok(&alice, "add", json!({ "title": "Report", "folder": "/Work", "due": "2025-11-01 20:30", "remind": 0 })).await;
    t.ok(&alice, "add", json!({ "title": "Visa", "due": "2025-11-20", "remind": "19d 20:30" })).await;
    t.advance(4 * 60_000);
    send_due(&t.state).await;
    let footer = "Turn email reminders off in NextTodo under “Settings → Reminders”.";
    let sent = |title: &str, body: &str| ("alice@example.com".to_owned(), title.to_owned(), format!("{body}\n\n{footer}"));
    assert_eq!(take(&t), [sent("Report", "Due today 20:30 · Work"), sent("Visa", "Due Nov 20")]);
}

#[tokio::test]
async fn the_administrator_sets_the_mailbox_and_its_password_stays_on_the_server() {
    let t = TestApp::with_mail();
    let alice = t.admin().await;
    let bob = t.user(&alice, "bob").await;
    assert_eq!(t.call("GET", "/settings/mail", Some(&alice), None).await.body, Value::Null);
    // The root's dot at the end too.
    let mailbox =
        json!({ "host": "smtp.example.com.", "port": 587, "username": "nt@example.com", "password": "secret", "name": "NextTodo" });
    for (method, path) in
        [("GET", "/settings/mail"), ("PUT", "/settings/mail"), ("POST", "/settings/mail/test"), ("DELETE", "/settings/mail")]
    {
        let r = t.call(method, path, Some(&bob), Some(mailbox.clone())).await;
        assert_eq!(r.status, StatusCode::FORBIDDEN, "{method} {path}");
    }

    for host in ["", ".", "smtp..example.com", "smtp://smtp.example.com", "not a host"] {
        let mut wrong = mailbox.clone();
        wrong["host"] = json!(host);
        let r = t.call("PUT", "/settings/mail", Some(&alice), Some(wrong)).await;
        assert_eq!((r.status, &r.body["details"]["field"]), (StatusCode::BAD_REQUEST, &json!("host")), "{host}");
    }
    let r = t.call("PUT", "/settings/mail", Some(&alice), Some(mailbox.clone())).await;
    assert_eq!((r.status, &r.body["host"], &r.body["password"]), (StatusCode::OK, &json!("smtp.example.com."), &json!("")), "{}", r.body);
    assert_eq!(t.call("GET", "/settings/mail", Some(&alice), None).await.body["password"], "");
    // Saved again without the password: the one kept, for the same account only.
    let mut unchanged = mailbox.clone();
    unchanged["password"] = json!("");
    assert_eq!(t.call("PUT", "/settings/mail", Some(&alice), Some(unchanged.clone())).await.status, StatusCode::OK);
    let mut other = unchanged.clone();
    other["username"] = json!("other@example.com");
    let r = t.call("POST", "/settings/mail/test", Some(&alice), Some(other)).await;
    assert_eq!((r.status, &r.body["details"]["field"]), (StatusCode::BAD_REQUEST, &json!("password")));

    // To the mailbox itself until the administrator has an address, then to that.
    let r = t.call("POST", "/settings/mail/test", Some(&alice), Some(unchanged.clone())).await;
    assert_eq!((r.status, &r.body["to"]), (StatusCode::OK, &json!("nt@example.com")), "{}", r.body);
    assert_eq!(
        take(&t).into_iter().map(|(to, subject, _)| (to, subject)).collect::<Vec<_>>(),
        [("nt@example.com".into(), "NextTodo 测试邮件".into())]
    );
    verify(&t, &alice, "alice@example.com").await;
    let r = t.call("POST", "/settings/mail/test", Some(&alice), Some(unchanged)).await;
    assert_eq!(r.body["to"], "alice@example.com");
    take(&t);

    let r = t.call("DELETE", "/settings/mail", Some(&alice), None).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT);
    assert_eq!(t.call("GET", "/settings", Some(&alice), None).await.body["mail"], false);
    let r = t.call("POST", "/me/email", Some(&bob), Some(json!({ "address": "bob@example.com" }))).await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);
    assert_eq!(t.call("GET", "/settings/mail", Some(&alice), None).await.body, Value::Null);
}

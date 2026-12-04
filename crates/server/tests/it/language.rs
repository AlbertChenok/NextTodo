//! The language the server writes in (docs/design/languages.md#用哪种).

use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use serde_json::{Value, json};

use crate::common::{TestApp, id};

/// The message of the error `body`, sent to `path` asking for `language`, gets.
async fn message(t: &TestApp, path: &str, secret: Option<&str>, language: Option<&str>, body: Value) -> String {
    let mut req = Request::builder().method("POST").uri(format!("/api/v1{path}")).header(header::CONTENT_TYPE, "application/json");
    if let Some(secret) = secret {
        req = req.header(header::AUTHORIZATION, format!("Bearer {secret}"));
    }
    if let Some(language) = language {
        req = req.header(header::ACCEPT_LANGUAGE, language);
    }
    let (status, _, bytes) = t.raw(req, Body::from(body.to_string())).await;
    assert!(status.is_client_error(), "{status}");
    serde_json::from_slice::<Value>(&bytes).unwrap()["message"].as_str().unwrap().to_owned()
}

#[tokio::test]
async fn the_accounts_language_comes_first_then_the_one_asked_for_then_the_last_devices() {
    let t = TestApp::new();
    let s = t.admin().await;
    let wrong = json!({ "username": "alice", "password": "wrong password", "device": "x" });
    assert_eq!(message(&t, "/auth/login", None, None, wrong.clone()).await, "用户名或密码错误");
    assert_eq!(message(&t, "/auth/login", None, Some("en-US,en;q=0.9"), wrong.clone()).await, "Wrong username or password");
    // One with no translation is English, as a system's is.
    assert_eq!(message(&t, "/auth/login", None, Some("fr"), wrong).await, "Wrong username or password");

    let blank = || json!({ "id": id(), "ops": [{ "op": "task.create", "id": id(), "title": " " }] });
    let set = |prefs: Value| {
        let mut op = json!({ "op": "prefs.set" });
        op.as_object_mut().unwrap().extend(prefs.as_object().unwrap().clone());
        t.mutate(&s, json!([op]))
    };
    assert_eq!(message(&t, "/mutations", Some(&s), Some("en"), blank()).await, "Title can't be empty");

    assert_eq!(set(json!({ "language": "zh", "system_language": "en" })).await.status, StatusCode::OK);
    assert_eq!(message(&t, "/mutations", Some(&s), Some("en"), blank()).await, "标题不能为空");

    assert_eq!(set(json!({ "language": null })).await.status, StatusCode::OK);
    assert_eq!(message(&t, "/mutations", Some(&s), None, blank()).await, "Title can't be empty");
    assert_eq!(message(&t, "/mutations", Some(&s), Some("zh-CN,zh;q=0.9"), blank()).await, "标题不能为空");

    // The texts of the tools' arguments too.
    let add = json!({ "title": "x", "due": "2026-12-20", "remind": "oops" });
    assert!(message(&t, "/tools/add", Some(&s), Some("en"), add).await.starts_with("Reminder “oops” is malformed"));
}

#[tokio::test]
async fn an_agent_is_answered_in_the_accounts_language() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.mutate(&s, json!([{ "op": "prefs.set", "language": "en" }])).await;
    let token = t.call("POST", "/tokens", Some(&s), Some(json!({ "name": "agent", "scope": "read" }))).await.body;
    let req = Request::builder()
        .method("POST")
        .uri("/mcp")
        .header(header::HOST, "localhost")
        .header(header::AUTHORIZATION, format!("Bearer {}", token["secret"].as_str().unwrap()))
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::ACCEPT, "application/json, text/event-stream");
    let call = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "show", "arguments": { "task": 99 } } });
    let (status, _, bytes) = t.raw(req, Body::from(call.to_string())).await;
    assert_eq!(status, StatusCode::OK, "{}", String::from_utf8_lossy(&bytes));
    let reply: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(reply["result"]["content"][0]["text"], "There is no task #99", "{reply}");
}

/// Whether `text` has Chinese in it, its characters or its punctuation.
fn chinese(text: &str) -> bool {
    text.chars().any(|c| matches!(c, '\u{4e00}'..='\u{9fff}' | '\u{3000}'..='\u{303f}' | '\u{ff00}'..='\u{ffef}'))
}

#[tokio::test]
async fn an_english_accounts_tools_write_no_chinese() {
    let t = TestApp::new();
    t.admin().await;
    // Signed in on a device named in English: its name is the user's.
    let login = json!({ "username": "alice", "password": "correct horse", "device": "Phone" });
    let s = t.call("POST", "/auth/login", None, Some(login)).await.body["secret"].as_str().unwrap().to_owned();
    t.mutate(&s, json!([{ "op": "prefs.set", "language": "en", "time_zone": "Asia/Shanghai" }])).await;
    let today = json!("2025-11-01");
    let mut said = Vec::new();
    for (name, args) in [
        (
            "add",
            json!({ "title": "Draft", "folder": "/Work", "start": "2025-11-01", "due": "2025-11-03 18:00", "remind": ["30m", "1d"], "tags": ["call"] }),
        ),
        ("add", json!({ "title": "Review", "folder": "/Work", "due": "2025-11-10", "repeat": "1w", "repeat_until": "2026-03-01" })),
        ("dep_add", json!({ "before": 1, "after": 2 })),
        ("tag", json!({ "name": "call", "color": "blue", "mark": true })),
        ("done", json!({ "tasks": [1], "today": today })),
        ("copy", json!({ "folder": "/Work" })),
        ("undo", json!({ "batch": 6 })),
        ("tree", json!({})),
        ("list", json!({ "folder": "/Work", "all": true })),
        ("next", json!({ "today": today })),
        ("agenda", json!({ "days": 140, "done": true, "today": today })),
        ("show", json!({ "task": 1 })),
        ("show", json!({ "task": 2 })),
        ("search", json!({ "query": "r" })),
        ("graph", json!({ "folder": "/Work" })),
        ("log", json!({})),
        ("log", json!({ "batch": 5 })),
        ("tags", json!({})),
        ("prefs", json!({})),
        ("jobs", json!({})),
        ("ai_usage", json!({})),
    ] {
        said.push((name, t.ok(&s, name, args).await["text"].as_str().unwrap().to_owned()));
    }
    for (name, text) in said {
        assert!(!chinese(&text), "{name}:\n{text}");
    }
}

#[tokio::test]
async fn a_name_the_user_gave_is_not_translated() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.mutate(&s, json!([{ "op": "prefs.set", "language": "en" }])).await;
    // 主机 is what the app calls its own session in local mode only.
    t.call("POST", "/tokens", Some(&s), Some(json!({ "name": "主机", "scope": "read" }))).await;
    let tokens = t.call("GET", "/tokens", Some(&s), None).await.body;
    assert!(tokens.as_array().unwrap().iter().any(|t| t["name"] == "主机"), "{tokens}");
}

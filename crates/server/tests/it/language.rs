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

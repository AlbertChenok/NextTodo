//! Locking and unlocking the user's devices from elsewhere (docs/design.md#远程锁定和解锁).

use axum::http::StatusCode;
use nexttodo_core::model::UNLOCK_WITHIN_MS;
use serde_json::json;

use super::text;
use crate::common::{TestApp, id};

#[tokio::test]
async fn an_agent_locks_and_unlocks_the_users_devices_which_no_one_else_sees() {
    let t = TestApp::new();
    let alice = t.admin().await;
    let bob = t.user(&alice, "bob").await;
    let device = id();
    let set = |locked: bool, answered: Option<i64>| json!([{ "op": "device.set", "id": device, "name": "Chrome · macOS", "desktop": false, "locked": locked, "answered": answered }]);
    assert_eq!(t.mutate(&alice, set(false, None)).await.status, StatusCode::OK);
    assert_eq!(t.mutate(&bob, set(false, None)).await.status, StatusCode::CONFLICT, "another's id");
    assert_eq!(t.snapshot(&bob).await["devices"], json!([]));
    assert_eq!(t.tool(&bob, "lock", json!({ "device": "Chrome · macOS" })).await.status, StatusCode::NOT_FOUND);

    let token = t.call("POST", "/tokens", Some(&alice), Some(json!({ "name": "Claude", "scope": "write" }))).await.body["secret"].clone();
    let token = token.as_str().unwrap();
    let locked = t.ok(token, "lock", json!({ "device": "Chrome · macOS" })).await;
    assert_eq!(text(&locked), "已请求锁定 Chrome · macOS，它联网时锁上");
    let request = t.snapshot(&alice).await["devices"][0]["request"].clone();
    assert_eq!((&request["lock"], &request["by"]), (&json!(true), &json!("Claude")));
    let listed = || async { text(&t.ok(&alice, "devices", json!({})).await).to_owned() };
    assert_eq!(listed().await, format!("Chrome · macOS · 正在锁定，等它联网 · {device}"));

    // The device locks as asked, and says so.
    t.mutate(&alice, set(true, request["at"].as_i64())).await;
    assert_eq!(listed().await, format!("Chrome · macOS · 已锁定 · {device}"));
    t.ok(token, "lock", json!({ "device": device, "unlock": true })).await;
    assert_eq!(listed().await, format!("Chrome · macOS · 正在解锁 · {device}"));
    // Not there in time, the unlock is no more.
    t.advance(UNLOCK_WITHIN_MS);
    assert_eq!(listed().await, format!("Chrome · macOS · 已锁定 · {device}"));

    assert_eq!(t.ok(&alice, "log", json!({})).await["data"], json!([]), "devices are not changes to undo");
    t.mutate(&alice, json!([{ "op": "device.remove", "id": device }])).await;
    assert_eq!(text(&t.ok(&alice, "devices", json!({})).await), "没有开了隐私锁的设备。");
}

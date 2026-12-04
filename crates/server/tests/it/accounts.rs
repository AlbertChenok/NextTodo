//! The administrator's accounts (docs/design.md#账号).

use axum::http::StatusCode;
use nexttodo_server::{accounts, auth};
use serde_json::{Value, json};

use crate::common::{TestApp, id};

fn names(snap: &Value, of: &str) -> Vec<String> {
    snap[of].as_array().unwrap().iter().map(|x| x[if of == "tasks" { "title" } else { "name" }].as_str().unwrap().to_owned()).collect()
}

async fn set_password(t: &TestApp, admin: &str, user: &str, password: &str) -> StatusCode {
    t.call("POST", &format!("/admin/users/{user}/password"), Some(admin), Some(json!({ "password": password }))).await.status
}

#[tokio::test]
async fn the_administrator_sees_every_account_and_sets_someone_elses_password() {
    let t = TestApp::new();
    let alice = t.admin().await;
    let bob = t.user(&alice, "bob").await;
    let bob_id = t.me(&bob).await;

    let list = t.call("GET", "/admin/users", Some(&alice), None).await;
    assert_eq!(list.status, StatusCode::OK, "{}", list.body);
    let accounts: Vec<(&str, bool, bool)> = list
        .body
        .as_array()
        .unwrap()
        .iter()
        .map(|a| (a["username"].as_str().unwrap(), a["is_admin"].as_bool().unwrap(), a["last_used_at"].is_i64()))
        .collect();
    assert_eq!(accounts, [("alice", true, true), ("bob", false, true)]);
    assert_eq!(t.call("GET", "/admin/users", Some(&bob), None).await.status, StatusCode::FORBIDDEN);
    let token = t.call("POST", "/tokens", Some(&alice), Some(json!({ "name": "agent", "scope": "write" }))).await.body["secret"].clone();
    assert_eq!(t.call("GET", "/admin/users", Some(token.as_str().unwrap()), None).await.status, StatusCode::FORBIDDEN);

    assert_eq!(set_password(&t, &alice, &bob_id, "short").await, StatusCode::BAD_REQUEST);
    assert_eq!(set_password(&t, &alice, &id(), "new password").await, StatusCode::NOT_FOUND);
    assert_eq!(
        set_password(&t, &alice, &t.me(&alice).await, "new password").await,
        StatusCode::BAD_REQUEST,
        "one's own is changed under 账号"
    );
    assert_eq!(set_password(&t, &alice, &bob_id, "new password").await, StatusCode::NO_CONTENT);
    assert_eq!(t.call("GET", "/me", Some(&bob), None).await.status, StatusCode::UNAUTHORIZED, "signed out");
    assert_eq!(t.login("bob", "password123").await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(t.login("bob", "new password").await.status, StatusCode::OK);
}

#[tokio::test]
async fn an_account_deleted_takes_all_that_is_theirs_and_those_sharing_with_them_download_theirs_again() {
    let t = TestApp::new();
    let alice = t.admin().await;
    let bob = t.user(&alice, "bob").await;
    let carol = t.user(&alice, "carol").await;
    let (alice_id, bob_id) = (t.me(&alice).await, t.me(&bob).await);
    // Bob shares a folder of his with Carol, and adds to one Alice shares with him.
    let (trip, house, tiles) = (id(), id(), id());
    let ops = json!([{ "op": "folder.create", "id": trip, "name": "旅行" }, { "op": "task.create", "id": id(), "title": "订机票", "folder_id": trip }]);
    assert_eq!(t.mutate(&bob, ops).await.status, StatusCode::OK);
    assert_eq!(t.mutate(&bob, json!([{ "op": "share.add", "folder_id": trip, "username": "carol" }])).await.status, StatusCode::OK);
    assert_eq!(t.mutate(&alice, json!([{ "op": "folder.create", "id": house, "name": "装修" }])).await.status, StatusCode::OK);
    assert_eq!(t.mutate(&alice, json!([{ "op": "share.add", "folder_id": house, "username": "bob" }])).await.status, StatusCode::OK);
    assert_eq!(
        t.mutate(&bob, json!([{ "op": "task.create", "id": tiles, "title": "买瓷砖", "folder_id": house }])).await.status,
        StatusCode::OK
    );
    let photo = t.attach(&bob, &tiles, "样品.txt", b"tiles").await;
    let seen = t.snapshot(&carol).await["seq"].as_i64().unwrap();
    assert!(names(&t.snapshot(&carol).await, "tasks").contains(&"订机票".to_owned()));

    assert_eq!(t.call("DELETE", &format!("/admin/users/{bob_id}"), Some(&carol), None).await.status, StatusCode::FORBIDDEN);
    assert_eq!(t.call("DELETE", &format!("/admin/users/{alice_id}"), Some(&alice), None).await.status, StatusCode::BAD_REQUEST);
    assert_eq!(t.call("DELETE", &format!("/admin/users/{}", id()), Some(&alice), None).await.status, StatusCode::NOT_FOUND);
    assert_eq!(t.call("DELETE", &format!("/admin/users/{bob_id}"), Some(&alice), None).await.status, StatusCode::NO_CONTENT);

    assert_eq!(t.call("GET", "/me", Some(&bob), None).await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(t.login("bob", "password123").await.status, StatusCode::UNAUTHORIZED);
    let users: Vec<Value> =
        t.call("GET", "/admin/users", Some(&alice), None).await.body.as_array().unwrap().iter().map(|a| a["username"].clone()).collect();
    assert_eq!(users, [json!("alice"), json!("carol")]);
    // The invite he came with is not to be used again.
    let invites = t.call("GET", "/invites", Some(&alice), None).await.body;
    assert_eq!(invites.as_array().unwrap().iter().map(|i| i["used_by"].clone()).collect::<Vec<_>>(), [json!("carol")]);

    // Carol's copy has his folder, which no change takes away: she downloads hers again, and has the
    // changes after.
    let r = t.call("GET", &format!("/changes?since={seen}"), Some(&carol), None).await;
    assert_eq!((r.status, &r.body["code"]), (StatusCode::GONE, &json!("resync")));
    let snap = t.snapshot(&carol).await;
    assert!(!names(&snap, "folders").contains(&"旅行".to_owned()) && !names(&snap, "tasks").contains(&"订机票".to_owned()), "{snap}");
    let now = snap["seq"].as_i64().unwrap();
    assert!(now > seen);
    assert_eq!(t.mutate(&carol, json!([{ "op": "task.create", "id": id(), "title": "之后" }])).await.status, StatusCode::OK);
    let after = t.call("GET", &format!("/changes?since={now}"), Some(&carol), None).await;
    assert_eq!((after.status, after.body["changes"].as_array().unwrap().len()), (StatusCode::OK, 1), "{}", after.body);

    // What he added to Alice's folder stays hers, the attachment too; the folder no longer shared.
    let snap = t.snapshot(&alice).await;
    let task = snap["tasks"].as_array().unwrap().iter().find(|t| t["title"] == "买瓷砖").unwrap();
    assert_eq!(task["created_by"], json!(bob_id));
    assert_eq!(snap["shares"], json!([]));
    assert_eq!(t.download(&alice, &photo).await.2, b"tiles");
    let shown = t.ok(&alice, "show", json!({ "task": task["number"] })).await;
    assert!(shown["text"].as_str().unwrap().contains("创建：刚刚，已离开的成员"), "{}", shown["text"]);
    let log = t.ok(&alice, "log", json!({})).await;
    assert!(log["text"].as_str().unwrap().contains("已离开的成员"), "{}", log["text"]);
    // His task moved where someone else sees it.
    let kitchen = id();
    assert_eq!(t.mutate(&alice, json!([{ "op": "folder.create", "id": kitchen, "name": "厨房" }])).await.status, StatusCode::OK);
    t.ok(&alice, "share", json!({ "folder": "/厨房", "users": ["carol"] })).await;
    let r = t.mutate(&alice, json!([{ "op": "task.update", "id": tiles, "folder_id": kitchen }])).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert!(names(&t.snapshot(&carol).await, "tasks").contains(&"买瓷砖".to_owned()));
}

#[tokio::test]
async fn what_someone_deleted_had_attached_comes_back_with_an_undo_after_they_leave() {
    let t = TestApp::new();
    let alice = t.admin().await;
    let bob = t.user(&alice, "bob").await;
    let bob_id = t.me(&bob).await;
    let (house, tiles, paint) = (id(), id(), id());
    let ops = json!([
        { "op": "folder.create", "id": house, "name": "装修" },
        { "op": "task.create", "id": tiles, "title": "买瓷砖", "folder_id": house },
        { "op": "task.create", "id": paint, "title": "买涂料", "folder_id": house },
    ]);
    assert_eq!(t.mutate(&alice, ops).await.status, StatusCode::OK);
    assert_eq!(t.mutate(&alice, json!([{ "op": "share.add", "folder_id": house, "username": "bob" }])).await.status, StatusCode::OK);
    let sample = t.attach(&bob, &tiles, "样品.txt", b"tiles").await;
    let card = t.attach(&bob, &paint, "色卡.txt", b"paint").await;
    // Alice takes one of Bob's attachments off, and deletes the other task with its attachment.
    let (detached, deleted) = (id(), id());
    let r = t
        .call("POST", "/mutations", Some(&alice), Some(json!({ "id": detached, "ops": [{ "op": "attachment.delete", "id": sample }] })))
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let r = t.call("POST", "/mutations", Some(&alice), Some(json!({ "id": deleted, "ops": [{ "op": "task.delete", "id": paint }] }))).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);

    assert_eq!(t.call("DELETE", &format!("/admin/users/{bob_id}"), Some(&alice), None).await.status, StatusCode::NO_CONTENT);

    // Alice's changes undo as they would have: Bob's files stayed, now Alice's.
    for m in [detached, deleted] {
        let r = t.mutate(&alice, json!([{ "op": "undo", "mutation": m }])).await;
        assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    }
    assert_eq!(t.download(&alice, &sample).await.2, b"tiles");
    assert_eq!(t.download(&alice, &card).await.2, b"paint");
}

#[tokio::test]
async fn taking_back_his_removal_from_a_folder_leaves_someone_deleted_out() {
    let t = TestApp::new();
    let alice = t.admin().await;
    let bob = t.user(&alice, "bob").await;
    let bob_id = t.me(&bob).await;
    assert_eq!(t.mutate(&alice, json!([{ "op": "folder.create", "id": id(), "name": "装修" }])).await.status, StatusCode::OK);
    t.ok(&alice, "share", json!({ "folder": "/装修", "users": ["bob"] })).await;
    let removed = t.ok(&alice, "unshare", json!({ "folder": "/装修", "users": ["bob"] })).await;
    assert_eq!(t.call("DELETE", &format!("/admin/users/{bob_id}"), Some(&alice), None).await.status, StatusCode::NO_CONTENT);
    t.ok(&alice, "undo", json!({ "batch": removed["data"]["batch"] })).await;
    assert_eq!(t.snapshot(&alice).await["shares"], json!([]));
}

#[tokio::test]
async fn the_only_administrator_is_not_deleted() {
    let t = TestApp::new();
    let alice = t.admin().await;
    let alice_id = t.me(&alice).await;
    auth::create_admin(&t.state, "dave".into(), "Dave".into(), "correct horse".into()).await.unwrap();
    let dave = t.login("dave", "correct horse").await.body["secret"].as_str().unwrap().to_owned();
    assert_eq!(t.call("DELETE", &format!("/admin/users/{alice_id}"), Some(&dave), None).await.status, StatusCode::NO_CONTENT);
    let dave_id = t.me(&dave).await;
    let r = t.state.db.call(move |c| accounts::delete(c, &dave_id, 0).map(drop)).await.unwrap_err();
    assert_eq!(r.body().message, "不能删除唯一的管理员");
}

#[tokio::test]
async fn a_device_behind_downloads_again_what_someone_deleted_added_before_they_left() {
    let t = TestApp::new();
    let alice = t.admin().await;
    let bob = t.user(&alice, "bob").await;
    let bob_id = t.me(&bob).await;
    let house = id();
    assert_eq!(t.mutate(&alice, json!([{ "op": "folder.create", "id": house, "name": "装修" }])).await.status, StatusCode::OK);
    t.ok(&alice, "share", json!({ "folder": "/装修", "users": ["bob"] })).await;
    // Alice's other device, off from here.
    let behind = t.snapshot(&alice).await["seq"].as_i64().unwrap();
    assert_eq!(
        t.mutate(&bob, json!([{ "op": "task.create", "id": id(), "title": "买瓷砖", "folder_id": house }])).await.status,
        StatusCode::OK
    );
    t.ok(&alice, "unshare", json!({ "folder": "/装修", "users": ["bob"] })).await;
    assert_eq!(t.call("DELETE", &format!("/admin/users/{bob_id}"), Some(&alice), None).await.status, StatusCode::NO_CONTENT);
    let r = t.call("GET", &format!("/changes?since={behind}"), Some(&alice), None).await;
    assert_eq!((r.status, &r.body["code"]), (StatusCode::GONE, &json!("resync")), "the change adding it went with him");
    assert!(names(&t.snapshot(&alice).await, "tasks").contains(&"买瓷砖".to_owned()));
}

#[tokio::test]
async fn a_folder_its_last_member_deleted_is_no_longer_shared_nor_its_tasks_assigned() {
    let t = TestApp::new();
    let alice = t.admin().await;
    let bob = t.user(&alice, "bob").await;
    let (alice_id, bob_id) = (t.me(&alice).await, t.me(&bob).await);
    let (house, tiles) = (id(), id());
    assert_eq!(t.mutate(&alice, json!([{ "op": "folder.create", "id": house, "name": "装修" }])).await.status, StatusCode::OK);
    t.ok(&alice, "share", json!({ "folder": "/装修", "users": ["bob"] })).await;
    let ops = json!([{ "op": "task.create", "id": tiles, "title": "买瓷砖", "folder_id": house, "assignees": [alice_id] }]);
    assert_eq!(t.mutate(&alice, ops).await.status, StatusCode::OK);
    assert_eq!(t.call("DELETE", &format!("/admin/users/{bob_id}"), Some(&alice), None).await.status, StatusCode::NO_CONTENT);
    let snap = t.snapshot(&alice).await;
    assert_eq!(snap["shares"], json!([]));
    let task = snap["tasks"].as_array().unwrap().iter().find(|t| t["title"] == "买瓷砖").unwrap();
    assert_eq!(task["assignees"], json!([]));
}

#[tokio::test]
async fn an_account_with_folders_nested_deeper_than_sqlite_cascades_is_deleted() {
    let t = TestApp::new();
    let alice = t.admin().await;
    let bob = t.user(&alice, "bob").await;
    let bob_id = t.me(&bob).await;
    let ids: Vec<String> = (0..1001).map(|_| id()).collect();
    for (n, part) in ids.chunks(500).enumerate() {
        let ops: Vec<Value> = part
            .iter()
            .enumerate()
            .map(|(i, f)| json!({ "op": "folder.create", "id": f, "name": "层", "parent_id": (n * 500 + i).checked_sub(1).map(|p| &ids[p]) }))
            .collect();
        let r = t.mutate(&bob, json!(ops)).await;
        assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    }
    assert_eq!(t.call("DELETE", &format!("/admin/users/{bob_id}"), Some(&alice), None).await.status, StatusCode::NO_CONTENT);
    assert_eq!(t.login("bob", "password123").await.status, StatusCode::UNAUTHORIZED);
}

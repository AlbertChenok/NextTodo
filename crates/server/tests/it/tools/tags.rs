//! Tags on tasks (docs/design/tags.md): added and taken off, filtered and searched by, renamed and
//! deleted with the user's settings for them, and undone.

use axum::http::StatusCode;
use serde_json::{Value, json};

use super::{numbers, text};
use crate::common::TestApp;

#[tokio::test]
async fn tags_go_on_in_order_and_come_off_and_tasks_are_found_by_them() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "买牛奶", "tags": ["#早上", "出门"] })).await;
    t.ok(&s, "add", json!({ "title": "打电话给妈妈" })).await;
    let tags = async |n: i64| t.ok(&s, "show", json!({ "task": n })).await["data"]["tags"].clone();
    assert_eq!(tags(1).await, json!(["早上", "出门"]));
    // One there stays where it is; new ones go after.
    t.ok(&s, "edit", json!({ "task": 1, "tag": ["电话", "早上"], "untag": ["出门"] })).await;
    assert_eq!(tags(1).await, json!(["早上", "电话"]));
    let many: Vec<String> = (1..=9).map(|i| format!("标签{i}")).collect();
    let r = t.tool(&s, "edit", json!({ "task": 1, "tag": many })).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    assert!(r.body["message"].as_str().unwrap().contains("标签最多 10 个"), "{}", r.body);
    assert_eq!(tags(1).await, json!(["早上", "电话"]), "none of it went on");
    assert_eq!(t.tool(&s, "edit", json!({ "task": 1, "tag": ["早 上"] })).await.status, StatusCode::BAD_REQUEST);

    let next = async |tags: Value| numbers(&t.ok(&s, "next", json!({ "tags": tags })).await["data"]["tasks"]);
    assert_eq!(next(json!(["电话", "别的"])).await, [1], "any of them");
    assert_eq!(next(json!([])).await.len(), 2);
    assert_eq!(text(&t.ok(&s, "next", json!({ "tags": ["别的"] })).await), "暂无带这些标签的可做事项。");
    let found = async |q: &str| numbers(&t.ok(&s, "search", json!({ "query": q })).await["data"]["tasks"]);
    assert_eq!(found("#早上").await, [1]);
    assert_eq!(found("#早上 #电话 牛奶").await, [1], "each tag, and the rest in the title");
    assert_eq!(found("#早上 妈妈").await, Vec::<i64>::new());
    assert_eq!(found("电话").await, [2], "a word without # is looked for in the text, not the tags");

    // Undone, only what it put on comes off: one put on since stays.
    let added = t.ok(&s, "edit", json!({ "task": 2, "tag": ["家里"] })).await;
    t.ok(&s, "edit", json!({ "task": 2, "tag": ["周末"] })).await;
    t.ok(&s, "undo", json!({ "batch": added["data"]["batch"] })).await;
    assert_eq!(tags(2).await, json!(["周末"]));
    t.ok(&s, "edit", json!({ "task": 2, "untag": ["周末"] })).await;

    let listed = t.ok(&s, "tags", json!({})).await;
    assert_eq!(text(&listed), "早上 · 1 项待办，共 1 项\n电话 · 1 项待办，共 1 项");
}

#[tokio::test]
async fn renaming_or_deleting_a_tag_changes_what_the_user_may_and_their_settings_and_undoing_puts_them_back() {
    let t = TestApp::new();
    let alice = t.admin().await;
    let bob = t.user(&alice, "bob").await;
    t.ok(&alice, "add", json!({ "title": "买瓷砖", "folder": "/装修", "tags": ["早上"] })).await;
    t.ok(&alice, "share", json!({ "folder": "/装修", "users": ["bob"], "view": true })).await;
    t.ok(&bob, "add", json!({ "title": "跑步", "tags": ["早上", "运动"] })).await;
    // With the root among them, every folder.
    t.ok(&bob, "set_prefs", json!({ "filters": [{ "name": "早晨", "folders": ["/", "@alice/装修"], "tags": ["早上"] }] })).await;
    let styled = t.ok(&bob, "tag", json!({ "name": "早上", "color": "red", "mark": true, "countdown": true })).await;
    assert!(text(&styled).contains("标签的颜色和标记：#早上（red，在月历上标出，倒数日）"), "{}", text(&styled));
    let tags = async |who: &str, task: Value| t.ok(who, "show", json!({ "task": task })).await["data"]["tags"].clone();
    let settings = async || {
        let prefs = t.ok(&bob, "prefs", json!({})).await;
        let styles = t.ok(&bob, "tags", json!({})).await["data"]["tags"].clone();
        (prefs["data"]["filters"].clone(), styles)
    };

    let renamed = t.ok(&bob, "tag", json!({ "name": "早上", "rename": "晨间" })).await;
    assert_eq!(tags(&bob, json!(1)).await, json!(["晨间", "运动"]), "in its place");
    assert_eq!(tags(&alice, json!(1)).await, json!(["早上"]), "where bob can only view it, it stays");
    let log = t.ok(&bob, "log", json!({ "batch": renamed["data"]["batch"] })).await;
    assert!(text(&log).ends_with("\n  修改 #1 跑步\n    标签：早上、运动 → 晨间、运动"), "{}", text(&log));
    let (filters, styles) = settings().await;
    assert_eq!(filters, json!([{ "name": "早晨", "folders": [], "tags": ["晨间"] }]));
    assert_eq!(
        styles,
        json!([
            { "name": "早上", "open": 1, "all": 1 },
            { "name": "晨间", "open": 1, "all": 1, "color": "red", "mark": true, "countdown": true },
            { "name": "运动", "open": 1, "all": 1 },
        ])
    );
    t.ok(&bob, "undo", json!({ "batch": renamed["data"]["batch"] })).await;
    assert_eq!(tags(&bob, json!(1)).await, json!(["早上", "运动"]));
    let (filters, styles) = settings().await;
    assert_eq!(filters[0]["tags"], json!(["早上"]), "the filter comes back with it");
    assert_eq!(styles[0], json!({ "name": "早上", "open": 2, "all": 2, "color": "red", "mark": true, "countdown": true }));

    // Deleted, a filter keeps it rather than show more than it did; its style goes, and comes back.
    let deleted = t.ok(&bob, "tag", json!({ "name": "早上", "delete": true })).await;
    assert_eq!(tags(&bob, json!(1)).await, json!(["运动"]));
    let (filters, styles) = settings().await;
    assert_eq!(filters[0]["tags"], json!(["早上"]));
    assert_eq!(styles[0], json!({ "name": "早上", "open": 1, "all": 1 }), "on alice's task still, without its style");
    let back = t.ok(&bob, "undo", json!({ "batch": deleted["data"]["batch"] })).await;
    assert_eq!(tags(&bob, json!(1)).await, json!(["早上", "运动"]), "as they were, nothing changed since");
    assert_eq!(settings().await.1[0]["color"], "red");
    t.ok(&bob, "undo", json!({ "batch": back["data"]["batch"] })).await;
    assert_eq!(settings().await.1[0], json!({ "name": "早上", "open": 1, "all": 1 }), "undoing that deletes it again");

    // Settings changed as such are not undone.
    let set = t.ok(&bob, "set_prefs", json!({ "filters": [] })).await;
    t.ok(&bob, "undo", json!({ "batch": set["data"]["batch"] })).await;
    assert_eq!(settings().await.0, json!([]));
}

#[tokio::test]
async fn a_tag_made_before_any_task_has_it_stays_until_deleted() {
    let t = TestApp::new();
    let alice = t.admin().await;
    let listed = async || t.ok(&alice, "tags", json!({})).await["data"]["tags"].clone();
    t.ok(&alice, "tag", json!({ "name": "纪念日" })).await;
    assert_eq!(listed().await, json!([{ "name": "纪念日", "open": 0, "all": 0 }]));
    assert_eq!(t.tool(&alice, "tag", json!({ "name": "纪念日" })).await.status, StatusCode::CONFLICT);
    t.ok(&alice, "tag", json!({ "name": "纪念日", "color": "red" })).await;
    t.ok(&alice, "tag", json!({ "name": "纪念日", "color": null })).await;
    assert_eq!(listed().await, json!([{ "name": "纪念日", "open": 0, "all": 0 }]), "without its colour it stays");
    t.ok(&alice, "tag", json!({ "name": "纪念日", "delete": true })).await;
    assert_eq!(listed().await, json!([]));
    t.ok(&alice, "add", json!({ "title": "跑步", "tags": ["早上"] })).await;
    assert_eq!(t.tool(&alice, "tag", json!({ "name": "早上" })).await.status, StatusCode::CONFLICT, "one a task has is there too");
}

#[tokio::test]
async fn tags_go_into_groups_and_in_order_and_keep_their_place_as_they_change() {
    let t = TestApp::new();
    let alice = t.admin().await;
    t.ok(&alice, "add", json!({ "title": "跑步", "tags": ["早上", "出门", "生日"] })).await;
    let order = async || {
        let prefs = t.ok(&alice, "prefs", json!({})).await;
        let styles = prefs["data"]["tag_styles"].as_array().cloned().unwrap_or_default();
        styles
            .iter()
            .map(|s| format!("{}{}", s["name"].as_str().unwrap(), s["group"].as_str().map(|g| format!("@{g}")).unwrap_or_default()))
            .collect::<Vec<_>>()
    };
    t.ok(&alice, "tag", json!({ "name": "早上", "group": "场景" })).await;
    t.ok(&alice, "tag", json!({ "name": "生日", "group": "日子" })).await;
    t.ok(&alice, "tag", json!({ "name": "出门", "group": "场景" })).await;
    assert_eq!(order().await, ["早上@场景", "出门@场景", "生日@日子"], "last in its group");
    t.ok(&alice, "tag", json!({ "name": "生日", "before": "早上" })).await;
    assert_eq!(order().await, ["生日@场景", "早上@场景", "出门@场景"], "before it, in its group");
    t.ok(&alice, "tag", json!({ "name": "早上", "color": "red" })).await;
    t.ok(&alice, "tag", json!({ "name": "早上", "rename": "晨间" })).await;
    assert_eq!(order().await, ["生日@场景", "晨间@场景", "出门@场景"], "restyled and renamed where it was");
    t.ok(&alice, "tag", json!({ "name": "生日", "group": null })).await;
    assert_eq!(order().await, ["晨间@场景", "出门@场景", "生日"]);
    let listed = t.ok(&alice, "tags", json!({})).await;
    assert!(listed["data"]["tags"].as_array().unwrap().iter().any(|v| v["name"] == "出门" && v["group"] == "场景"));
    assert!(listed["text"].as_str().unwrap_or_default().contains("出门 · 1 项待办，共 1 项 · 分组 场景"), "{listed}");
    for bad in [
        json!({ "name": "出门", "before": "出门" }),
        json!({ "name": "出门", "group": "场景", "before": "晨间" }),
        json!({ "name": "出门", "before": "没有" }),
    ] {
        assert_ne!(t.tool(&alice, "tag", bad.clone()).await.status, StatusCode::OK, "{bad}");
    }
}

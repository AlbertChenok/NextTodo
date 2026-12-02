//! The calendar to subscribe to (docs/design/ical.md).

use axum::body::Body;
use axum::http::{Request, StatusCode};
use serde_json::json;

use crate::common::TestApp;

/// The UID of the event with `summary` starting with `start`, as in `DTSTART;VALUE=DATE:20251105`.
fn uid<'a>(ics: &'a str, summary: &str, start: &str) -> &'a str {
    let event = ics.split("BEGIN:VEVENT").find(|e| e.contains(&format!("\r\nSUMMARY:{summary}\r\n")) && e.contains(start)).unwrap();
    event.lines().find_map(|l| l.strip_prefix("UID:")).unwrap()
}

/// The calendar a link reads: its status, and the body unfolded.
async fn read(t: &TestApp, secret: &str) -> (StatusCode, String) {
    let (status, _, body) = t.raw(Request::builder().uri(format!("/api/v1/calendar/{secret}.ics")), Body::empty()).await;
    (status, String::from_utf8(body).unwrap().replace("\r\n ", ""))
}

#[tokio::test]
async fn a_link_reads_what_is_due_and_done_and_others_in_shared_folders_and_nothing_else() {
    let t = TestApp::new();
    let alice = t.admin().await;
    let bob = t.user(&alice, "bob").await;
    // The clock is at 2025-11-01 12:26 UTC.
    t.ok(&alice, "add", json!({ "title": "交房租", "due": "2025-11-05", "repeat": "1m" })).await;
    t.ok(&alice, "add", json!({ "title": "组会; 带电脑", "due": "2025-11-03 09:30" })).await;
    t.ok(&alice, "add", json!({ "title": "体检", "due": "2025-10-20" })).await;
    t.ok(&alice, "done", json!({ "tasks": [3], "today": "2025-10-20" })).await;
    t.ok(&alice, "add", json!({ "title": "不去了", "due": "2025-11-04" })).await;
    t.ok(&alice, "drop", json!({ "tasks": [4] })).await;
    t.ok(&alice, "add", json!({ "title": "太早了", "due": "2025-07-01" })).await;
    t.ok(&alice, "mkdir", json!({ "path": "/装修" })).await;
    t.ok(&alice, "share", json!({ "folder": "/装修", "users": ["bob"] })).await;
    t.ok(&alice, "add", json!({ "title": "买灯", "folder": "/装修", "due": "2025-11-10", "assign": ["bob"] })).await;

    let link = t.call("POST", "/tokens/calendar", Some(&alice), Some(json!({ "name": "iPhone" }))).await;
    assert_eq!(link.status, StatusCode::OK, "{}", link.body);
    let secret = link.body["secret"].as_str().unwrap();
    let (status, ics) = read(&t, secret).await;
    assert_eq!(status, StatusCode::OK);
    assert!(ics.starts_with("BEGIN:VCALENDAR\r\n") && ics.ends_with("END:VCALENDAR\r\n"), "{ics}");
    let summaries: Vec<&str> = ics.lines().filter_map(|l| l.strip_prefix("SUMMARY:")).collect();
    assert_eq!(summaries.iter().filter(|s| **s == "交房租").count(), 6, "every time till 2026-05-03: {summaries:?}");
    for want in ["组会\\; 带电脑", "✓ 体检", "买灯（bob）"] {
        assert!(summaries.contains(&want), "{want} in {summaries:?}");
    }
    assert!(!summaries.iter().any(|s| s.contains("不去了") || s.contains("太早了")), "{summaries:?}");
    assert!(ics.contains("DTSTART:20251103T093000\r\n"), "floating, at the time due: {ics}");
    assert!(ics.contains("DTSTART;VALUE=DATE:20251105\r\n"), "{ics}");
    assert!(ics.contains("DESCRIPTION:/装修\r\n"), "{ics}");
    assert!(
        ics.contains("DTSTART:20251103T093000\r\nDURATION:PT0S\r\n") && ics.contains("DTSTART;VALUE=DATE:20251105\r\nDURATION:P1D\r\n"),
        "{ics}"
    );

    // An event stays the same one, to be updated where it is: a time of a repeating task once done, a task
    // moved.
    let (rent, meeting) = (uid(&ics, "交房租", ":20251105"), uid(&ics, "组会\\; 带电脑", ":20251103"));
    t.ok(&alice, "done", json!({ "tasks": [1], "today": "2025-11-05" })).await;
    t.ok(&alice, "edit", json!({ "task": 2, "due": "2025-11-04 10:00" })).await;
    let (_, later) = read(&t, secret).await;
    assert_eq!(uid(&later, "✓ 交房租", ":20251105"), rent, "{later}");
    assert_eq!(uid(&later, "交房租", ":20251205"), uid(&ics, "交房租", ":20251205"));
    assert_eq!(uid(&later, "组会\\; 带电脑", ":20251104"), meeting);

    // Done the day before, a daily one from the day it was done is due on the same day again: two
    // events, each its own, the time still to do as it will be once done.
    let added = t.ok(&alice, "add", json!({ "title": "浇花", "due": "2025-11-02", "repeat": "1d", "repeat_from": "done" })).await;
    let water = added["data"]["changes"][0]["task"].clone();
    let (_, before) = read(&t, secret).await;
    t.ok(&alice, "done", json!({ "tasks": [water], "today": "2025-11-01" })).await;
    let (_, after) = read(&t, secret).await;
    let (open, done) = (uid(&after, "浇花", ":20251102"), uid(&after, "✓ 浇花", ":20251102"));
    assert_eq!(done, uid(&before, "浇花", ":20251102"));
    assert_ne!(open, done);
    t.ok(&alice, "done", json!({ "tasks": [water], "today": "2025-11-01" })).await;
    let (_, again) = read(&t, secret).await;
    // The second time done is the event that was to do; the one to do now is another.
    assert_eq!(again.matches(open).count(), 1, "{again}");
    assert_ne!(uid(&again, "浇花", ":20251102"), open, "{again}");

    // Bob's own calendar has the light as his, without his name.
    let bobs = t.call("POST", "/tokens/calendar", Some(&bob), Some(json!({ "name": "Mac" }))).await;
    let (_, ics) = read(&t, bobs.body["secret"].as_str().unwrap()).await;
    assert!(ics.contains("SUMMARY:买灯\r\n") && !ics.contains("交房租"), "{ics}");

    // A link reads the calendar, and nothing more; an API token doesn't read it.
    assert_eq!(t.call("GET", "/snapshot", Some(secret), None).await.status, StatusCode::UNAUTHORIZED);
    let api = t.call("POST", "/tokens", Some(&alice), Some(json!({ "name": "agent", "scope": "read" }))).await;
    assert_eq!(read(&t, api.body["secret"].as_str().unwrap()).await.0, StatusCode::UNAUTHORIZED);
    // Nor can a link make links, or anything else.
    assert_eq!(t.call("POST", "/tokens/calendar", Some(secret), Some(json!({ "name": "又一个" }))).await.status, StatusCode::UNAUTHORIZED);

    // Listed with when it was read; once revoked, it reads nothing.
    let tokens = t.call("GET", "/tokens", Some(&alice), None).await.body;
    let listed = tokens.as_array().unwrap().iter().find(|x| x["kind"] == "calendar").unwrap().clone();
    assert_eq!((listed["name"].as_str(), listed["scope"].as_str(), listed["last_used_at"].is_i64()), (Some("iPhone"), Some("read"), true));
    let id = listed["id"].as_str().unwrap();
    assert_eq!(t.call("DELETE", &format!("/tokens/{id}"), Some(&alice), None).await.status, StatusCode::NO_CONTENT);
    assert_eq!(read(&t, secret).await.0, StatusCode::UNAUTHORIZED);
}

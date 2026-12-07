//! AI organizing, with a stand-in for the model.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use crate::common::{TestApp, id};
use axum::http::StatusCode;
use nexttodo_core::model::{AiJobId, JobState};
use nexttodo_server::ai::llm::{Api, Calling, Config, Failure, Prompt, Reply, Spent, Usage};
use nexttodo_server::ai::organize::JUDGE_PICTURES;
use nexttodo_server::ai::secret::SecretKey;
use nexttodo_server::ai::{ACTOR, Ai, interrupted, run_queue};
use nexttodo_server::mutate::{Actor, set_job_state};
use serde_json::{Value, json};
use tokio::sync::oneshot;

const KEY: &str = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";
/// What each answer of the stand-in says it took.
const USAGE: Usage = Usage { input: 1200, output: 300, cached: Some(1000), reasoning: Some(100) };

/// Answers with what the test queued, in turn, and keeps what it was asked. The first chat waits
/// for the test when it holds one back.
#[derive(Default)]
struct Fake {
    answers: Mutex<VecDeque<Result<String, String>>>,
    asked: Mutex<Vec<(String, String)>>,
    /// The instructions of each chat.
    systems: Mutex<Vec<String>>,
    /// The pictures each chat came with, by caption and URL.
    pictures: Mutex<Vec<Vec<(String, String)>>>,
    held: Mutex<Option<oneshot::Receiver<()>>>,
}

impl Fake {
    fn answer(&self, a: Result<&str, &str>) {
        self.answers.lock().unwrap().push_back(a.map(str::to_owned).map_err(str::to_owned));
    }

    /// Holds the next chat back until the sender is used.
    fn hold(&self) -> oneshot::Sender<()> {
        let (tx, rx) = oneshot::channel();
        *self.held.lock().unwrap() = Some(rx);
        tx
    }

    /// The keys and prompts it was asked with.
    fn asked(&self) -> Vec<(String, String)> {
        self.asked.lock().unwrap().clone()
    }

    fn pictures(&self) -> Vec<Vec<(String, String)>> {
        self.pictures.lock().unwrap().clone()
    }

    fn systems(&self) -> Vec<String> {
        self.systems.lock().unwrap().clone()
    }
}

impl Api for Fake {
    fn chat(&self, c: Config, prompt: Prompt, json: bool, _: Duration) -> Calling<'_, Reply> {
        assert!(json);
        self.asked.lock().unwrap().push((c.api_key, prompt.user));
        self.systems.lock().unwrap().push(prompt.system);
        self.pictures.lock().unwrap().push(prompt.pictures.into_iter().map(|p| (p.caption, p.url)).collect());
        let held = self.held.lock().unwrap().take();
        Box::pin(async move {
            if let Some(rx) = held {
                rx.await.unwrap();
            }
            let answer = self.answers.lock().unwrap().pop_front().expect("an answer queued");
            answer.map(|text| Reply { text, spent: Spent { usage: Some(USAGE), first: None } }).map_err(|message| Failure {
                status: Some(401),
                message,
                spent: Spent::default(),
            })
        })
    }

    fn models(&self, _: String, _: String) -> Calling<'_, Vec<String>> {
        Box::pin(async { Ok(vec!["model-a".into(), "model-b".into()]) })
    }
}

fn config() -> Value {
    json!({ "provider": "deepseek", "base_url": "https://api.deepseek.com", "model": "model-a", "thinking": "off", "api_key": "sk-test-1234" })
}

/// The id `one` gives a config, and another.
const CONFIG: &str = "01900000-0000-7000-8000-000000000001";
const OTHER: &str = "01900000-0000-7000-8000-000000000002";

/// `c` as one of the user's configs, by `CONFIG`.
fn one(mut c: Value) -> Value {
    c["id"] = CONFIG.into();
    c
}

/// The user's configs: `c` alone, in use.
fn settings(c: Value) -> Value {
    json!({ "configs": [one(c)], "active": CONFIG })
}

/// A server keeping keys with its own, and organizing jobs.
fn server() -> (TestApp, Arc<Fake>) {
    let fake = Arc::new(Fake::default());
    let t = TestApp::with_ai(Ai::new(Some(SecretKey::from_base64(KEY).unwrap()), fake.clone()));
    nexttodo_server::spawn(run_queue(t.state.clone()));
    (t, fake)
}

fn create(job: &str, text: &str, folder: Option<&str>) -> Value {
    let mut op = json!({ "op": "ai_job.create", "id": job, "text": text, "local_time": "2026-11-04 16:30 星期三" });
    if let Some(f) = folder {
        op["folder_id"] = f.into();
    }
    op
}

/// The snapshot once `done` holds of it.
async fn until(t: &TestApp, s: &str, done: impl Fn(&Value) -> bool) -> Value {
    for _ in 0..300 {
        let snap = t.snapshot(s).await;
        if done(&snap) {
            return snap;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("timed out: {}", t.snapshot(s).await);
}

fn job_state(snap: &Value, job: &str) -> Option<(String, Value)> {
    let j = snap["ai_jobs"].as_array().unwrap().iter().find(|j| j["id"] == job)?;
    Some((j["state"].as_str().unwrap().to_owned(), j["error"].clone()))
}

fn titles(snap: &Value) -> Vec<&str> {
    let mut t: Vec<&str> = snap["tasks"].as_array().unwrap().iter().map(|t| t["title"].as_str().unwrap()).collect();
    t.sort();
    t
}

#[tokio::test]
async fn a_job_becomes_tasks_and_undoing_that_gives_it_back() {
    let (t, fake) = server();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "买材料", "folder": "/手工", "due": "2026-11-06" })).await;
    let folder = t.snapshot(&s).await["folders"][0]["id"].as_str().unwrap().to_owned();
    let put = t.call("PUT", "/ai/settings", Some(&s), Some(settings(config()))).await;
    assert_eq!(put.status, StatusCode::OK, "{}", put.body);
    assert_eq!(put.body["configs"][0]["key_end"], "1234");

    fake.answer(Ok(r#"```json
{"tasks": [{"ref": "a", "title": "写初稿", "description": "- [ ] 引言", "after": [1]},
           {"title": "改稿", "after": ["a"], "due": "2026-11-05 15:00", "remind": 30}]}
```"#));
    let job = id();
    assert_eq!(t.mutate(&s, json!([create(&job, "先写初稿，写完明天下午三点前改好", Some(&folder))])).await.status, StatusCode::OK);
    let snap = until(&t, &s, |s| s["ai_jobs"].as_array().unwrap().is_empty()).await;
    assert_eq!(titles(&snap), ["买材料", "写初稿", "改稿"]);
    let task = |title: &str| snap["tasks"].as_array().unwrap().iter().find(|t| t["title"] == title).unwrap().clone();
    let (draft, revise) = (task("写初稿"), task("改稿"));
    assert_eq!(draft["folder_id"], folder.as_str());
    assert_eq!(draft["created_via"], ACTOR);
    assert_eq!(draft["description"], "- [ ] 引言");
    assert_eq!(revise["due"], json!({ "date": "2026-11-05", "time": "15:00", "reminders": [{ "before": 30 }] }));
    let deps: Vec<(Value, Value)> =
        snap["dependencies"].as_array().unwrap().iter().map(|d| (d["before"].clone(), d["after"].clone())).collect();
    assert!(deps.contains(&(task("买材料")["id"].clone(), draft["id"].clone())));
    assert!(deps.contains(&(draft["id"].clone(), revise["id"].clone())));

    // What the model was shown: the time, the folder and its open tasks, and the text.
    let (key, shown) = fake.asked().pop().unwrap();
    assert_eq!(key, "sk-test-1234");
    let shown: Value = serde_json::from_str(&shown).unwrap();
    assert_eq!(shown["local_time"], "2026-11-04 16:30 星期三 农历九月廿六", "with the day in the lunar calendar");
    assert_eq!(shown["folder"], "/手工");
    assert_eq!(shown["open_tasks"], json!([{ "number": 1, "title": "买材料", "due": "2026-11-06" }]));
    assert_eq!(shown["text"], "先写初稿，写完明天下午三点前改好");
    assert!(shown.get("day").is_none());

    // The job's course is in the log as the AI's: started, then done in one change.
    let log = t.call("GET", "/changes?since=0", Some(&s), None).await.body;
    let ai: Vec<&Value> = log["changes"].as_array().unwrap().iter().filter(|c| c["actor"] == ACTOR).collect();
    assert_eq!(ai.len(), 2);
    let done = ai[1];
    assert!(done["effects"].as_array().unwrap().iter().any(|e| e["kind"] == "ai_job" && e["after"].is_null()));

    // Undone, the tasks go and the job is back, failed so that nothing comes of it by itself.
    assert_eq!(t.mutate(&s, json!([{ "op": "undo", "mutation": done["id"] }])).await.status, StatusCode::OK);
    let snap = t.snapshot(&s).await;
    assert_eq!(titles(&snap), ["买材料"]);
    assert_eq!(job_state(&snap, &job), Some(("failed".into(), json!("已撤销"))));

    // Retried with the text changed, it is organized again, with the repeat the text says.
    fake.answer(Ok(r#"{"tasks": [{"title": "交周报", "due": "2026-11-06", "repeat": "1w"}]}"#));
    let retry = t.mutate(&s, json!([{ "op": "ai_job.retry", "id": job, "text": "每周五交周报" }])).await;
    assert_eq!(retry.status, StatusCode::OK, "{}", retry.body);
    let snap = until(&t, &s, |s| s["ai_jobs"].as_array().unwrap().is_empty()).await;
    assert_eq!(titles(&snap), ["买材料", "交周报"]);
    let report = snap["tasks"].as_array().unwrap().iter().find(|t| t["title"] == "交周报").unwrap();
    assert_eq!(report["due"], json!({ "date": "2026-11-06", "repeat": { "every": 1, "unit": "week", "from": "due" } }));
    assert!(fake.asked().pop().unwrap().1.contains("\"text\": \"每周五交周报\""));
}

#[tokio::test]
async fn calendar_dates_are_for_organizing_applying_is_for_tidying_and_times_need_dates() {
    let fake = Arc::new(Fake::default());
    let t = TestApp::with_ai(Ai::new(Some(SecretKey::from_base64(KEY).unwrap()), fake.clone()));
    let s = t.admin().await;
    t.call("PUT", "/ai/settings", Some(&s), Some(settings(config()))).await;
    for (fields, field) in [
        (json!({ "day": "2026-02-29" }), None),
        (json!({ "day": "2026-11-4" }), None),
        (json!({ "day": "2026-11-30", "time": "24:00" }), None),
        (json!({ "day": "2026-11-30", "time": "9:00" }), None),
        (json!({ "time": "13:00" }), Some("time")),
        (json!({ "kind": "tidy", "day": "2026-11-30" }), Some("day")),
        (json!({ "kind": "tidy", "day": "2026-11-30", "time": "13:00" }), Some("day")),
        (json!({ "apply": true }), Some("apply")),
    ] {
        let mut op = create(&id(), "寄发票", None);
        op.as_object_mut().unwrap().extend(fields.as_object().unwrap().clone());
        let res = t.mutate(&s, json!([op])).await;
        assert_eq!(res.status, StatusCode::BAD_REQUEST, "{fields}: {}", res.body);
        if let Some(field) = field {
            assert_eq!(res.body["details"]["field"], field, "{}", res.body);
        }
    }
    assert!(t.snapshot(&s).await["ai_jobs"].as_array().unwrap().is_empty());
    assert!(fake.asked().is_empty());
}

#[tokio::test]
async fn a_calendar_job_keeps_its_day_and_time_when_retried() {
    let (t, fake) = server();
    let s = t.admin().await;
    t.call("PUT", "/ai/settings", Some(&s), Some(settings(config()))).await;
    for (time, expected) in [(None, "2026-11-30 星期一"), (Some("13:00"), "2026-11-30 星期一 13:00")] {
        let job = id();
        let mut op = create(&job, "寄发票", None);
        op["day"] = "2026-11-30".into();
        if let Some(time) = time {
            op["time"] = time.into();
        }
        fake.answer(Err("模型出错"));
        let res = t.mutate(&s, json!([op])).await;
        assert_eq!(res.status, StatusCode::OK, "{}", res.body);
        let snap = until(&t, &s, |s| job_state(s, &job).is_some_and(|(state, _)| state == "failed")).await;
        assert_eq!(snap["ai_jobs"][0]["day"], "2026-11-30");
        assert_eq!(snap["ai_jobs"][0].get("time").and_then(Value::as_str), time);
        let first: Value = serde_json::from_str(&fake.asked().last().unwrap().1).unwrap();
        assert_eq!(first["day"], expected);
        assert_eq!(first["local_time"], "2026-11-04 16:30 星期三 农历九月廿六");

        fake.answer(Err("模型仍出错"));
        let res = t.mutate(&s, json!([{ "op": "ai_job.retry", "id": job, "text": "邮寄发票" }])).await;
        assert_eq!(res.status, StatusCode::OK, "{}", res.body);
        let retried = until(&t, &s, |s| job_state(s, &job).is_some_and(|(state, _)| state == "failed")).await;
        assert_eq!(retried["ai_jobs"][0]["day"], snap["ai_jobs"][0]["day"]);
        assert_eq!(retried["ai_jobs"][0].get("time"), snap["ai_jobs"][0].get("time"));
        let second: Value = serde_json::from_str(&fake.asked().last().unwrap().1).unwrap();
        assert_eq!(second["day"], first["day"]);
        assert_eq!(second["text"], "邮寄发票");
        assert_eq!(t.mutate(&s, json!([{ "op": "ai_job.delete", "id": job }])).await.status, StatusCode::OK);
    }
}

#[tokio::test]
async fn a_jobs_attachments_go_to_its_task_and_back_with_undo() {
    let (t, fake) = server();
    let s = t.admin().await;
    t.call("PUT", "/ai/settings", Some(&s), Some(settings(config()))).await;
    let attachments = |snap: &Value| -> Vec<(Value, Value)> {
        snap["attachments"].as_array().unwrap().iter().map(|a| (a["task_id"].clone(), a["job_id"].clone())).collect()
    };
    let (job, a) = (id(), id());
    t.upload(&s, &a, "image/png", b"png").await;
    fake.answer(Ok(r#"{"tasks": [{"title": "交报销"}, {"title": "寄发票"}]}"#));
    let add = json!({ "op": "attachment.add", "id": a, "name": "图片 1.png", "type": "image/png", "size": 3, "job_id": job });
    assert_eq!(t.mutate(&s, json!([create(&job, "报销，附发票照片", None), add])).await.status, StatusCode::OK);

    let snap = until(&t, &s, |s| s["ai_jobs"].as_array().unwrap().is_empty()).await;
    let first = snap["tasks"].as_array().unwrap().iter().find(|t| t["title"] == "交报销").unwrap()["id"].clone();
    assert_eq!(attachments(&snap), [(first, Value::Null)]);
    // Settings from before there was the switch: the model is told of the picture, not shown it.
    let shown: Value = serde_json::from_str(&fake.asked().pop().unwrap().1).unwrap();
    assert_eq!(shown["attachments"], json!([{ "ref": "1", "name": "图片 1.png", "type": "image/png", "image": false }]));
    assert_eq!(fake.pictures(), [vec![]]);

    let log = t.call("GET", "/changes?since=0", Some(&s), None).await.body;
    let done = log["changes"].as_array().unwrap().last().unwrap()["id"].clone();
    assert_eq!(t.mutate(&s, json!([{ "op": "undo", "mutation": done }])).await.status, StatusCode::OK);
    assert_eq!(attachments(&t.snapshot(&s).await), [(Value::Null, json!(job))]);
    // Gone with its job.
    assert_eq!(t.mutate(&s, json!([{ "op": "ai_job.delete", "id": job }])).await.status, StatusCode::OK);
    assert!(attachments(&t.snapshot(&s).await).is_empty());
}

#[tokio::test]
async fn a_model_that_sees_pictures_is_shown_the_jobs_and_puts_its_attachments_under_its_tasks() {
    let (t, fake) = server();
    let s = t.admin().await;
    let mut seeing = config();
    seeing["vision"] = true.into();
    assert_eq!(t.call("PUT", "/ai/settings", Some(&s), Some(settings(seeing))).await.body["configs"][0]["vision"], true);
    let job = id();
    // Added in this order; the PDF and the AVIF are not shown, only named.
    let files = [("图片 1.png", "image/png"), ("合同.pdf", "application/pdf"), ("图片 2.avif", "image/avif")];
    let mut ops = vec![create(&job, "报销，附发票照片和合同", None)];
    let mut ids = Vec::new();
    for (name, media_type) in files {
        let a = id();
        t.upload(&s, &a, media_type, b"png").await;
        ops.push(json!({ "op": "attachment.add", "id": a, "name": name, "type": media_type, "size": 3, "job_id": job }));
        ids.push(a);
    }
    fake.answer(Ok(r#"{"tasks": [{"title": "交报销", "attachments": ["2"]}, {"title": "寄发票", "attachments": [1, "2"]}]}"#));
    assert_eq!(t.mutate(&s, json!(ops)).await.status, StatusCode::OK);

    let snap = until(&t, &s, |s| s["ai_jobs"].as_array().unwrap().is_empty()).await;
    let shown: Value = serde_json::from_str(&fake.asked().pop().unwrap().1).unwrap();
    assert_eq!(
        shown["attachments"],
        json!([
            { "ref": "1", "name": "图片 1.png", "type": "image/png", "image": true },
            { "ref": "2", "name": "合同.pdf", "type": "application/pdf", "image": false },
            { "ref": "3", "name": "图片 2.avif", "type": "image/avif", "image": false },
        ])
    );
    assert_eq!(fake.pictures(), [vec![("附件 1：图片 1.png".to_owned(), "data:image/png;base64,cG5n".to_owned())]]);
    let task = |title: &str| snap["tasks"].as_array().unwrap().iter().find(|t| t["title"] == title).unwrap()["id"].clone();
    let under = |a: &str| snap["attachments"].as_array().unwrap().iter().find(|x| x["id"] == a).unwrap()["task_id"].clone();
    // Each under the first task that lists it; one listed nowhere under the first task.
    assert_eq!([under(&ids[0]), under(&ids[1]), under(&ids[2])], [task("寄发票"), task("交报销"), task("交报销")]);
}

#[tokio::test]
async fn pictures_seen_are_kept_where_the_model_puts_them_or_all_as_the_user_has_it() {
    let (t, fake) = server();
    let s = t.admin().await;
    let mut seeing = config();
    seeing["vision"] = true.into();
    t.call("PUT", "/ai/settings", Some(&s), Some(settings(seeing))).await;
    let held = |snap: &Value| -> Vec<(Value, Value, Value)> {
        let mut held: Vec<_> =
            snap["attachments"].as_array().unwrap().iter().map(|a| (a["id"].clone(), a["task_id"].clone(), a["job_id"].clone())).collect();
        held.sort_by_key(|a| a.0.to_string());
        held
    };
    let organized = async |pictures: &[&str], answer: &str| {
        let job = id();
        let mut ops = vec![create(&job, "", None)];
        for a in pictures {
            t.upload(&s, a, "image/png", b"png").await;
            ops.push(json!({ "op": "attachment.add", "id": a, "name": "图片.png", "type": "image/png", "size": 3, "job_id": job }));
        }
        fake.answer(Ok(answer));
        assert_eq!(t.mutate(&s, json!(ops)).await.status, StatusCode::OK);
        (job, until(&t, &s, |s| s["ai_jobs"].as_array().unwrap().is_empty()).await)
    };
    // By default only where the model puts them, as it is asked; the others are deleted, and come back
    // with the undo.
    let (receipt, screenshot) = (id(), id());
    let (job, snap) = organized(&[&receipt, &screenshot], r#"{"tasks": [{"title": "报销", "attachments": ["1"]}]}"#).await;
    assert!(fake.systems().pop().unwrap().contains(JUDGE_PICTURES));
    assert_eq!(held(&snap), [(json!(receipt), snap["tasks"][0]["id"].clone(), Value::Null)]);
    let log = t.call("GET", "/changes?since=0", Some(&s), None).await.body;
    let done = log["changes"].as_array().unwrap().last().unwrap()["id"].clone();
    assert_eq!(t.mutate(&s, json!([{ "op": "undo", "mutation": done }])).await.status, StatusCode::OK);
    assert_eq!(held(&t.snapshot(&s).await), [(json!(receipt), Value::Null, json!(job)), (json!(screenshot), Value::Null, json!(job))]);
    assert_eq!(t.mutate(&s, json!([{ "op": "ai_job.delete", "id": job }])).await.status, StatusCode::OK);

    // Kept, those listed nowhere under the first task, the model not asked to choose.
    t.mutate(&s, json!([{ "op": "prefs.set", "ai_pictures": "keep" }])).await;
    let picture = id();
    let (_, snap) = organized(&[&picture], r#"{"tasks": [{"title": "报销"}]}"#).await;
    assert!(!fake.systems().pop().unwrap().contains(JUDGE_PICTURES));
    let task = snap["tasks"].as_array().unwrap().iter().find(|t| t["title"] == "报销").unwrap()["id"].clone();
    assert_eq!(held(&snap), [(json!(picture), task, Value::Null)]);
}

#[tokio::test]
async fn pictures_alone_are_organized_and_with_none_shown_the_job_fails_unasked() {
    let (t, fake) = server();
    let s = t.admin().await;
    let mut seeing = config();
    seeing["vision"] = true.into();
    t.call("PUT", "/ai/settings", Some(&s), Some(settings(seeing))).await;
    let with_picture = async |job: &str| {
        let a = id();
        t.upload(&s, &a, "image/png", b"png").await;
        let add = json!({ "op": "attachment.add", "id": a, "name": "发票.png", "type": "image/png", "size": 3, "job_id": job });
        assert_eq!(t.mutate(&s, json!([create(job, " \n", None), add])).await.status, StatusCode::OK);
    };
    fake.answer(Ok(r#"{"tasks": [{"title": "交报销"}]}"#));
    with_picture(&id()).await;
    let snap = until(&t, &s, |s| s["ai_jobs"].as_array().unwrap().is_empty()).await;
    assert_eq!(titles(&snap), ["交报销"]);
    assert_eq!(fake.pictures()[0].len(), 1);

    t.call("PUT", "/ai/settings", Some(&s), Some(settings(config()))).await;
    let job = id();
    with_picture(&job).await;
    until(&t, &s, |s| job_state(s, &job) == Some(("failed".into(), json!("没有原文，模型又看不到图片")))).await;
    assert_eq!(fake.asked().len(), 1);
}

#[tokio::test]
async fn testing_says_whether_the_model_sees_pictures() {
    let (t, fake) = server();
    let s = t.admin().await;
    let test = async || t.call("POST", "/ai/test", Some(&s), Some(one(config()))).await.body;
    fake.answer(Ok(r#"{"ok": true}"#));
    fake.answer(Ok(r#"{"color": "红色"}"#));
    assert_eq!(test().await["vision"], true);
    assert_eq!(fake.pictures()[1].len(), 1, "the second chat has the picture");
    fake.answer(Ok(r#"{"ok": true}"#));
    fake.answer(Ok(r#"{"color": "看不到图片"}"#));
    assert_eq!(test().await["vision"], false);
    // Turned down for the picture: it does not see pictures, and the test still went well.
    fake.answer(Ok(r#"{"ok": true}"#));
    fake.answer(Err("image input is not supported"));
    let r = test().await;
    assert_eq!((r["ok"].clone(), r["vision"].clone()), (json!(true), json!(false)));
    fake.answer(Err("invalid key"));
    let r = test().await;
    assert_eq!((r["ok"].clone(), r["vision"].clone()), (json!(false), Value::Null));
}

#[tokio::test]
async fn each_call_is_kept_with_what_it_took_for_90_days() {
    let (t, fake) = server();
    let s = t.admin().await;
    t.call("PUT", "/ai/settings", Some(&s), Some(settings(config()))).await;
    fake.answer(Ok(r#"{"tasks": [{"title": "甲"}]}"#));
    t.mutate(&s, json!([create(&id(), "甲", None)])).await;
    until(&t, &s, |s| s["ai_jobs"].as_array().unwrap().is_empty()).await;
    // Answered, but the plan makes a cycle; and turned down: failures, the one answered with what it took,
    // the job's reason not kept, as it names the tasks.
    fake.answer(Ok(r#"{"tasks": [{"ref": "a", "title": "甲", "after": ["b"]}, {"ref": "b", "title": "乙", "after": ["a"]}]}"#));
    let job = id();
    t.mutate(&s, json!([create(&job, "乙", None)])).await;
    until(&t, &s, |s| job_state(s, &job).is_some_and(|(state, _)| state == "failed")).await;
    t.advance(1000);
    fake.answer(Err("invalid key"));
    t.call("POST", "/ai/test", Some(&s), Some(one(config()))).await;

    // Read with a read-only token, as an agent would: there are no keys in it.
    let token = t.call("POST", "/tokens", Some(&s), Some(json!({ "name": "看板", "scope": "read" }))).await.body["secret"].clone();
    let token = token.as_str().unwrap();
    // A job's call is kept once the job has ended.
    let mut usage = Value::Null;
    for _ in 0..300 {
        usage = t.call("GET", "/ai/usage", Some(token), None).await.body;
        if usage["total"]["calls"] == 3 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert_eq!(usage["total"], json!({ "calls": 3, "failed": 2, "input_tokens": 2400, "output_tokens": 600 }));
    assert_eq!(usage["models"], json!(["model-a"]));
    let calls = usage["calls"].as_array().unwrap();
    let seen: Vec<_> =
        calls.iter().map(|c| (c["kind"].as_str().unwrap(), c["error"].as_str().is_some(), c["input_tokens"].clone())).collect();
    assert_eq!(seen, [("test", true, Value::Null), ("organize", true, json!(1200)), ("organize", false, json!(1200))], "latest first");
    assert_eq!((calls[0]["error"].as_str(), calls[1]["error"].as_str()), (Some("invalid key"), Some("模型的回复不符合要求")));
    assert_eq!(
        (calls[2]["cached_tokens"].clone(), calls[2]["reasoning_tokens"].clone(), calls[2]["tps"].clone()),
        (json!(1000), json!(100), Value::Null)
    );
    let tidy = t.call("GET", "/ai/usage?kind=tidy", Some(token), None).await.body;
    assert_eq!((tidy["total"]["calls"].clone(), tidy["models"].clone()), (json!(0), json!(["model-a"])));
    let tool = t.ok(&s, "ai_usage", json!({ "kind": "organize" })).await;
    assert!(
        tool["text"].as_str().unwrap().starts_with("近 30 天（AI 添加）调用 2 次（失败 1），输入 2400，输出 600 token。"),
        "{}",
        tool["text"]
    );
    let page = t.call("GET", &format!("/ai/usage?before={}", calls[0]["id"]), Some(token), None).await.body;
    assert_eq!((page["calls"].as_array().unwrap().len(), page["more"].clone()), (2, json!(false)));
    assert_eq!(t.call("GET", "/ai/usage?days=91", Some(token), None).await.status, StatusCode::BAD_REQUEST);

    // Each user's own; and a call 90 days later forgets those from before then.
    let bob = t.user(&s, "bob").await;
    assert_eq!(t.call("GET", "/ai/usage", Some(&bob), None).await.body["total"]["calls"], 0);
    t.advance(90 * 86_400_000);
    fake.answer(Err("invalid key"));
    t.call("POST", "/ai/test", Some(&s), Some(one(config()))).await;
    let left = t.call("GET", "/ai/usage?days=90", Some(token), None).await.body;
    assert_eq!(left["total"]["calls"], 2, "the test from 90 days before is kept to the millisecond");
}

#[tokio::test]
async fn a_tidying_suggests_and_what_is_taken_goes_with_it_in_one_change() {
    let (t, fake) = server();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "官网", "folder": "/站", "description": "就是说要做一个官网" })).await;
    t.ok(&s, "add", json!({ "title": "写官网文档", "folder": "/站" })).await;
    let snap = t.snapshot(&s).await;
    let folder = snap["folders"][0]["id"].as_str().unwrap().to_owned();
    let task = |title: &str| snap["tasks"].as_array().unwrap().iter().find(|t| t["title"] == title).unwrap()["id"].clone();
    let (site, doc) = (task("官网"), task("写官网文档"));
    t.call("PUT", "/ai/settings", Some(&s), Some(settings(config()))).await;

    fake.answer(Ok(r#"{"suggestions": [
        {"number": 1, "title": "建好官网", "description": "做一个官网。", "reason": "标题以动作开头，描述改成书面语"},
        {"number": 2, "requires": [1], "reason": "文档要等官网建好"}
    ]}"#));
    let job = id();
    let mut op = create(&job, "整理一下", Some(&folder));
    op["kind"] = "tidy".into();
    op["apply"] = true.into();
    assert_eq!(t.mutate(&s, json!([op])).await.status, StatusCode::OK);
    let snap = until(&t, &s, |s| job_state(s, &job).is_some_and(|(state, _)| state == "ready")).await;
    // Nothing changed yet: the suggestions wait on the job.
    assert_eq!(titles(&snap), ["写官网文档", "官网"]);
    let j = snap["ai_jobs"][0].clone();
    assert_eq!(j["kind"], "tidy");
    assert_eq!(j["apply"], true);
    assert_eq!(j["suggestions"][0]["task"], site);
    assert_eq!(j["suggestions"][0]["title"], "建好官网");
    assert_eq!(j["suggestions"][1]["after"], json!([site]));
    assert_eq!(
        j["suggestions"][0]["was"],
        json!({ "title": "官网", "description": "就是说要做一个官网", "due": null, "folder_id": folder })
    );
    let shown: Value = serde_json::from_str(&fake.asked().pop().unwrap().1).unwrap();
    assert_eq!(shown["request"], "整理一下");
    assert_eq!(shown["open_tasks"][1]["description"], "就是说要做一个官网", "in the list's order, the newest first");

    // Taking the new title and the link, the job going with them; undone, all three come back.
    let take = id();
    let ops = json!([
        { "op": "task.update", "id": site, "title": "建好官网" },
        { "op": "dep.add", "before": site, "after": doc },
        { "op": "ai_job.delete", "id": job },
    ]);
    let r = t.call("POST", "/mutations", Some(&s), Some(json!({ "id": take, "ops": ops }))).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let snap = t.snapshot(&s).await;
    assert_eq!(titles(&snap), ["写官网文档", "建好官网"]);
    assert!(snap["ai_jobs"].as_array().unwrap().is_empty());
    t.advance(1000);
    t.mutate(&s, json!([{ "op": "undo", "mutation": take }])).await;
    let snap = t.snapshot(&s).await;
    assert_eq!(titles(&snap), ["写官网文档", "官网"]);
    assert!(snap["dependencies"].as_array().unwrap().is_empty());
    assert_eq!(snap["ai_jobs"][0]["suggestions"], j["suggestions"]);
    // Back for the user to look at, not to be taken again by whichever device sees it.
    assert_eq!(snap["ai_jobs"][0].get("apply"), None);
    // Taken again as seen before the undo, as another device might have, it is turned down whole.
    let stale = json!([
        { "op": "task.update", "id": site, "title": "建好官网" },
        { "op": "ai_job.delete", "id": job, "if_updated_at": j["updated_at"] },
    ]);
    let r = t.mutate(&s, stale).await;
    assert_eq!(r.status, StatusCode::CONFLICT, "{}", r.body);
    assert_eq!(titles(&t.snapshot(&s).await), ["写官网文档", "官网"]);

    // Tidied again, its suggestions go until the new ones come; still asked for something.
    assert_eq!(t.mutate(&s, json!([{ "op": "ai_job.retry", "id": job, "text": " \n" }])).await.body["message"], "要求不能为空");
    fake.answer(Ok(r#"{"suggestions": []}"#));
    assert_eq!(t.mutate(&s, json!([{ "op": "ai_job.retry", "id": job }])).await.status, StatusCode::OK);
    let snap = until(&t, &s, |s| s["ai_jobs"][0]["suggestions"] == json!([])).await;
    assert_eq!(job_state(&snap, &job).unwrap().0, "ready");
}

#[tokio::test]
async fn a_failed_job_says_why_and_can_be_retried() {
    let (t, fake) = server();
    let s = t.admin().await;
    t.call("PUT", "/ai/settings", Some(&s), Some(settings(config()))).await;
    let job = id();
    let failed = |reason: &'static str| {
        let job = job.clone();
        move |s: &Value| job_state(s, &job) == Some(("failed".into(), json!(reason)))
    };
    fake.answer(Ok("好的，我来整理"));
    t.mutate(&s, json!([create(&job, "随便写点", None)])).await;
    until(&t, &s, failed("模型返回的不是合法的 JSON")).await;

    fake.answer(Err("接口返回 401：invalid api key"));
    t.mutate(&s, json!([{ "op": "ai_job.retry", "id": job }])).await;
    until(&t, &s, failed("接口返回 401：invalid api key")).await;

    fake.answer(Ok(r#"{"tasks": [{"title": "接着做", "after": [99]}]}"#));
    t.mutate(&s, json!([{ "op": "ai_job.retry", "id": job }])).await;
    until(&t, &s, failed("结果引用了不在这个文件夹里的事项 #99")).await;

    // A plan the rules turn down fails whole.
    fake.answer(Ok(r#"{"tasks": [{"ref": "a", "title": "甲", "after": ["b"]}, {"ref": "b", "title": "乙", "after": ["a"]}]}"#));
    t.mutate(&s, json!([{ "op": "ai_job.retry", "id": job }])).await;
    let snap =
        until(&t, &s, |s| job_state(s, &job).is_some_and(|(state, e)| state == "failed" && e.as_str().unwrap().contains("循环"))).await;
    assert!(titles(&snap).is_empty());

    // Organized with no request of theirs, in its owner's language.
    t.mutate(&s, json!([{ "op": "prefs.set", "language": "en" }])).await;
    fake.answer(Ok("好的，我来整理"));
    t.mutate(&s, json!([{ "op": "ai_job.retry", "id": job }])).await;
    until(&t, &s, failed("The model didn't return valid JSON")).await;

    // Only a failed job is retried; a deleted one is gone.
    let snap = t.snapshot(&s).await;
    assert_eq!(job_state(&snap, &job).unwrap().0, "failed");
    t.mutate(&s, json!([{ "op": "ai_job.delete", "id": job }])).await;
    assert_eq!(t.mutate(&s, json!([{ "op": "ai_job.retry", "id": job }])).await.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn what_a_job_asks_of_tasks_there_are_is_left_with_it_for_tidying() {
    let (t, fake) = server();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "买牛奶" })).await;
    t.call("PUT", "/ai/settings", Some(&s), Some(settings(config()))).await;
    let left = |job: &str| {
        let job = job.to_owned();
        move |s: &Value| job_state(s, &job) == Some(("failed".into(), json!("这里只能新建事项，修改已有事项请用 AI 整理事项")))
    };
    let job_of = |snap: &Value, job: &str| snap["ai_jobs"].as_array().unwrap().iter().find(|j| j["id"] == job).unwrap().clone();

    // Nothing to add: the job stays, with what to change as its text.
    fake.answer(Ok(r#"{"tasks": [], "edits": ["把买牛奶删掉", ""]}"#));
    let only = id();
    t.mutate(&s, json!([create(&only, "把买牛奶删掉", None)])).await;
    let snap = until(&t, &s, left(&only)).await;
    assert_eq!(titles(&snap), ["买牛奶"]);
    assert_eq!((job_of(&snap, &only)["text"].clone(), job_of(&snap, &only)["to_tidy"].clone()), (json!("把买牛奶删掉"), json!(true)));

    // Some to add: those are added, with the job's picture, and the job stays the same, in the one change.
    fake.answer(Ok(r#"{"tasks": [{"title": "寄发票", "due": "2026-11-06"}], "edits": ["周报已经交了"]}"#));
    let (mixed, picture) = (id(), id());
    t.upload(&s, &picture, "image/png", b"png").await;
    let add = json!({ "op": "attachment.add", "id": picture, "name": "发票.png", "type": "image/png", "size": 3, "job_id": mixed });
    t.mutate(&s, json!([create(&mixed, "周报已经交了，另外周五前把发票寄给财务", None), add])).await;
    let snap = until(&t, &s, left(&mixed)).await;
    assert_eq!(titles(&snap), ["买牛奶", "寄发票"]);
    assert_eq!(job_of(&snap, &mixed)["text"], "周报已经交了");
    let last =
        || async { t.call("GET", "/changes?since=0", Some(&s), None).await.body["changes"].as_array().unwrap().last().unwrap().clone() };
    let done = last().await;
    let effects = done["effects"].as_array().unwrap();
    assert!(effects.iter().any(|e| e["kind"] == "task" && e["before"].is_null()));
    assert!(effects.iter().any(|e| e["kind"] == "ai_job" && e["after"]["to_tidy"] == true));
    let undo = |change: &Value| json!([{ "op": "undo", "mutation": change["id"] }]);
    let asked = |snap: &Value| {
        let j = job_of(snap, &mixed);
        assert_eq!(
            (&j["state"], &j["error"], &j["text"]),
            (&json!("failed"), &json!("已撤销"), &json!("周报已经交了，另外周五前把发票寄给财务"))
        );
        assert!(j.get("to_tidy").is_none());
        assert_eq!((titles(snap), &snap["attachments"][0]["job_id"]), (vec!["买牛奶"], &json!(mixed)));
    };

    // Undone, the tasks go and the job is back as asked, failed, with its picture.
    assert_eq!(t.mutate(&s, undo(&done)).await.status, StatusCode::OK);
    asked(&t.snapshot(&s).await);
    // That undone, it is as it was left.
    assert_eq!(t.mutate(&s, undo(&last().await)).await.status, StatusCode::OK);
    let redone = last().await;
    let snap = t.snapshot(&s).await;
    assert_eq!((titles(&snap), &job_of(&snap, &mixed)["to_tidy"]), (vec!["买牛奶", "寄发票"], &json!(true)));
    let delete = json!([{ "op": "ai_job.delete", "id": mixed }]);
    // Deleted and brought back meanwhile, it is still as it was left: undone, back as asked.
    assert_eq!(t.mutate(&s, delete.clone()).await.status, StatusCode::OK);
    assert_eq!(t.mutate(&s, undo(&last().await)).await.status, StatusCode::OK);
    assert_eq!(t.mutate(&s, undo(&redone)).await.status, StatusCode::OK);
    asked(&t.snapshot(&s).await);
    // Deleted, as handing it to tidying does, it comes back all the same.
    assert_eq!(t.mutate(&s, undo(&last().await)).await.status, StatusCode::OK);
    let redone = last().await;
    assert_eq!(t.mutate(&s, delete).await.status, StatusCode::OK);
    assert_eq!(t.mutate(&s, undo(&redone)).await.status, StatusCode::OK);
    asked(&t.snapshot(&s).await);

    // Retried, it is organized afresh, no longer left for tidying.
    fake.answer(Ok(r#"{"tasks": [{"title": "删牛奶"}]}"#));
    assert_eq!(t.mutate(&s, json!([{ "op": "ai_job.retry", "id": only }])).await.status, StatusCode::OK);
    let snap = until(&t, &s, |s| job_state(s, &only).is_none()).await;
    assert_eq!(titles(&snap), ["买牛奶", "删牛奶"]);
    // The retry is the job's own course: undone, nothing comes back.
    let log = t.call("GET", "/changes?since=0", Some(&s), None).await.body;
    let retry = log["changes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["effects"][0]["after"]["state"] == "waiting" && c["effects"][0]["after"]["id"] == only.as_str())
        .unwrap()
        .clone();
    assert_eq!(t.mutate(&s, undo(&retry)).await.status, StatusCode::OK);
    let snap = t.snapshot(&s).await;
    assert_eq!((titles(&snap), job_state(&snap, &only)), (vec!["买牛奶", "删牛奶"], None));
}

#[tokio::test]
async fn tasks_given_a_due_date_and_no_reminders_get_the_asking_devices_defaults() {
    let (t, fake) = server();
    let s = t.admin().await;
    t.call("PUT", "/ai/settings", Some(&s), Some(settings(config()))).await;
    let mut beyond = create(&id(), "交报告", None);
    beyond["reminders"] = json!({ "timed": [], "dated": [{ "days": 31, "time": "09:00" }] });
    let r = t.mutate(&s, json!([beyond])).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST, "{}", r.body);

    let reminders = json!({ "timed": [{ "before": 30 }, { "before": 0 }, { "before": 30 }], "dated": [{ "days": 1, "time": "20:00" }] });
    let job = id();
    fake.answer(Err("接口返回 401：invalid api key"));
    let mut op = create(&job, "明天下午三点开会，提前 10 分钟提醒我；周五 18:00 前交报告；周六买票；有空读书", None);
    op["reminders"] = reminders.clone();
    t.mutate(&s, json!([op])).await;
    let snap = until(&t, &s, |s| job_state(s, &job).is_some_and(|(state, _)| state == "failed")).await;
    assert_eq!(
        snap["ai_jobs"][0]["reminders"],
        json!({ "timed": [{ "before": 0 }, { "before": 30 }], "dated": [{ "days": 1, "time": "20:00" }] })
    );

    // Retried from a device without defaults: the job has none.
    fake.answer(Err("接口返回 401：invalid api key"));
    t.mutate(&s, json!([{ "op": "ai_job.retry", "id": job }])).await;
    until(&t, &s, |s| job_state(s, &job).is_some_and(|(state, _)| state == "failed") && s["ai_jobs"][0].get("reminders").is_none()).await;

    fake.answer(Ok(r#"{"tasks": [
        {"title": "开会", "due": "2026-11-05 15:00", "remind": 10},
        {"title": "交报告", "due": "2026-11-06 18:00"},
        {"title": "买票", "due": "2026-11-07"},
        {"title": "取快递", "due": "2026-11-08", "remind": []},
        {"title": "读书"},
        {"ref": "p", "title": "拿到发票"},
        {"title": "报销", "due_after": "30d 18:00", "after": ["p"]}
    ]}"#));
    t.mutate(&s, json!([{ "op": "ai_job.retry", "id": job, "reminders": reminders }])).await;
    let snap = until(&t, &s, |s| s["ai_jobs"].as_array().unwrap().is_empty()).await;
    let due = |title: &str| snap["tasks"].as_array().unwrap().iter().find(|t| t["title"] == title).unwrap()["due"].clone();
    assert_eq!(due("开会"), json!({ "date": "2026-11-05", "time": "15:00", "reminders": [{ "before": 10 }] }));
    assert_eq!(due("交报告"), json!({ "date": "2026-11-06", "time": "18:00", "reminders": [{ "before": 30 }, { "before": 0 }] }));
    assert_eq!(due("买票"), json!({ "date": "2026-11-07", "reminders": [{ "days": 1, "time": "20:00" }] }));
    // The text said not to remind of it.
    assert_eq!(due("取快递"), json!({ "date": "2026-11-08" }));
    assert_eq!(due("读书"), Value::Null);
    // Due some days after its prerequisite, with a time.
    let claim = snap["tasks"].as_array().unwrap().iter().find(|t| t["title"] == "报销").unwrap();
    assert_eq!(claim["due_after"], json!({ "days": 30, "time": "18:00", "reminders": [{ "before": 30 }, { "before": 0 }] }));
}

#[tokio::test]
async fn a_tidying_gives_the_defaults_to_new_tasks_and_ones_it_first_gives_a_due_date() {
    let (t, fake) = server();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "写周报", "folder": "/工作" })).await;
    t.ok(&s, "add", json!({ "title": "交房租", "folder": "/工作", "due": "2026-11-10" })).await;
    t.ok(&s, "add", json!({ "title": "报销", "folder": "/工作", "due_after": "7d 18:00", "remind": 60, "after": ["#1"] })).await;
    let folder = t.snapshot(&s).await["folders"][0]["id"].as_str().unwrap().to_owned();
    t.call("PUT", "/ai/settings", Some(&s), Some(settings(config()))).await;
    fake.answer(Ok(r#"{"suggestions": [
        {"number": 1, "due": "2026-11-08 17:00", "reason": "周五交"},
        {"number": 2, "due": "2026-11-12", "reason": "推迟"},
        {"number": 3, "due": "2026-11-12 18:00", "reason": "定下日期"},
        {"ref": "a", "title": "买菜", "due": "2026-11-09", "reason": "新的"},
        {"ref": "b", "title": "打电话", "due": "2026-11-09 10:00", "remind": 5, "reason": "新的"},
        {"ref": "c", "title": "倒垃圾", "due": "2026-11-09", "remind": [], "reason": "新的"}
    ]}"#));
    let job = id();
    let mut op = create(&job, "整理一下", Some(&folder));
    op["kind"] = "tidy".into();
    op["reminders"] = json!({ "timed": [{ "before": 30 }], "dated": [{ "days": 0, "time": "09:00" }] });
    t.mutate(&s, json!([op])).await;
    let snap = until(&t, &s, |s| job_state(s, &job).is_some_and(|(state, _)| state == "ready")).await;
    let due: Vec<Value> = snap["ai_jobs"][0]["suggestions"].as_array().unwrap().iter().map(|s| s["due"].clone()).collect();
    assert_eq!(
        due,
        [
            json!({ "date": "2026-11-08", "time": "17:00", "reminders": [{ "before": 30 }] }),
            // It had a due date: the reminders it had, none, stay.
            json!({ "date": "2026-11-12" }),
            // Due some days after its prerequisite, it had a due date, and its reminder, too.
            json!({ "date": "2026-11-12", "time": "18:00", "reminders": [{ "before": 60 }] }),
            json!({ "date": "2026-11-09", "reminders": [{ "days": 0, "time": "09:00" }] }),
            json!({ "date": "2026-11-09", "time": "10:00", "reminders": [{ "before": 5 }] }),
            json!({ "date": "2026-11-09" }),
        ]
    );
}

#[tokio::test]
async fn a_device_hands_its_settings_over_for_one_job() {
    let (t, fake) = server();
    let s = t.admin().await;
    let job = id();
    t.mutate(&s, json!([create(&job, "整理一下", None)])).await;
    // No settings on the server: it waits for a device.
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(job_state(&t.snapshot(&s).await, &job).unwrap().0, "waiting");
    assert!(fake.asked().is_empty());

    let run = format!("/ai/jobs/{job}/run");
    let mut bad = config();
    bad["base_url"] = "192.168.1.1/v1".into();
    assert_eq!(t.call("POST", &run, Some(&s), Some(bad)).await.status, StatusCode::BAD_REQUEST);
    let token = t.call("POST", "/tokens", Some(&s), Some(json!({ "name": "Claude Code", "scope": "write" }))).await.body;
    let token = token["secret"].as_str().unwrap();
    assert_eq!(t.call("POST", &run, Some(token), Some(config())).await.status, StatusCode::FORBIDDEN);
    assert_eq!(t.call("GET", "/ai/settings", Some(token), None).await.status, StatusCode::FORBIDDEN);

    fake.answer(Ok(r#"{"tasks": [{"title": "整理一下"}]}"#));
    assert_eq!(t.call("POST", &run, Some(&s), Some(config())).await.status, StatusCode::ACCEPTED);
    until(&t, &s, |s| s["ai_jobs"].as_array().unwrap().is_empty()).await;
    assert_eq!(fake.asked()[0].0, "sk-test-1234");
    // Nothing of the key stays on the server.
    assert_eq!(t.call("GET", "/ai/settings", Some(&s), None).await.body, Value::Null);
    assert_eq!(t.call("POST", &run, Some(&s), Some(config())).await.status, StatusCode::CONFLICT);
}

#[tokio::test]
async fn deleting_a_job_being_organized_throws_its_result_away() {
    let (t, fake) = server();
    let s = t.admin().await;
    t.call("PUT", "/ai/settings", Some(&s), Some(settings(config()))).await;
    let release = fake.hold();
    fake.answer(Ok(r#"{"tasks": [{"title": "甲"}]}"#));
    fake.answer(Ok(r#"{"tasks": [{"title": "乙"}]}"#));
    let (first, second) = (id(), id());
    t.mutate(&s, json!([create(&first, "甲", None)])).await;
    until(&t, &s, |s| job_state(s, &first).is_some_and(|(state, _)| state == "running")).await;
    let retry = t.mutate(&s, json!([{ "op": "ai_job.retry", "id": first }])).await;
    assert_eq!(retry.body["message"], "正在整理，稍后再改");
    let deleted = t.mutate(&s, json!([{ "op": "ai_job.delete", "id": first }])).await;
    assert_eq!(deleted.status, StatusCode::OK);
    // The next waits for the user's turn, which ends with the first.
    t.mutate(&s, json!([create(&second, "乙", None)])).await;
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(job_state(&t.snapshot(&s).await, &second).unwrap().0, "waiting");
    release.send(()).unwrap();
    let snap = until(&t, &s, |s| s["ai_jobs"].as_array().unwrap().is_empty()).await;
    assert_eq!(titles(&snap), ["乙"]);
}

#[tokio::test]
async fn undoing_the_deletion_of_a_job_being_organized_brings_it_back_failed() {
    let t = TestApp::new();
    let s = t.admin().await;
    let job = id();
    t.mutate(&s, json!([create(&job, "整理", None)])).await;
    let owner = t.me(&s).await;
    let job_id: AiJobId = serde_json::from_value(json!(job)).unwrap();
    let now = t.state.clock.now();
    t.state
        .db
        .call(move |c| {
            set_job_state(
                c,
                &Actor { user: &owner, token_id: "", via: Some(ACTOR) },
                job_id,
                JobState::Waiting,
                JobState::Running,
                None,
                now,
            )
        })
        .await
        .unwrap()
        .unwrap();
    let delete = id();
    t.call("POST", "/mutations", Some(&s), Some(json!({ "id": delete, "ops": [{ "op": "ai_job.delete", "id": job }] }))).await;
    t.mutate(&s, json!([{ "op": "undo", "mutation": delete }])).await;
    assert_eq!(job_state(&t.snapshot(&s).await, &job), Some(("failed".into(), json!("已撤销"))));
}

#[tokio::test]
async fn a_restart_fails_the_jobs_it_cut_short_in_their_owners_language() {
    let t = TestApp::new();
    let s = t.admin().await;
    let b = t.user(&s, "bob").await;
    t.mutate(&b, json!([{ "op": "prefs.set", "language": "en" }])).await;
    let (cut, waiting, bobs) = (id(), id(), id());
    t.mutate(&s, json!([create(&cut, "整理", None), create(&waiting, "等着", None)])).await;
    t.mutate(&b, json!([create(&bobs, "整理", None)])).await;
    for (secret, job) in [(&s, &cut), (&b, &bobs)] {
        let owner = t.me(secret).await;
        let job_id: AiJobId = serde_json::from_value(json!(job)).unwrap();
        let now = t.state.clock.now();
        t.state
            .db
            .call(move |c| {
                set_job_state(
                    c,
                    &Actor { user: &owner, token_id: "", via: Some(ACTOR) },
                    job_id,
                    JobState::Waiting,
                    JobState::Running,
                    None,
                    now,
                )
            })
            .await
            .unwrap();
    }
    interrupted(&t.state).await.unwrap();
    let snap = t.snapshot(&s).await;
    assert_eq!(job_state(&snap, &cut).unwrap().1, "服务器重启，整理中断");
    assert_eq!(job_state(&snap, &waiting).unwrap().0, "waiting");
    assert_eq!(job_state(&t.snapshot(&b).await, &bobs).unwrap().1, "The server restarted mid-way");
}

#[tokio::test]
async fn settings_are_each_users_own_and_the_key_stays_sealed() {
    let plain = TestApp::new();
    let s = plain.admin().await;
    assert_eq!(plain.call("GET", "/ai/providers", Some(&s), None).await.body["sync"], Value::Null);
    assert_eq!(plain.call("PUT", "/ai/settings", Some(&s), Some(settings(config()))).await.status, StatusCode::CONFLICT);

    let (t, _) = server();
    let alice = t.admin().await;
    let bob = t.user(&alice, "bob").await;
    let providers = t.call("GET", "/ai/providers", Some(&alice), None).await.body;
    assert_eq!(providers["sync"], "server");
    assert_eq!(providers["providers"][0]["id"], "deepseek");
    t.call("PUT", "/ai/settings", Some(&alice), Some(settings(config()))).await;
    assert_eq!(t.call("GET", "/ai/settings", Some(&bob), None).await.body, Value::Null);
    let without_key =
        json!({ "id": CONFIG, "provider": "deepseek", "base_url": "https://api.deepseek.com", "model": "model-b", "thinking": "high" });
    let both = |first: Value, active: &str| {
        let second = json!({ "id": OTHER, "name": "贵的", "provider": "openai", "base_url": "https://api.openai.com/v1", "model": "gpt-x", "thinking": "off", "api_key": "sk-other-5678" });
        json!({ "configs": [first, second], "active": active })
    };
    // Bob has no key kept for it.
    assert_eq!(t.call("PUT", "/ai/settings", Some(&bob), Some(both(without_key.clone(), OTHER))).await.status, StatusCode::BAD_REQUEST);
    let responses = json!({ "id": CONFIG, "provider": "deepseek", "base_url": "https://api.deepseek.com", "model": "model-b", "thinking": "high", "format": "responses" });
    assert_eq!(t.call("PUT", "/ai/settings", Some(&alice), Some(both(responses, OTHER))).await.status, StatusCode::BAD_REQUEST);
    // Not a list to keep: the one in use not among them, one twice, none at all.
    for bad in [
        json!({ "configs": [one(config())], "active": OTHER }),
        json!({ "configs": [one(config()), one(config())], "active": CONFIG }),
        json!({ "configs": [], "active": CONFIG }),
    ] {
        assert_eq!(t.call("PUT", "/ai/settings", Some(&alice), Some(bad.clone())).await.status, StatusCode::BAD_REQUEST, "{bad}");
    }
    let kept = t.call("PUT", "/ai/settings", Some(&alice), Some(both(without_key, OTHER))).await.body;
    assert_eq!(
        kept,
        json!({ "configs": [
            { "id": CONFIG, "name": null, "provider": "deepseek", "base_url": "https://api.deepseek.com", "model": "model-b", "thinking": "high", "vision": false, "format": "chat", "key_end": "1234" },
            { "id": OTHER, "name": "贵的", "provider": "openai", "base_url": "https://api.openai.com/v1", "model": "gpt-x", "thinking": "off", "vision": false, "format": "chat", "key_end": "5678" },
        ], "active": OTHER })
    );
    assert_eq!(t.call("GET", "/ai/settings", Some(&alice), None).await.body, kept);
    // Listed with the key kept for the config, and before a model is picked; without one, a key is needed.
    let models = t.call("POST", "/ai/models", Some(&alice), Some(json!({ "base_url": "https://api.deepseek.com", "id": CONFIG }))).await;
    assert_eq!(models.body["models"], json!(["model-a", "model-b"]));
    let unkept = t.call("POST", "/ai/models", Some(&alice), Some(json!({ "base_url": "https://api.deepseek.com" }))).await;
    assert_eq!(unkept.status, StatusCode::BAD_REQUEST);

    let sealed: Vec<u8> =
        t.state.db.call(|c| Ok(c.query_row("SELECT api_key FROM ai_configs WHERE id = ?1", [CONFIG], |r| r.get(0))?)).await.unwrap();
    assert!(!sealed.windows(4).any(|w| w == b"1234"));

    assert_eq!(t.call("DELETE", "/ai/settings", Some(&alice), None).await.status, StatusCode::NO_CONTENT);
    assert_eq!(t.call("GET", "/ai/settings", Some(&alice), None).await.body, Value::Null);
}

/// The server's key changed: the keys it can't open are given again one config at a time, and the
/// others can be changed or deleted meanwhile.
#[tokio::test]
async fn keys_the_server_cannot_open_are_given_again_one_config_at_a_time() {
    let (t, _) = server();
    let s = t.admin().await;
    let me = t.me(&s).await;
    let other = json!({ "id": OTHER, "provider": "openai", "base_url": "https://api.openai.com/v1", "model": "gpt-x", "thinking": "off" });
    let mut keyed = other.clone();
    keyed["api_key"] = "sk-other-5678".into();
    t.call("PUT", "/ai/settings", Some(&s), Some(json!({ "configs": [one(config()), keyed], "active": CONFIG }))).await;
    let old = SecretKey::from_base64("ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8=").unwrap();
    t.state.db.call(move |c| Ok(c.execute("UPDATE ai_configs SET api_key = ?1", [old.seal(&me, "sk-old-0000")])?)).await.unwrap();
    let ends = |v: &Value| v["configs"].as_array().unwrap().iter().map(|c| c["key_end"].clone()).collect::<Vec<_>>();
    assert_eq!(ends(&t.call("GET", "/ai/settings", Some(&s), None).await.body), [Value::Null, Value::Null]);

    let given = t.call("PUT", "/ai/settings", Some(&s), Some(json!({ "configs": [one(config()), other], "active": CONFIG }))).await;
    assert_eq!(given.status, StatusCode::OK);
    assert_eq!(ends(&given.body), [json!("1234"), Value::Null]);
    let mut first = one(config());
    first.as_object_mut().unwrap().remove("api_key");
    let left = t.call("PUT", "/ai/settings", Some(&s), Some(json!({ "configs": [first], "active": CONFIG }))).await;
    assert_eq!(ends(&left.body), [json!("1234")]);
}

#[tokio::test]
async fn jobs_are_organized_with_the_config_in_use() {
    let (t, fake) = server();
    let s = t.admin().await;
    let other = |key: Option<&str>| {
        let mut c = json!({ "id": OTHER, "provider": "custom", "base_url": "https://x.test/v1", "model": "big", "thinking": "off" });
        if let Some(key) = key {
            c["api_key"] = key.into();
        }
        c
    };
    let put = json!({ "configs": [one(config()), other(Some("sk-other"))], "active": OTHER });
    assert_eq!(t.call("PUT", "/ai/settings", Some(&s), Some(put)).await.status, StatusCode::OK);
    let organize = async |text: &str| {
        fake.answer(Ok(r#"{"tasks": [{"title": "甲"}]}"#));
        t.mutate(&s, json!([create(&id(), text, None)])).await;
        until(&t, &s, |s| s["ai_jobs"].as_array().unwrap().is_empty()).await;
    };
    organize("甲").await;
    // The other put in use, without the keys given: those kept go on.
    let mine =
        json!({ "id": CONFIG, "provider": "deepseek", "base_url": "https://api.deepseek.com", "model": "model-a", "thinking": "off" });
    let put = json!({ "configs": [mine, other(None)], "active": CONFIG });
    assert_eq!(t.call("PUT", "/ai/settings", Some(&s), Some(put)).await.status, StatusCode::OK);
    organize("乙").await;
    assert_eq!(fake.asked().iter().map(|(key, _)| key.as_str()).collect::<Vec<_>>(), ["sk-other", "sk-test-1234"]);
}

#[tokio::test]
async fn jobs_go_with_their_folder_and_are_each_users_own() {
    let t = TestApp::new();
    let alice = t.admin().await;
    let bob = t.user(&alice, "bob").await;
    t.ok(&alice, "mkdir", json!({ "path": "/读书" })).await;
    let folder = t.snapshot(&alice).await["folders"][0]["id"].as_str().unwrap().to_owned();
    let job = id();
    t.mutate(&alice, json!([create(&job, "读完第三章", Some(&folder))])).await;

    assert_eq!(t.mutate(&bob, json!([{ "op": "ai_job.delete", "id": job }])).await.status, StatusCode::NOT_FOUND);
    assert_eq!(t.mutate(&bob, json!([create(&id(), "x", Some(&folder))])).await.status, StatusCode::NOT_FOUND);
    assert!(t.snapshot(&bob).await["ai_jobs"].as_array().unwrap().is_empty());
    let mut blank = create(&id(), "  ", None);
    blank["kind"] = "tidy".into();
    assert_eq!(t.mutate(&alice, json!([blank])).await.body["message"], "要求不能为空");
    assert_eq!(t.mutate(&alice, json!([{ "op": "ai_job.retry", "id": job }])).await.body["message"], "这条请求已在等待整理");

    let delete = id();
    t.call("POST", "/mutations", Some(&alice), Some(json!({ "id": delete, "ops": [{ "op": "folder.delete", "id": folder }] }))).await;
    assert!(t.snapshot(&alice).await["ai_jobs"].as_array().unwrap().is_empty());
    t.mutate(&alice, json!([{ "op": "undo", "mutation": delete }])).await;
    assert_eq!(job_state(&t.snapshot(&alice).await, &job).unwrap().0, "waiting");
}

#[tokio::test]
async fn agents_see_the_jobs_and_how_they_stand() {
    let t = TestApp::new();
    let s = t.admin().await;
    assert_eq!(t.ok(&s, "jobs", json!({})).await["text"], "没有 AI 整理请求。");
    t.ok(&s, "mkdir", json!({ "path": "/读书" })).await;
    let folder = t.snapshot(&s).await["folders"][0]["id"].as_str().unwrap().to_owned();
    let job = id();
    t.mutate(&s, json!([create(&job, "读完第三章，然后写一篇读书笔记\n第二行", Some(&folder))])).await;
    let jobs = t.ok(&s, "jobs", json!({})).await;
    assert_eq!(jobs["text"], "“读完第三章，然后写一篇读书笔记…” · /读书 · 等待整理 · 刚刚");
    assert_eq!(jobs["data"][0]["state"], "waiting");
    assert_eq!(jobs["data"][0]["id"], job.as_str());
    assert_eq!(jobs["data"][0].get("error"), None);
    let list = t.ok(&s, "list", json!({ "folder": "/读书" })).await;
    assert_eq!(list["text"], "/读书\n  AI 整理：等待 1（用 jobs 查看）");
    assert_eq!(list["data"]["jobs"], json!({ "waiting": 1 }));
    assert_eq!(t.ok(&s, "list", json!({})).await["data"].get("jobs"), None, "only the folder's own");
    let log = t.ok(&s, "log", json!({})).await;
    assert!(log["text"].as_str().unwrap().contains("提交 AI 整理 “读完第三章，然后写一篇读书笔记…”"), "{}", log["text"]);
}

#[tokio::test]
async fn an_answer_too_big_for_one_change_fails() {
    let (t, fake) = server();
    let s = t.admin().await;
    t.call("PUT", "/ai/settings", Some(&s), Some(settings(config()))).await;
    let tasks: Vec<Value> = (0..1000).map(|i| json!({ "title": format!("第 {i} 项") })).collect();
    fake.answer(Ok(&json!({ "tasks": tasks }).to_string()));
    let job = id();
    t.mutate(&s, json!([create(&job, "很多事", None)])).await;
    let snap = until(&t, &s, |s| job_state(s, &job).is_some_and(|(state, _)| state == "failed")).await;
    assert_eq!(job_state(&snap, &job).unwrap().1, "每次最多 1000 个操作，本次有 1001 个");
    assert!(titles(&snap).is_empty());
}

#[tokio::test]
async fn the_tasks_the_model_saw_are_kept_to_when_their_numbers_change_meanwhile() {
    let (t, fake) = server();
    let alice = t.admin().await;
    let bob = t.user(&alice, "bob").await;
    t.call("PUT", "/ai/settings", Some(&bob), Some(settings(config()))).await;
    // Alice's #1 in the folder she shares with Bob, and Bob's #1 in a folder of his own.
    t.ok(&alice, "add", json!({ "title": "无关", "folder": "/装修" })).await;
    t.ok(&alice, "share", json!({ "folder": "/装修", "users": ["bob"] })).await;
    t.ok(&bob, "add", json!({ "title": "量尺寸", "folder": "/灯具" })).await;
    let lamps = t.snapshot(&bob).await["folders"].as_array().unwrap().iter().find(|f| f["name"] == "灯具").unwrap()["id"].clone();
    let release = fake.hold();
    fake.answer(Ok(r#"{"tasks": [{"title": "买灯", "after": [1]}]}"#));
    let job = id();
    t.mutate(&bob, json!([create(&job, "量好尺寸再买灯", lamps.as_str())])).await;
    until(&t, &bob, |s| job_state(s, &job).is_some_and(|(state, _)| state == "running")).await;
    // Bob's #1 becomes Alice's #2 while the model answers.
    t.ok(&bob, "move", json!({ "folders": ["/灯具"], "to": "@alice/装修" })).await;
    release.send(()).unwrap();
    let snap = until(&t, &bob, |s| job_state(s, &job).is_none()).await;
    let id_of = |title: &str| snap["tasks"].as_array().unwrap().iter().find(|t| t["title"] == title).unwrap()["id"].clone();
    assert_eq!(
        snap["dependencies"].as_array().unwrap().iter().map(|d| (d["before"].clone(), d["after"].clone())).collect::<Vec<_>>(),
        [(id_of("量尺寸"), id_of("买灯"))]
    );
}

#[tokio::test]
async fn a_job_is_given_the_users_own_notes_from_the_root_down_to_its_folder() {
    let (t, fake) = server();
    let s = t.admin().await;
    t.ok(&s, "mkdir", json!({ "path": "/工作/官网" })).await;
    t.ok(&s, "mkdir", json!({ "path": "/生活" })).await;
    let snap = t.snapshot(&s).await;
    let folder = |name: &str| snap["folders"].as_array().unwrap().iter().find(|f| f["name"] == name).unwrap()["id"].clone();
    let note = |folder: Value, text: &str| json!({ "folder_id": folder, "text": text });
    for (f, text) in
        [(Value::Null, "标题简短"), (folder("工作"), "  用英文写\n"), (folder("官网"), "按页面拆开"), (folder("生活"), "不相干")]
    {
        assert_eq!(t.call("PUT", "/ai/notes", Some(&s), Some(note(f, text))).await.status, StatusCode::NO_CONTENT);
    }
    assert_eq!(t.call("PUT", "/ai/settings", Some(&s), Some(settings(config()))).await.status, StatusCode::OK);

    fake.answer(Ok(r#"{"tasks": [{"ref": "a", "title": "Write the home page"}]}"#));
    t.mutate(&s, json!([create(&id(), "写首页", folder("官网").as_str())])).await;
    until(&t, &s, |s| s["ai_jobs"].as_array().unwrap().is_empty()).await;
    let shown: Value = serde_json::from_str(&fake.asked().pop().unwrap().1).unwrap();
    let along = json!([
        { "folder": "/", "text": "标题简短" },
        { "folder": "/工作", "text": "用英文写" },
        { "folder": "/工作/官网", "text": "按页面拆开" },
    ]);
    assert_eq!(shown["notes"], along, "outermost first, trimmed, and none of other folders");

    // Each user's own: another sees none, nor writes one for a folder they don't see.
    let bob = t.user(&s, "bob").await;
    assert_eq!(t.call("GET", "/ai/notes", Some(&bob), None).await.body, json!([]));
    assert_eq!(t.call("PUT", "/ai/notes", Some(&bob), Some(note(folder("工作"), "x"))).await.status, StatusCode::NOT_FOUND);
    let long = t.call("PUT", "/ai/notes", Some(&s), Some(note(Value::Null, &"长".repeat(2001)))).await;
    assert_eq!((long.status, long.body["details"]["field"].as_str()), (StatusCode::BAD_REQUEST, Some("text")));
    let token = t.call("POST", "/tokens", Some(&s), Some(json!({ "name": "Claude Code", "scope": "write" }))).await.body;
    assert_eq!(t.call("GET", "/ai/notes", token["secret"].as_str(), None).await.status, StatusCode::FORBIDDEN);

    // A folder deleted keeps its note, listed again once that is undone; an empty one clears it.
    let listed = |body: Value| -> Vec<String> { body.as_array().unwrap().iter().map(|n| n["text"].as_str().unwrap().to_owned()).collect() };
    let deleted = id();
    t.call("POST", "/mutations", Some(&s), Some(json!({ "id": deleted, "ops": [{ "op": "folder.delete", "id": folder("生活") }] }))).await;
    assert!(!listed(t.call("GET", "/ai/notes", Some(&s), None).await.body).contains(&"不相干".to_owned()));
    t.mutate(&s, json!([{ "op": "undo", "mutation": deleted }])).await;
    assert!(listed(t.call("GET", "/ai/notes", Some(&s), None).await.body).contains(&"不相干".to_owned()));
    t.call("PUT", "/ai/notes", Some(&s), Some(note(Value::Null, " "))).await;
    assert!(!listed(t.call("GET", "/ai/notes", Some(&s), None).await.body).contains(&"标题简短".to_owned()));
}

#[tokio::test]
async fn organizing_a_completed_task_shifts_the_creation_timestamp_by_local_days() {
    let (t, fake) = server();
    let s = t.admin().await;
    t.call("PUT", "/ai/settings", Some(&s), Some(settings(config()))).await;
    fake.answer(Ok(r#"{"tasks":[{"title":"开组会","done":"2025-11-01"}]}"#));
    let job = id();
    let mut op = create(&job, "记一下昨天开了组会", None);
    op["local_time"] = "2025-11-02 09:05 星期日".into();
    assert_eq!(t.mutate(&s, json!([op])).await.status, StatusCode::OK);
    let snap =
        until(&t, &s, |s| s["ai_jobs"].as_array().unwrap().is_empty() || job_state(s, &job).is_some_and(|(state, _)| state == "failed"))
            .await;
    assert_eq!(job_state(&snap, &job), None);
    assert_eq!(snap["tasks"][0]["done_at"], 1_761_913_600_000_i64);
    assert!(snap["tasks"][0]["due"].is_null());
}

//! Tries the instructions for AI organizing, or for tidying a folder, on a set of cases with a real
//! model, and checks each answer against what its case expects. The model and its key are given in
//! the environment; how, and what is checked, in docs/ai.md#评测.
//!
//! The answers go to target/ai-eval, for reading them through.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::Engine;
use clap::Parser;
use nexttodo_core::board::{Board, Now, Snapshot};
use nexttodo_core::dag::find_path;
use nexttodo_core::model::{
    AiJob, AiPictures, AttachmentId, CompletionMark, Date, Due, Period, Remind, RemindAt, Repeat, RepeatFrom, Suggestion, TaskId, Time,
    days_in_month,
};
use nexttodo_core::ops::{MAX_OPS, Op};
use nexttodo_server::ai::llm::{Api, Config, Format, Http, Picture, Prompt, Thinking};
use nexttodo_server::ai::{organize, tidy};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Parser)]
struct Args {
    /// Files of cases, each a JSON array.
    #[arg(required = true)]
    cases: Vec<PathBuf>,
    /// Instructions to try in place of the server's.
    #[arg(long)]
    system: Option<PathBuf>,
    /// Asks each case this many times: a model answers differently each time.
    #[arg(long, default_value_t = 1)]
    repeat: usize,
    /// How many to ask at once.
    #[arg(long, default_value_t = 2)]
    jobs: usize,
    /// Only the cases whose id has one of these in it.
    #[arg(long, value_delimiter = ',', value_parser = clap::builder::NonEmptyStringValueParser::new())]
    only: Vec<String>,
    #[arg(long, env = "NEXTTODO_EVAL_URL")]
    url: String,
    #[arg(long, env = "NEXTTODO_EVAL_MODEL")]
    model: String,
    /// One of the providers in llm.rs, for how to set the thinking level and JSON mode.
    #[arg(long, env = "NEXTTODO_EVAL_PROVIDER", default_value = "custom")]
    provider: String,
    #[arg(long, env = "NEXTTODO_EVAL_THINKING", default_value = "off")]
    thinking: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RawCase {
    id: String,
    /// What it tries, for people.
    #[serde(default)]
    #[allow(dead_code, reason = "people read it, the eval does not")]
    note: String,
    /// What the server gives the model: for organizing, what `organize::chat` takes, with `day`
    /// when picked in the calendar; for tidying, what `tidy::prompt` sends, with `request`.
    input: Value,
    expect: Value,
    /// The files of the attachments the input says are sent as pictures, in its order, from the cases'
    /// directory; and what becomes of them after, as the user has it (docs/ai.md#附件).
    #[serde(default)]
    pictures: Vec<PathBuf>,
    #[serde(default)]
    ai_pictures: AiPictures,
}

struct Case {
    id: String,
    input: Value,
    expect: Kind,
    pictures: Vec<Picture>,
    kept: AiPictures,
}

enum Kind {
    Organize(Box<Expect>),
    /// The folder the input shows, and the job tidying it.
    Tidy(Box<TidyExpect>, Box<(Snapshot, AiJob)>),
}

/// What a good answer does. Whatever is left out is not checked.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Expect {
    /// How many tasks: at least, at most.
    tasks: Option<(usize, usize)>,
    /// Each in some title or description, in one of its wordings.
    #[serde(default)]
    facts: Vec<Vec<String>>,
    /// Each in some title or description, exactly as written: prompts, code, links.
    #[serde(default)]
    verbatim: Vec<String>,
    /// Nowhere: what the text took back, say.
    #[serde(default)]
    absent: Vec<String>,
    /// Whether descriptions may be written: not when the title says all there is.
    description: Option<bool>,
    /// The text is written prose already: its words may stay.
    #[serde(default)]
    written: bool,
    /// The due dates in full, as `due_text` writes them, in any order.
    due: Option<Vec<String>>,
    /// Some tasks' due dates in full, each by a word in its title, which only that one has; the others'
    /// not checked.
    #[serde(default)]
    dated: Vec<(String, String)>,
    /// The tasks due some days after their prerequisites, each by a word in its title and its
    /// `due_after` in days, `30d` or `3d 17:00`; empty for none. Each is to have a prerequisite.
    due_after: Option<Vec<(String, String)>>,
    /// The start times, in any order.
    start: Option<Vec<String>>,
    /// Completed new tasks and which day, in the fixture's UTC clock.
    #[serde(default)]
    done_on: Vec<(String, String)>,
    /// The repeated tasks, each by a word in its title, and its due date in full as `due_text` writes
    /// it; empty for none.
    repeat: Option<Vec<(String, String)>>,
    /// The open tasks made to come before the new ones, and after them.
    after: Option<Vec<i64>>,
    before: Option<Vec<i64>>,
    /// Whether the new tasks are linked to each other.
    linked: Option<bool>,
    /// Words in the titles of new tasks, in the order the tasks are to be done.
    #[serde(default)]
    order: Vec<String>,
    /// What of the text asks to change tasks there are, each by a word in it, for the edits left to
    /// tidying (docs/ai.md#添加); empty for none.
    edits: Option<Vec<String>>,
    /// The tasks with tags, each by a word in its title, and its tags in any order; empty for none.
    tags: Option<Vec<(String, Vec<String>)>>,
    /// The pictures, by `ref`, to be put under a task after, and those to be deleted.
    #[serde(default)]
    kept: Vec<String>,
    #[serde(default)]
    dropped: Vec<String>,
}

/// Spoken words, out of place in a description.
const SPOKEN: &[&str] = &[
    "我觉得",
    "我感觉",
    "我想",
    "我建议",
    "我希望",
    "我发现",
    "就是说",
    "然后就是",
    "然后呢",
    "那个",
    "嗯",
    "呃",
    "好像",
    "其实",
    "反正",
    "或者说",
    "比如说",
    "帮我记",
];
/// Runs of this many Chinese characters shared with the text count as copied. Only these: names,
/// terms and links in other scripts stay as they are anyway.
/// The user the cases' data is of: no folder in them is shared.
const ME: &str = "me";

const RUN: usize = 6;
/// Particles that end spoken sentences, when they do: before a stop or at the end.
const PARTICLES: &[&str] = &["吧", "呢", "啊", "嘛"];
/// A description made mostly of runs of the text is the text, not a rewrite of it.
const COPIED: f64 = 0.5;
/// Nor is a description made of the title's words more than the title.
const REPEATED: f64 = 0.7;
const TIMEOUT: Duration = Duration::from_secs(300);
/// Where the calls to the model run: they are async, and the cases run on threads of their own.
static RUNTIME: LazyLock<tokio::runtime::Runtime> =
    LazyLock::new(|| tokio::runtime::Builder::new_multi_thread().enable_all().build().expect("a runtime"));

/// What a good tidying suggests. Whatever is left out is not checked.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TidyExpect {
    /// What may be done at all, of `title`, `description`, `start`, `due`, `done`, `reopen`, `folder`,
    /// `tags`, `after`, `unlink`, `delete`, `create`, `order` and `style`.
    allowed: Option<Vec<String>>,
    /// The tasks deleted, done and opened again: exactly these.
    deleted: Option<Vec<i64>>,
    /// How many are deleted, whichever they are.
    deletes: Option<usize>,
    done: Option<Vec<i64>>,
    #[serde(default)]
    done_on: Vec<(i64, String)>,
    #[serde(default)]
    new_done_on: Vec<(String, String)>,
    reopened: Option<Vec<i64>>,
    /// Tasks moved, and where to.
    moved: Option<Vec<(i64, String)>>,
    /// The due dates changed, exactly these, as `due_text` writes them; empty for one cleared.
    due: Option<Vec<(i64, String)>>,
    /// The start dates changed, exactly these, `2026-11-13` or `2026-11-13 09:00`; empty for one cleared.
    start: Option<Vec<(i64, String)>>,
    /// New tasks' due dates, a word in the title for each.
    #[serde(default)]
    new_due: Vec<(String, String)>,
    /// The tasks whose tags change, exactly these, with all they have then, in any order.
    tags: Option<Vec<(i64, Vec<String>)>>,
    /// New tasks with tags, exactly these, a word in the title for each.
    new_tags: Option<Vec<(String, Vec<String>)>>,
    /// Tasks before others once everything is taken, through others maybe, and not; and tasks no
    /// longer right before others. A task is given by its number, or by a word in its title then.
    #[serde(default)]
    linked: Vec<(Who, Who)>,
    #[serde(default)]
    not_linked: Vec<(Who, Who)>,
    #[serde(default)]
    unlinked: Vec<(i64, i64)>,
    /// How many new tasks: at least, at most.
    created: Option<(usize, usize)>,
    /// Tasks nothing is suggested for.
    #[serde(default)]
    untouched: Vec<i64>,
    /// Each in some title or description once everything is taken, in one of its wordings.
    #[serde(default)]
    facts: Vec<Vec<String>>,
    #[serde(default)]
    verbatim: Vec<String>,
    #[serde(default)]
    absent: Vec<String>,
    /// Tasks in the order a reordering is to put them.
    #[serde(default)]
    order: Vec<i64>,
    /// Folders given a colour or an icon, exactly these: `[path, colours, icons]`.
    styled: Option<Vec<(String, Looks, Looks)>>,
    /// Folders whose colours are all different once everything is taken.
    #[serde(default)]
    apart: Vec<String>,
}

/// The colours or icons a folder may get, `"*"` for any, `"default"` for back to that; `null` for left
/// as it is.
type Looks = Option<Vec<String>>;

#[derive(Deserialize)]
#[serde(untagged)]
enum Who {
    Number(i64),
    Words(String),
}

struct Outcome {
    case: usize,
    run: usize,
    answer: String,
    problems: Vec<String>,
    facts: (usize, usize),
    seconds: f64,
}

fn main() -> anyhow::Result<()> {
    let args = Args::parse();
    let key = std::env::var("NEXTTODO_EVAL_KEY").map_err(|_| anyhow::anyhow!("缺少环境变量 NEXTTODO_EVAL_KEY"))?;
    let thinking = Thinking::parse(&args.thinking).ok_or_else(|| anyhow::anyhow!("思考程度是 off、low 或 high"))?;
    let config = Config {
        provider: args.provider,
        base_url: args.url,
        model: args.model,
        thinking,
        vision: false,
        format: Format::Chat,
        api_key: key,
    };
    config.check().map_err(anyhow::Error::msg)?;
    let system = args.system.as_ref().map(std::fs::read_to_string).transpose()?;
    let mut cases = Vec::new();
    for path in &args.cases {
        let read: Vec<RawCase> =
            serde_json::from_str(&std::fs::read_to_string(path)?).map_err(|e| anyhow::anyhow!("{}：{e}", path.display()))?;
        for c in read {
            let expect = if c.input.get("request").is_some() {
                let data = tidy_data(&c.input);
                // So that the case is what the server would send.
                let sent = tidy::prompt(&data.1, data.0.clone(), ME, notes(&c.input)).0.user;
                anyhow::ensure!(sent == organize::chat("", &c.input).user, "{}：服务端发给模型的会是\n{sent}", c.id);
                Kind::Tidy(Box::new(serde_json::from_value(c.expect).map_err(|e| anyhow::anyhow!("{}：{e}", c.id))?), Box::new(data))
            } else {
                Kind::Organize(Box::new(serde_json::from_value(c.expect).map_err(|e| anyhow::anyhow!("{}：{e}", c.id))?))
            };
            let shown: Vec<&Value> = c.input["attachments"].as_array().into_iter().flatten().filter(|a| a["image"] == true).collect();
            anyhow::ensure!(shown.len() == c.pictures.len(), "{}：pictures 要和 attachments 里 image 为 true 的一一对应", c.id);
            let dir = path.parent().expect("a file's directory");
            let pictures = shown
                .iter()
                .zip(&c.pictures)
                .map(|(a, file)| {
                    let data = base64::engine::general_purpose::STANDARD.encode(std::fs::read(dir.join(file))?);
                    // As the server captions them.
                    let caption = format!("附件 {}：{}", a["ref"].as_str().unwrap_or_default(), a["name"].as_str().unwrap_or_default());
                    anyhow::Ok(Picture { caption, url: format!("data:{};base64,{data}", a["type"].as_str().unwrap_or_default()) })
                })
                .collect::<anyhow::Result<_>>()?;
            cases.push(Case { id: c.id, input: c.input, expect, pictures, kept: c.ai_pictures });
        }
    }
    cases.retain(|c| args.only.is_empty() || args.only.iter().any(|only| c.id.contains(only.as_str())));

    let work: Vec<(usize, usize)> = (0..args.repeat).flat_map(|run| (0..cases.len()).map(move |case| (case, run))).collect();
    let next = AtomicUsize::new(0);
    let outcomes = Mutex::new(Vec::new());
    std::thread::scope(|s| {
        for _ in 0..args.jobs.max(1) {
            s.spawn(|| {
                while let Some(&(case, run)) = work.get(next.fetch_add(1, Ordering::Relaxed)) {
                    let outcome = ask(&config, system.as_deref(), &cases[case], case, run);
                    outcomes.lock().unwrap().push(outcome);
                }
            });
        }
    });
    let mut outcomes = outcomes.into_inner().unwrap();
    outcomes.sort_by_key(|o| (o.case, o.run));

    let label = args.system.as_ref().and_then(|p| p.file_stem()).map_or("current".into(), |s| s.to_string_lossy().into_owned());
    let secs = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
    let dir = PathBuf::from("target/ai-eval").join(format!("{secs}-{label}"));
    std::fs::create_dir_all(&dir)?;
    let saved: Vec<Value> = outcomes
        .iter()
        .map(|o| json!({ "id": cases[o.case].id, "run": o.run, "problems": o.problems, "seconds": o.seconds, "answer": o.answer }))
        .collect();
    std::fs::write(dir.join("answers.json"), serde_json::to_string_pretty(&saved)?)?;

    for o in &outcomes {
        let mark = if o.problems.is_empty() { "✓" } else { "✗" };
        println!(
            "{mark} {}{} {}",
            cases[o.case].id,
            if args.repeat > 1 { format!("#{}", o.run + 1) } else { String::new() },
            o.problems.join("；")
        );
    }
    let passed = outcomes.iter().filter(|o| o.problems.is_empty()).count();
    let (found, facts) = outcomes.iter().fold((0, 0), |(f, t), o| (f + o.facts.0, t + o.facts.1));
    let count = |prefix: &str| outcomes.iter().filter(|o| o.problems.iter().any(|p| p.starts_with(prefix))).count();
    let seconds = outcomes.iter().map(|o| o.seconds).sum::<f64>() / outcomes.len().max(1) as f64;
    println!(
        "\n{label}：{} 次，通过 {passed}；信息 {found}/{facts}；多写描述 {}；照抄 {}；重复标题 {}；口语 {}；出错 {}；平均 {seconds:.1} 秒\n回答在 {}",
        outcomes.len(),
        count("不该有描述"),
        count("照抄"),
        count("描述重复"),
        count("口语"),
        count("出错"),
        dir.display()
    );
    let mut listed = HashSet::new();
    let failed: Vec<&str> =
        outcomes.iter().filter(|o| !o.problems.is_empty()).map(|o| cases[o.case].id.as_str()).filter(|id| listed.insert(*id)).collect();
    if !failed.is_empty() {
        println!("没过的：--only {}", failed.join(","));
    }
    Ok(())
}

/// The checks read no task's status, which is all a board's time is for, but for when a case is asked,
/// which dates said from it count from (农历八月十五).
fn board<'a>(snap: &'a Snapshot, input: &Value) -> Board<'a> {
    let mut parts = input["local_time"].as_str().expect("a case's local time").split_whitespace();
    let today = Date::try_from(parts.next().expect("a date").to_owned()).expect("a valid date");
    let time = parts.next().and_then(|t| Time::try_from(t.to_owned()).ok());
    Board::new(snap, Now { today, time }, ME)
}

fn fixture_now(local: &Now) -> i64 {
    let time = local.time.as_ref().expect("a fixture clock");
    let (h, m) = time.as_str().split_once(':').expect("HH:MM");
    (local.today.days_after(&Date::utc(0)) * 1440 + h.parse::<i64>().unwrap() * 60 + m.parse::<i64>().unwrap()) * 60_000
}

fn ask(config: &Config, system: Option<&str>, case: &Case, index: usize, run: usize) -> Outcome {
    let e = match &case.expect {
        Kind::Organize(e) => e,
        Kind::Tidy(e, data) => return ask_tidy(config, system, e, data, &case.input, index, run),
    };
    let snap = snapshot(&case.input);
    let attachments: Vec<(String, bool, AttachmentId)> = case.input["attachments"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|a| (a["ref"].as_str().unwrap_or_default().to_owned(), a["image"] == true, AttachmentId(uuid::Uuid::now_v7())))
        .collect();
    let shown = organize::Shown {
        tasks: snap.tasks.iter().map(|t| (t.number, t.id)).collect(),
        attachments: attachments.iter().map(|a| a.2).collect(),
        pictures: attachments.iter().filter(|a| a.1).map(|a| a.2).collect(),
        kept: case.kept,
    };
    let mut prompt = organize::chat(system.unwrap_or(organize::SYSTEM), &case.input);
    if case.kept == AiPictures::Auto && !case.pictures.is_empty() {
        prompt = organize::judging(prompt);
    }
    prompt.pictures = case.pictures.clone();
    let (answer, seconds) = chat(config, &prompt);
    let facts = e.facts.len();
    let mut pictures_wrong: Vec<String> = Vec::new();
    let (answer, checked) = match answer {
        Err(e) => (String::new(), Err(format!("出错：{e}"))),
        Ok(text) => {
            // As the server adds them: what it refuses fails the job.
            let planned = organize::parse(&text, &shown)
                .and_then(|answer| {
                    if answer.tasks.is_empty() {
                        return Ok(Vec::new());
                    }
                    let b = board(&snap, &case.input);
                    let plan = organize::plan(&b, snap.folders.first().map(|f| f.id), &answer.tasks, &shown, fixture_now(b.now()), None)
                        .map_err(|e| e.describe())?;
                    let held = |r: &String| attachments.iter().find(|a| &a.0 == r).and_then(|a| plan.holder(a.2, &shown));
                    pictures_wrong = e
                        .kept
                        .iter()
                        .filter(|r| held(r).is_none())
                        .map(|r| format!("附件 {r} 没留下"))
                        .chain(e.dropped.iter().filter(|r| held(r).is_some()).map(|r| format!("附件 {r} 没删掉")))
                        .collect();
                    Ok(plan.ops)
                })
                .and_then(|ops| accepted(&snap, &ops).map(|()| ops));
            let checked = match planned {
                Err(e) => Err(format!("出错：{e}")),
                Ok(ops) => Ok(check(e, &case.input, &serde_json::from_str(organize::unwrap(&text)).expect("parsed above"), &snap, &ops)),
            };
            (text, checked)
        }
    };
    let (mut problems, facts) = match checked {
        Ok((problems, found)) => (problems, (found, facts)),
        Err(e) => (vec![e], (0, facts)),
    };
    problems.extend(pictures_wrong);
    Outcome { case: index, run, answer, problems, facts, seconds }
}

/// The model's answer to `prompt`, and how many seconds it took. Turned away for asking too often,
/// or by a provider down for a moment, it asks again a while later: a set of cases asks many times
/// in a row, for minutes.
fn chat(config: &Config, prompt: &Prompt) -> (Result<String, String>, f64) {
    let mut waits = [20, 40, 60].into_iter();
    loop {
        let start = Instant::now();
        // As in local mode, where any address is called: a proxy here may give every name one of its own.
        let answer = RUNTIME.block_on(Http { public_only: false }.chat(config.clone(), prompt.clone(), true, TIMEOUT));
        if let Err(f) = &answer
            && f.status.is_some_and(|s| s == 429 || s >= 500)
            && let Some(wait) = waits.next()
        {
            std::thread::sleep(Duration::from_secs(wait));
            continue;
        }
        return (answer.map(|r| r.text).map_err(|f| f.message), start.elapsed().as_secs_f64());
    }
}

/// The case's folder as the server keeps it: its open tasks, and their dependencies. With `people`, a
/// folder the user shares with them, as the root cannot be shared; otherwise the root.
fn snapshot(input: &Value) -> Snapshot {
    let id = |n: i64| format!("00000000-0000-7000-8000-{n:012}");
    let people: Vec<&Value> = input["people"].as_array().into_iter().flatten().collect();
    let user = |p: &Value| if p["me"] == true { ME.to_owned() } else { format!("user-{}", p["username"].as_str().expect("usernames")) };
    let folder = (!people.is_empty()).then_some("00000000-0000-7000-9000-000000000001");
    let folders: Vec<Value> = folder
        .iter()
        .map(|f| json!({ "id": f, "parent_id": null, "name": "共享", "sort_key": "a0", "created_at": 0, "updated_at": 0 }))
        .collect();
    let members: Vec<String> = people.iter().map(|p| user(p)).filter(|u| u != ME).collect();
    let shares: Vec<Value> = folder.iter().map(|f| json!({ "folder_id": f, "owner": ME, "members": members, "viewers": [] })).collect();
    let persons: Vec<Value> =
        people.iter().map(|p| json!({ "id": user(p), "username": p["username"], "display_name": p["name"] })).collect();
    let open: Vec<&Value> = input["open_tasks"].as_array().into_iter().flatten().collect();
    let tasks: Vec<Value> = open
        .iter()
        .map(|t| {
            let n = t["number"].as_i64().expect("open tasks have numbers");
            json!({ "id": id(n), "number": n, "folder_id": folder, "title": t["title"], "description": "", "done_at": null, "due": null,
                "sort_key": "a0", "assignees": [], "created_at": 0, "updated_at": 0, "created_by": ME, "updated_by": ME, "created_via": null, "updated_via": null })
        })
        .collect();
    let dependencies: Vec<Value> = open
        .iter()
        .flat_map(|t| t["after"].as_array().into_iter().flatten().map(|b| json!({ "before": id(b.as_i64().unwrap_or_default()), "after": id(t["number"].as_i64().unwrap_or_default()), "created_at": 0 })))
        .collect();
    serde_json::from_value(
        json!({ "folders": folders, "tasks": tasks, "dependencies": dependencies, "ai_jobs": [], "shares": shares, "people": persons }),
    )
    .expect("a snapshot")
}

/// Refuses what the server refuses when it adds the tasks: more operations than a change holds, with
/// the job's deletion; a dependency that closes a cycle, as they are added one by one.
fn accepted(snap: &Snapshot, ops: &[Op]) -> Result<(), String> {
    if ops.len() + 1 > MAX_OPS {
        return Err(format!("每次最多 {MAX_OPS} 个操作，本次有 {} 个", ops.len() + 1));
    }
    let mut edges: Vec<(TaskId, TaskId)> = snap.dependencies.iter().map(|d| (d.before, d.after)).collect();
    for op in ops {
        if let Op::DepAdd { before, after } = op {
            if before == after || find_path(&edges, *after, *before).is_some() {
                return Err("先后关系成环".into());
            }
            edges.push((*before, *after));
        }
    }
    Ok(())
}

/// What is wrong with the answer `v`, which the server would add as `ops`, and how many of the
/// facts it keeps.
fn check(e: &Expect, input: &Value, v: &Value, snap: &Snapshot, ops: &[Op]) -> (Vec<String>, usize) {
    let tasks: Vec<&Value> = v["tasks"].as_array().into_iter().flatten().collect();
    let field = |t: &Value, k: &str| t[k].as_str().map(str::trim).unwrap_or_default().to_owned();
    // With the dates: a fact may be kept there, "三个月以后复查" as a due date.
    let all: String = tasks.iter().map(|t| ["title", "description", "due", "start"].map(|k| field(t, k) + "\n").concat()).collect();
    let flat = squash(&all);
    let mut problems = Vec::new();

    if let Some((least, most)) = e.tasks
        && !(least..=most).contains(&tasks.len())
    {
        problems.push(format!("条数 {}，应为 {least}–{most}", tasks.len()));
    }
    if let Some(words) = &e.edits {
        let edits: Vec<&str> = v["edits"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        if words.is_empty() && !edits.is_empty() {
            problems.push(format!("不该摘出要修改的：{}", edits.join("；")));
        }
        for w in words.iter().filter(|w| !edits.iter().any(|e| e.contains(w.as_str()))) {
            problems.push(format!("没有摘出要修改的：{w}"));
        }
    }
    let missing: Vec<&str> =
        e.facts.iter().filter(|alts| !alts.iter().any(|a| flat.contains(&squash(a)))).map(|alts| alts[0].as_str()).collect();
    if !missing.is_empty() {
        problems.push(format!("缺少：{}", missing.join("、")));
    }
    for s in e.verbatim.iter().filter(|s| !all.contains(s.as_str())) {
        problems.push(format!("没有原样保留：{s}"));
    }
    for s in e.absent.iter().filter(|s| flat.contains(&squash(s))) {
        problems.push(format!("不该出现：{s}"));
    }

    let text = input["text"].as_str().unwrap_or_default();
    for t in &tasks {
        let description = field(t, "description");
        if description.is_empty() {
            continue;
        }
        if e.description == Some(false) {
            problems.push(format!("不该有描述：{description}"));
            continue;
        }
        let prose = prose(&description, &e.verbatim);
        if let Some(p) = spoken(&prose) {
            problems.push(p);
        }
        let share = copied(&prose, &prose_of_text(text, &e.verbatim), RUN);
        if !e.written && share >= COPIED && prose.chars().count() >= 2 * RUN {
            problems.push(format!("照抄原话 {:.0}%：{}", share * 100.0, field(t, "title")));
        }
        if copied(&prose, &field(t, "title"), 3) >= REPEATED {
            problems.push(format!("描述重复标题：{description}"));
        }
    }

    for (word, want) in &e.done_on {
        let got: Vec<_> = ops
            .iter()
            .filter_map(|op| match op {
                Op::TaskCreate { title, done: true, done_at: Some(at), .. } if squash(title.as_str()).contains(&squash(word)) => {
                    Some(Date::utc(*at).as_str().to_owned())
                }
                _ => None,
            })
            .collect();
        if got != [want.clone()] {
            problems.push(format!("{word} 的完成时间 {got:?}，应为 {want}"));
        }
    }
    if let Some(want) = &e.due {
        let got: Vec<String> = sorted(ops.iter().filter_map(|op| match op {
            Op::TaskCreate { due, remind_at, .. } if due.is_some() || !remind_at.is_empty() => {
                Some(format!("{}{}", due_text(due.as_ref()), more_text(None, &[], remind_at)).trim().to_owned())
            }
            _ => None,
        }));
        if got != sorted(want.iter().cloned()) {
            problems.push(format!("截止时间 {got:?}，应为 {want:?}"));
        }
    }
    for (word, want) in &e.dated {
        // Of the one task with the word, not the first of several.
        let got: Vec<String> = ops
            .iter()
            .filter_map(|op| match op {
                Op::TaskCreate { title, due, .. } if squash(title.as_str()).contains(&squash(word)) => Some(due_text(due.as_ref())),
                _ => None,
            })
            .collect();
        if got != [want.as_str()] {
            problems.push(format!("标题里有“{word}”的事项截止时间 {got:?}，应为一项 {want:?}"));
        }
    }
    if let Some(want) = &e.start {
        let got: Vec<String> = sorted(ops.iter().filter_map(|op| match op {
            Op::TaskCreate { start: Some(date), start_time, start_reminders, .. } => {
                let time = start_time.as_ref().map_or(String::new(), |t| format!(" {}", t.as_str()));
                Some(format!("{}{time}{}", date.as_str(), more_text(start_time.as_ref(), start_reminders, &[])))
            }
            _ => None,
        }));
        if got != sorted(want.iter().cloned()) {
            problems.push(format!("开始时间 {got:?}，应为 {want:?}"));
        }
    }
    if let Some(want) = &e.repeat {
        // As the server takes them, so that `1w:5,1` is `1w:1,5`.
        let got: Vec<(String, String)> = ops
            .iter()
            .filter_map(|op| match op {
                Op::TaskCreate { title, due: Some(d), .. } if d.repeat.is_some() => Some((squash(title.as_str()), due_text(Some(d)))),
                _ => None,
            })
            .collect();
        let right = got.len() == want.len()
            && want.iter().all(|(word, due)| got.iter().any(|(title, r)| title.contains(&squash(word)) && r == due));
        if !right {
            problems.push(format!("重复 {got:?}，应为 {want:?}"));
        }
    }
    if let Some(want) = &e.tags {
        let got: Vec<(String, Vec<&str>)> = ops
            .iter()
            .filter_map(|op| match op {
                Op::TaskCreate { title, tags, .. } if !tags.is_empty() => {
                    Some((squash(title.as_str()), tags.iter().map(|t| t.as_str()).collect()))
                }
                _ => None,
            })
            .collect();
        let same = |got: &[&str], want: &[String]| got.len() == want.len() && want.iter().all(|w| got.contains(&w.as_str()));
        let right = got.len() == want.len()
            && want.iter().all(|(word, tags)| got.iter().any(|(title, g)| title.contains(&squash(word)) && same(g, tags)));
        if !right {
            problems.push(format!("标签 {got:?}，应为 {want:?}"));
        }
    }
    // The dependencies as added: an open task is known by its number, a new one by its title.
    let created: Vec<(TaskId, String)> = ops
        .iter()
        .filter_map(|op| match op {
            Op::TaskCreate { id, title, .. } => Some((*id, squash(title.as_str()))),
            _ => None,
        })
        .collect();
    let edges: Vec<(TaskId, TaskId)> = ops
        .iter()
        .filter_map(|op| match op {
            Op::DepAdd { before, after } => Some((*before, *after)),
            _ => None,
        })
        .collect();
    let new = |id: &TaskId| created.iter().any(|(c, _)| c == id);
    let number = |id: &TaskId| snap.tasks.iter().find(|t| t.id == *id).map(|t| t.number);
    let after: BTreeSet<i64> = edges.iter().filter(|(_, a)| new(a)).filter_map(|(b, _)| number(b)).collect();
    let before: BTreeSet<i64> = edges.iter().filter(|(b, _)| new(b)).filter_map(|(_, a)| number(a)).collect();
    for (key, want, got) in [("after", &e.after, after), ("before", &e.before, before)] {
        if let Some(want) = want
            && got != want.iter().copied().collect()
        {
            problems.push(format!("{key} {got:?}，应为 {want:?}"));
        }
    }
    if let Some(want) = e.linked
        && edges.iter().any(|(b, a)| new(b) && new(a)) != want
    {
        problems.push(if want { "新事项之间没有连上先后".into() } else { "新事项之间不该连先后".into() });
    }
    if let Some(want) = &e.due_after {
        // As the server takes them, so that `1w` is `7d`.
        let got: Vec<(String, String)> = ops
            .iter()
            .filter_map(|op| match op {
                Op::TaskCreate { title, due_after: Some(a), .. } => {
                    let time = a.at.as_ref().map_or(String::new(), |at| format!(" {}", at.time.as_str()));
                    Some((squash(title.as_str()), format!("{}d{time}", a.days)))
                }
                _ => None,
            })
            .collect();
        let right = got.len() == want.len()
            && want.iter().all(|(word, days)| got.iter().any(|(title, d)| title.contains(&squash(word)) && d == days));
        if !right {
            problems.push(format!("前置完成后 {got:?}，应为 {want:?}"));
        }
        let alone = ops.iter().filter_map(|op| match op {
            Op::TaskCreate { id, title, due_after: Some(_), .. } if !edges.iter().any(|(_, a)| a == id) => Some(title.as_str()),
            _ => None,
        });
        for title in alone {
            problems.push(format!("“{title}”写了 due_after，却没有前置"));
        }
    }
    let titled = |word: &str| created.iter().find(|(_, t)| t.contains(&squash(word))).map(|(id, _)| *id);
    for pair in e.order.windows(2) {
        match (titled(&pair[0]), titled(&pair[1])) {
            (Some(a), Some(b)) if a == b || find_path(&edges, a, b).is_some() => {}
            (Some(_), Some(_)) => problems.push(format!("“{}”没有排在“{}”之后", pair[1], pair[0])),
            _ => problems.push(format!("标题里找不到“{}”或“{}”", pair[0], pair[1])),
        }
    }
    let found = e.facts.len() - missing.len();
    (problems, found)
}

/// A due date in full, for comparing: `2026-12-01 09:00 !1440 ~1m`, each reminder after a `!` and the
/// repeat after `~` as the model writes it (`1w:1,3,5` on some days), `/done` when counted from the day
/// it is done, `..2026-12-19` when it ends; empty for none. Written one way whichever way it was put: a
/// reminder in minutes before the due time, by the day (`!1d20:00`) only on a date alone; a repeat on
/// the due date's own weekday or day of the month alone without it, where that comes to the same.
fn due_text(d: Option<&Due>) -> String {
    let Some(d) = d else { return String::new() };
    let mut s = d.date.as_str().to_owned();
    if let Some(at) = &d.at {
        s += &format!(" {}", at.time.as_str());
    }
    for r in d.reminders() {
        s += &format!(" !{}", before_text(&r, d.at.as_ref().map(|at| &at.time)));
    }
    if let Some(r) = &d.repeat {
        let monday = Date::try_from("2026-11-23".to_owned()).expect("a Monday");
        let weekday = u8::try_from(d.date.days_after(&monday).rem_euclid(7) + 1).expect("1 to 7");
        let date = d.date.as_str();
        let (y, m): (u32, u32) = (date[0..4].parse().expect("a year"), date[5..7].parse().expect("a month"));
        let day: u8 = date[8..10].parse().expect("a day");
        // Its own weekday or day of the month alone, counted from the due date, falls on the dates
        // none would. Not from the 28th to the 30th: `1m` keeps to the month's ends once it is at one.
        let plain = match r.period {
            Period::Week(Some(days)) if r.from == RepeatFrom::Due && Vec::from(days) == [weekday] => Some(Period::Week(None)),
            Period::Month(Some(days))
                if r.from == RepeatFrom::Due
                    && (Vec::from(days) == [day] && day <= 27 || Vec::from(days) == [31] && u32::from(day) == days_in_month(y, m)) =>
            {
                Some(Period::Month(None))
            }
            _ => None,
        };
        let r = &Repeat { period: plain.unwrap_or(r.period), ..r.clone() };
        s += &format!(" ~{}{}", tidy::repeat_text(r), if r.from == RepeatFrom::Done { "/done" } else { "" });
        if let Some(until) = &r.until {
            s += &format!("..{}", until.as_str());
        }
    }
    s
}

/// How long before a time a reminder is, for comparing: in minutes, `1440`, but by the day,
/// `1d20:00`, on a date alone.
fn before_text(r: &Remind, time: Option<&Time>) -> String {
    let minutes = |t: &Time| {
        let (h, m) = t.as_str().split_once(':').expect("HH:MM");
        h.parse::<i64>().expect("hours") * 60 + m.parse::<i64>().expect("minutes")
    };
    match (r, time) {
        (Remind::Before(b), _) => b.before.to_string(),
        (Remind::On(o), Some(at)) => (i64::from(o.days) * 1440 + minutes(at) - minutes(&o.time)).to_string(),
        (Remind::On(o), None) => format!("{}d{}", o.days, o.time.as_str()),
    }
}

/// The reminders by the start and at times of their own, after a due's or a start's for comparing:
/// ` s!30` as `before_text` has it from the start, ` @2026-12-15 10:00`.
fn more_text(start_time: Option<&Time>, by_start: &[Remind], at: &[RemindAt]) -> String {
    let by_start = by_start.iter().map(|r| format!(" s!{}", before_text(r, start_time)));
    by_start.chain(at.iter().map(|r| format!(" @{} {}", r.date.as_str(), r.time.as_str()))).collect()
}

/// The spoken words in `prose`, if any.
fn spoken(prose: &str) -> Option<String> {
    let ends = |i: usize| prose[i..].chars().nth(1).is_none_or(|c| "，。！？；、,.!?;…~\n".contains(c));
    let fillers: Vec<&str> = SPOKEN
        .iter()
        .copied()
        .filter(|w| prose.contains(w))
        .chain(PARTICLES.iter().copied().filter(|p| prose.match_indices(p).any(|(i, _)| ends(i))))
        .collect();
    (!fillers.is_empty()).then(|| format!("口语：{}", fillers.join("、")))
}

fn sorted<T: Ord>(items: impl Iterator<Item = T>) -> Vec<T> {
    let mut v: Vec<T> = items.collect();
    v.sort();
    v
}

/// For finding words in a text whatever the case and the spaces.
fn squash(s: &str) -> String {
    s.to_lowercase().chars().filter(|c| !c.is_whitespace()).collect()
}

/// A description without its code, inline or in blocks, and what has to be kept as written: what is
/// left is to be in the description's own words.
fn prose(description: &str, verbatim: &[String]) -> String {
    let mut out = String::new();
    for (i, part) in description.split("```").enumerate() {
        if i % 2 == 0 {
            out.extend(part.split('`').step_by(2));
        }
    }
    verbatim.iter().fold(out, |s, v| s.replace(v.as_str(), ""))
}

fn prose_of_text(text: &str, verbatim: &[String]) -> String {
    verbatim.iter().fold(text.to_owned(), |s, v| s.replace(v.as_str(), ""))
}

/// How much of `prose`, by Chinese characters, lies in runs of at least `run` it shares with `text`.
fn copied(prose: &str, text: &str, run: usize) -> f64 {
    let han = |s: &str| -> Vec<char> { s.chars().filter(|c| ('\u{4e00}'..='\u{9fff}').contains(c)).collect() };
    let (p, t) = (han(prose), han(text));
    let mut covered = vec![false; p.len()];
    for i in 0..p.len() {
        let longest = (0..t.len()).map(|j| p[i..].iter().zip(&t[j..]).take_while(|(a, b)| a == b).count()).max().unwrap_or(0);
        if longest >= run {
            covered[i..i + longest].iter_mut().for_each(|c| *c = true);
        }
    }
    covered.iter().filter(|&&c| c).count() as f64 / p.len().max(1) as f64
}

/// The data a tidying case shows: its folder and subfolders, their tasks in the order listed, in the
/// folder or, in `subfolder_tasks`, the one their `folder` says, done ones latest first, and the job. A path `@alice/装修` is
/// a folder Alice shares with the user.
fn tidy_data(input: &Value) -> (Snapshot, AiJob) {
    let id = |n: usize| format!("00000000-0000-7000-8000-{n:012}");
    let mut folders = Vec::new();
    let mut paths: HashMap<String, String> = HashMap::new();
    let list = |k: &str| input[k].as_array().cloned().unwrap_or_default();
    let mut shares = Vec::new();
    let mut folder_of = |path: &str, folders: &mut Vec<Value>, shares: &mut Vec<Value>| -> Option<String> {
        let (owner, names) = match path.strip_prefix('@') {
            Some(p) => p.split_once('/').map(|(owner, names)| (Some(owner), names)).expect("@owner/folder"),
            None => (None, path),
        };
        let mut parent: Option<String> = None;
        let mut full = owner.map_or(String::new(), |o| format!("@{o}"));
        for name in names.split('/').filter(|s| !s.is_empty()) {
            full = format!("{full}/{name}");
            let next = paths.len() + 1000;
            let f = paths.entry(full.clone()).or_insert_with(|| {
                if let (Some(owner), None) = (owner, &parent) {
                    shares.push(json!({ "folder_id": id(next), "owner": owner, "members": [ME], "viewers": [] }));
                }
                folders
                    .push(json!({ "id": id(next), "parent_id": parent, "name": name, "sort_key": "a0", "created_at": 0, "updated_at": 0 }));
                id(next)
            });
            parent = Some(f.clone());
        }
        parent
    };
    let folder = folder_of(input["folder"].as_str().expect("a folder"), &mut folders, &mut shares);
    let tasks_in = list("subfolder_tasks").into_iter().chain(list("done_tasks")).filter_map(|t| t["folder"].as_str().map(str::to_owned));
    for p in list("subfolders").iter().map(|p| p.as_str().expect("folder paths").to_owned()).chain(tasks_in) {
        folder_of(&p, &mut folders, &mut shares);
    }
    let people: Vec<Value> =
        shares.iter().map(|s| json!({ "id": s["owner"], "username": s["owner"], "display_name": s["owner"] })).collect();
    for look in list("looks") {
        let at = &paths[look["folder"].as_str().expect("looks are of folders")];
        let f = folders.iter_mut().find(|f| f["id"] == at.as_str()).expect("folders listed");
        f["color"] = look["color"].clone();
        f["icon"] = look["icon"].clone();
    }
    let task_id = |n: i64| id(n as usize);
    let mut tasks = Vec::new();
    let mut dependencies = Vec::new();
    let open: Vec<Value> = list("open_tasks").into_iter().chain(list("subfolder_tasks")).collect();
    let done = list("done_tasks");
    for (i, t) in open.iter().chain(&done).enumerate() {
        let n = t["number"].as_i64().expect("tasks have numbers");
        let task_folder = t["folder"].as_str().map_or_else(|| folder.clone(), |path| Some(paths[path].clone()));
        // As the server writes them: minutes before the due, `start 30` before the start, `2026-12-15 10:00`.
        let (mut by_due, mut by_start, mut at) = (Vec::new(), Vec::new(), Vec::new());
        let items = match &t["remind"] {
            Value::Array(all) => all.clone(),
            Value::Null => Vec::new(),
            one => vec![one.clone()],
        };
        for r in items {
            match (r.as_u64(), r.as_str()) {
                (Some(before), _) => by_due.push(json!({ "before": before })),
                (_, Some(text)) => match text.strip_prefix("start ") {
                    Some(m) => by_start.push(json!({ "before": m.parse::<u32>().expect("minutes before the start") })),
                    None => {
                        let (date, time) = text.split_once(' ').expect("a date and a time");
                        at.push(json!({ "date": date, "time": time }));
                    }
                },
                _ => panic!("reminders are numbers or text"),
            }
        }
        let reminders = (!by_due.is_empty()).then(|| json!(by_due));
        let start = t["start"].as_str().map(|s| s.split_once(' ').map_or((s, None), |(d, t)| (d, Some(t))));
        let due = t["due"].as_str().map(|d| {
            let (date, time) = d.split_once(' ').map_or((d, None), |(d, t)| (d, Some(t)));
            let repeat = t["repeat"].as_str().map(|r| {
                let (r, days) = r.split_once(':').map_or((r, None), |(r, d)| (r, Some(d)));
                let days: Option<Vec<u8>> = days.map(|d| d.split(',').map(|d| d.parse().expect("days are numbers")).collect());
                let (every, unit) = r.split_at(r.len() - 1);
                let unit = match unit {
                    "d" => "day",
                    "w" => "week",
                    _ => "month",
                };
                json!({ "every": every.parse::<u32>().expect("a number"), "unit": unit, "from": t["repeat_from"].as_str().unwrap_or("due"), "days": days, "until": t["repeat_until"] })
            });
            json!({ "date": date, "time": time, "reminders": reminders, "repeat": repeat })
        });
        let due_after = t["due_after"].as_str().map(|a| {
            let (days, time) = a.split_once(' ').map_or((a, None), |(d, t)| (d, Some(t)));
            let days: u16 = days.strip_suffix('d').and_then(|d| d.parse().ok()).expect("due_after as 30d");
            json!({ "days": days, "time": time, "reminders": reminders })
        });
        let [due, due_after] = [due, due_after].map(|d| {
            d.map(|mut d| {
                d.as_object_mut().unwrap().retain(|_, v| !v.is_null());
                d
            })
        });
        tasks.push(json!({
            "id": task_id(n), "number": n, "folder_id": task_folder, "title": t["title"], "description": t["description"].as_str().unwrap_or_default(),
            // Listed latest first.
            "done_at": (i >= open.len()).then(|| 10_000 - i), "due": due, "due_after": due_after, "sort_key": format!("a{i:02}1"),
            "start": start.map(|s| s.0), "start_time": start.and_then(|s| s.1), "start_reminders": by_start, "remind_at": at,
            "tags": t["tags"].as_array().cloned().unwrap_or_default(), "assignees": [], "created_at": 0, "updated_at": 0, "created_by": ME, "updated_by": ME, "created_via": null, "updated_via": null,
        }));
        for b in t["requires"].as_array().into_iter().flatten() {
            dependencies.push(json!({ "before": task_id(b.as_i64().expect("numbers")), "after": task_id(n), "created_at": 0 }));
        }
    }
    let snap = serde_json::from_value(
        json!({ "folders": folders, "tasks": tasks, "dependencies": dependencies, "ai_jobs": [], "shares": shares, "people": people }),
    )
    .expect("a snapshot");
    let job = serde_json::from_value(json!({
        "id": id(999), "folder_id": folder, "kind": "tidy", "text": input["request"], "local_time": input["local_time"],
        "state": "running", "error": null, "created_at": fixture_now(board(&snap, input).now()), "updated_at": 0,
    }))
    .expect("a job");
    (snap, job)
}

/// The notes an input gives, those along the way to its folder (docs/ai.md#说明).
fn notes(input: &Value) -> Vec<Value> {
    input["notes"].as_array().cloned().unwrap_or_default()
}

fn ask_tidy(
    config: &Config,
    system: Option<&str>,
    e: &TidyExpect,
    data: &(Snapshot, AiJob),
    input: &Value,
    index: usize,
    run: usize,
) -> Outcome {
    let (snap, job) = data;
    let (_, shown) = tidy::prompt(job, snap.clone(), ME, notes(input));
    // The input is what the server sends, as checked when it was read.
    let prompt = organize::chat(system.unwrap_or(tidy::SYSTEM), input);
    let (answer, seconds) = chat(config, &prompt);
    let facts = e.facts.len();
    let (answer, checked) = match answer {
        Err(e) => (String::new(), Err(format!("出错：{e}"))),
        Ok(text) => {
            let checked = tidy::parse(&text, &shown).map_err(|e| format!("出错：{e}")).map(|s| check_tidy(e, snap, input, &s));
            (text, checked)
        }
    };
    let (problems, facts) = match checked {
        Ok((problems, found)) => (problems, (found, facts)),
        Err(e) => (vec![e], (0, facts)),
    };
    Outcome { case: index, run, answer, problems, facts, seconds }
}

/// What is wrong with the suggestions `s` for `snap`, and how many of the facts all of them taken keep.
fn check_tidy(e: &TidyExpect, snap: &Snapshot, input: &Value, s: &[Suggestion]) -> (Vec<String>, usize) {
    let b = board(snap, input);
    let number = |id: &TaskId| b.task(*id).map(|t| t.number);
    let mut problems = Vec::new();
    for (n, want) in &e.done_on {
        let got: Vec<_> = s
            .iter()
            .filter_map(|s| match s {
                Suggestion::Edit(t) if number(&t.task) == Some(*n) => match &t.done {
                    Some(CompletionMark::Date(date)) => Some(date.as_str().to_owned()),
                    _ => None,
                },
                _ => None,
            })
            .collect();
        if got != [want.clone()] {
            problems.push(format!("#{n} 的完成时间 {got:?}，应为 {want}"));
        }
    }
    for (word, want) in &e.new_done_on {
        let got: Vec<_> = s
            .iter()
            .filter_map(|s| match s {
                Suggestion::Create(t) if squash(t.title.as_str()).contains(&squash(word)) => match &t.done {
                    Some(CompletionMark::Date(date)) => Some(date.as_str().to_owned()),
                    _ => None,
                },
                _ => None,
            })
            .collect();
        if got != [want.clone()] {
            problems.push(format!("新事项 {word} 的完成时间 {got:?}，应为 {want}"));
        }
    }
    let mut kinds = BTreeSet::new();
    let (mut deleted, mut done, mut reopened, mut moved, mut due, mut starts, mut new_due, mut touched) =
        (vec![], vec![], vec![], vec![], vec![], vec![], vec![], vec![]);
    let (mut tagged, mut new_tagged) = (vec![], vec![]);
    let mut texts: HashMap<TaskId, (String, String)> =
        snap.tasks.iter().map(|t| (t.id, (t.title.as_str().into(), t.description.as_str().into()))).collect();
    let mut edges: HashSet<(TaskId, TaskId)> = snap.dependencies.iter().map(|d| (d.before, d.after)).collect();
    let mut created = Vec::new();
    let mut rewritten = Vec::new();
    let mut order = Vec::new();
    let mut styled = Vec::new();
    for x in s {
        match x {
            Suggestion::Edit(t) => {
                let n = number(&t.task).expect("edits are of tasks there");
                touched.push(n);
                let text = texts.get_mut(&t.task).expect("tasks there have texts");
                for (kind, on) in [
                    ("title", t.title.is_some()),
                    ("description", t.description.is_some()),
                    ("start", t.start.is_some()),
                    ("due", t.due.is_some() || t.start_reminders.is_some() || t.remind_at.is_some()),
                    ("done", matches!(t.done, Some(CompletionMark::State(true) | CompletionMark::Date(_)))),
                    ("reopen", t.done == Some(CompletionMark::State(false))),
                    ("folder", t.folder.is_some()),
                    ("tags", !t.tag.is_empty() || !t.untag.is_empty()),
                    ("after", !t.after.is_empty()),
                    ("unlink", !t.unlink.is_empty()),
                ] {
                    if on {
                        kinds.insert(kind);
                    }
                }
                if let Some(x) = &t.title {
                    text.0 = x.as_str().into();
                }
                if let Some(x) = &t.description {
                    text.1 = x.as_str().into();
                    rewritten.push(x.as_str().to_owned());
                }
                let now = b.task(t.task).expect("edits are of tasks there");
                let start_time = match &t.start {
                    Some(_) => t.start_time.clone().flatten(),
                    None => now.start_time.clone(),
                };
                if let Some(start) = &t.start {
                    let time = start_time.as_ref().map_or(String::new(), |t| format!(" {}", t.as_str()));
                    starts.push((n, start.as_ref().map_or(String::new(), |d| format!("{}{time}", d.as_str()))));
                }
                if t.due.is_some() || t.start_reminders.is_some() || t.remind_at.is_some() {
                    let d = t.due.as_ref().map_or(now.due.as_ref(), Option::as_ref);
                    let by_start = t.start_reminders.as_ref().unwrap_or(&now.start_reminders);
                    let at = t.remind_at.as_ref().unwrap_or(&now.remind_at);
                    due.push((n, format!("{}{}", due_text(d), more_text(start_time.as_ref(), by_start, at)).trim().to_owned()));
                }
                match t.done {
                    Some(CompletionMark::State(true) | CompletionMark::Date(_)) => done.push(n),
                    Some(CompletionMark::State(false)) => reopened.push(n),
                    None => {}
                }
                if let Some(f) = t.folder {
                    moved.push((n, b.path(f)));
                }
                if !t.tag.is_empty() || !t.untag.is_empty() {
                    let all = now.tags.iter().chain(&t.tag).filter(|g| !t.untag.contains(g));
                    tagged.push((n, sorted(all.map(|g| g.as_str().to_owned()))));
                }
                edges.extend(t.after.iter().map(|a| (*a, t.task)));
                for u in &t.unlink {
                    edges.remove(&(*u, t.task));
                }
            }
            Suggestion::Delete(d) => {
                kinds.insert("delete");
                let n = number(&d.delete).expect("deletions are of tasks there");
                touched.push(n);
                deleted.push(n);
                texts.remove(&d.delete);
                edges.retain(|(x, y)| *x != d.delete && *y != d.delete);
            }
            Suggestion::Create(c) => {
                kinds.insert("create");
                texts.insert(c.create, (c.title.as_str().into(), c.description.as_ref().map_or("", |d| d.as_str()).into()));
                if let Some(d) = &c.description {
                    rewritten.push(d.as_str().to_owned());
                }
                created.push(c.create);
                if let Some(d) = &c.due {
                    new_due.push((c.title.as_str().to_owned(), due_text(Some(d))));
                }
                if !c.tags.is_empty() {
                    new_tagged.push((c.title.as_str().to_owned(), sorted(c.tags.iter().map(|g| g.as_str().to_owned()))));
                }
                edges.extend(c.after.iter().map(|a| (*a, c.create)).chain(c.before.iter().map(|x| (c.create, *x))));
            }
            Suggestion::Order(o) => {
                kinds.insert("order");
                order = o.order.iter().filter_map(number).collect();
                // Those that change places among themselves.
                let tidied = b.find_folder(input["folder"].as_str().expect("a folder")).expect("the folder tidied");
                let listed: Vec<i64> = b.tasks_in(tidied).iter().map(|t| t.number).filter(|n| order.contains(n)).collect();
                touched.extend(order.iter().zip(&listed).filter(|(a, b)| a != b).map(|(a, _)| *a));
            }
            Suggestion::Style(r) => {
                kinds.insert("style");
                styled.push((
                    b.path(Some(r.style)),
                    r.color.map(|c| c.map(String::from)),
                    r.icon.map(|i| i.map(|i| i.as_str().to_owned())),
                ));
            }
        }
    }

    if let Some(allowed) = &e.allowed {
        let wrong: Vec<&str> = kinds.iter().copied().filter(|k| !allowed.iter().any(|a| a == k)).collect();
        if !wrong.is_empty() {
            problems.push(format!("不该做：{}", wrong.join("、")));
        }
    }
    for (what, want, got) in [("删除", &e.deleted, &deleted), ("完成", &e.done, &done), ("重新打开", &e.reopened, &reopened)] {
        if let Some(want) = want
            && sorted(want.iter().copied()) != sorted(got.iter().copied())
        {
            problems.push(format!("{what} {got:?}，应为 {want:?}"));
        }
    }
    if let Some(n) = e.deletes
        && deleted.len() != n
    {
        problems.push(format!("删除了 {} 项，应为 {n} 项", deleted.len()));
    }
    for (what, want, got) in [("移动", &e.moved, &moved), ("截止时间", &e.due, &due), ("开始时间", &e.start, &starts)] {
        if let Some(want) = want
            && sorted(want.iter().cloned()) != sorted(got.iter().cloned())
        {
            problems.push(format!("{what} {got:?}，应为 {want:?}"));
        }
    }
    for (word, want) in &e.new_due {
        match new_due.iter().find(|(t, _)| squash(t).contains(&squash(word))) {
            Some((_, got)) if got == want => {}
            got => problems.push(format!("新事项“{word}”的截止时间 {:?}，应为 {want:?}", got.map(|g| &g.1))),
        }
    }
    if let Some(want) = &e.tags {
        let want: Vec<(i64, Vec<String>)> = want.iter().map(|(n, tags)| (*n, sorted(tags.iter().cloned()))).collect();
        if sorted(want.iter().cloned()) != sorted(tagged.iter().cloned()) {
            problems.push(format!("标签 {tagged:?}，应为 {want:?}"));
        }
    }
    if let Some(want) = &e.new_tags {
        let fits = want.len() == new_tagged.len()
            && want.iter().all(|(word, tags)| {
                new_tagged.iter().any(|(t, got)| squash(t).contains(&squash(word)) && *got == sorted(tags.iter().cloned()))
            });
        if !fits {
            problems.push(format!("新事项的标签 {new_tagged:?}，应为 {want:?}"));
        }
    }
    // The tasks a word names: those there once everything is taken with it in their titles.
    let who = |w: &Who| -> Vec<TaskId> {
        match w {
            Who::Number(n) => b.task_by_number(ME, *n).map(|t| t.id).into_iter().collect(),
            Who::Words(w) => texts.iter().filter(|(_, (t, _))| squash(t).contains(&squash(w))).map(|(id, _)| *id).collect(),
        }
    };
    let named = |w: &Who| match w {
        Who::Number(n) => format!("#{n}"),
        Who::Words(w) => format!("“{w}”"),
    };
    let edges: Vec<(TaskId, TaskId)> = edges.into_iter().collect();
    // Whether one of `x` comes before another one of `y`.
    let before = |x: &Who, y: &Who| {
        let (xs, ys) = (who(x), who(y));
        xs.iter().any(|a| ys.iter().any(|b| a != b && find_path(&edges, *a, *b).is_some()))
    };
    for (want, (x, y)) in e.linked.iter().map(|p| (true, p)).chain(e.not_linked.iter().map(|p| (false, p))) {
        if who(x).is_empty() || who(y).is_empty() {
            problems.push(format!("找不到 {} 或 {}", named(x), named(y)));
        } else if before(x, y) != want {
            problems.push(if want {
                format!("{} 没有设为 {} 的前置", named(x), named(y))
            } else {
                format!("{} 不该在 {} 之前", named(x), named(y))
            });
        }
    }
    for (x, y) in &e.unlinked {
        if matches!((b.task_by_number(ME, *x), b.task_by_number(ME, *y)), (Some(x), Some(y)) if edges.contains(&(x.id, y.id))) {
            problems.push(format!("#{x} 仍是 #{y} 的前置"));
        }
    }
    if let Some((least, most)) = e.created
        && !(least..=most).contains(&created.len())
    {
        problems.push(format!("新建 {} 项，应为 {least}–{most}", created.len()));
    }
    let busy: Vec<i64> = e.untouched.iter().copied().filter(|n| touched.contains(n)).collect();
    if !busy.is_empty() {
        problems.push(format!("不该动：{busy:?}"));
    }
    if !e.order.is_empty() {
        let got: Vec<i64> = order.iter().copied().filter(|n| e.order.contains(n)).collect();
        if got != e.order {
            problems.push(format!("顺序 {got:?}，应为 {:?}", e.order));
        }
    }
    if let Some(want) = &e.styled {
        // Whether a colour or an icon given is one of those wanted; or none given, none wanted.
        let fits = |want: &Looks, got: &Option<Option<String>>| match (want, got) {
            (None, None) => true,
            (Some(w), Some(g)) => w.iter().any(|w| g.as_ref().map_or(w == "default", |g| w == "*" || w == g)),
            _ => false,
        };
        for (path, color, icon) in &styled {
            match want.iter().find(|(p, ..)| p == path) {
                None => problems.push(format!("不该改 {path} 的颜色和图标")),
                Some((_, c, i)) => {
                    if !fits(c, color) {
                        problems.push(format!("{path} 的颜色 {color:?}，应为 {c:?}"));
                    }
                    if !fits(i, icon) {
                        problems.push(format!("{path} 的图标 {icon:?}，应为 {i:?}"));
                    }
                }
            }
        }
        for (path, ..) in want.iter().filter(|(p, ..)| !styled.iter().any(|(s, ..)| s == p)) {
            problems.push(format!("没有改 {path} 的颜色和图标"));
        }
    }
    let colors: Vec<Option<String>> = e
        .apart
        .iter()
        .map(|path| match styled.iter().find(|(p, ..)| p == path) {
            Some((_, Some(c), _)) => c.clone(),
            _ => b.folder(b.find_folder(path).flatten().expect("apart lists folders the case has")).and_then(|f| f.color).map(String::from),
        })
        .collect();
    if colors.iter().enumerate().any(|(i, c)| colors[..i].contains(c)) {
        problems.push(format!("{} 的颜色有重复：{colors:?}", e.apart.join("、")));
    }
    let all: String = texts.values().map(|(t, d)| format!("{t}\n{d}\n")).collect();
    let flat = squash(&all);
    let missing: Vec<&str> =
        e.facts.iter().filter(|alts| !alts.iter().any(|a| flat.contains(&squash(a)))).map(|alts| alts[0].as_str()).collect();
    if !missing.is_empty() {
        problems.push(format!("缺少：{}", missing.join("、")));
    }
    for v in e.verbatim.iter().filter(|v| !all.contains(v.as_str())) {
        problems.push(format!("没有原样保留：{v}"));
    }
    for a in e.absent.iter().filter(|a| flat.contains(&squash(a))) {
        problems.push(format!("不该出现：{a}"));
    }
    problems.extend(rewritten.iter().filter_map(|d| spoken(&prose(d, &e.verbatim))));
    (problems, e.facts.len() - missing.len())
}

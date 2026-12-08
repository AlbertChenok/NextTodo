//! Tools that only read.

use std::collections::{BTreeMap, HashMap, HashSet};

use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64;
use nexttodo_core::board::{Board, Status};
use nexttodo_core::calendar::{self, DoneOn};
use nexttodo_core::holidays::Holiday;
use nexttodo_core::model::{Attachment, Completion, Date, Effect, FolderId, Holder, JobState, Share, Tag, Task, TaskId, UNLOCK_WITHIN_MS};
use nexttodo_core::ops::Op;
use nexttodo_core::tags::{Query, Uses, used};
use nexttodo_core::tr;
use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use serde_json::{Value, json};
use ts_rs::TS;

use super::args::{AgendaArgs, AttachmentArgs, GraphArgs, ListArgs, LogArgs, NextArgs, NoArgs, SearchArgs, ShowArgs};
use super::log::{self, LogItem, Names};
use super::text::{self, ago, job_item, mention, status_tag, task_line, task_view, usernames};
use super::{Cx, Output, find_folder, find_task};
use crate::ai::usage::{self, UsageArgs};
use crate::attachments::showable_image;
use crate::error::ApiError;
use crate::store;

/// The largest text file `attachment` gives the content of.
const MAX_TEXT: u32 = 1024 * 1024;

/// How many tasks a list shows, unless told otherwise.
const LIMIT: u32 = 50;

/// How many tasks a list shows: `limit`, or 50.
fn limit(limit: Option<u32>) -> Result<usize, ApiError> {
    match limit.unwrap_or(LIMIT) {
        n @ 1..=500 => Ok(n as usize),
        _ => Err(ApiError::invalid(tr!("limit 要在 1 到 500 之间"), Some("limit".into()))),
    }
}

/// Task lines, and the last one saying how many more there are when `total` is more than shown.
fn listed(mut lines: Vec<String>, shown: usize, total: usize) -> Vec<String> {
    if total > shown {
        lines.push(tr!("另有 {{count}} 项未列出，可调大 limit", count = total - shown));
    }
    lines
}

/// `工作（待办 3，可做 1）`, folder `f` by its `name` with the tasks in it and its subfolders, and the
/// counts as data.
fn counts(b: &Board, f: Option<FolderId>, name: &str) -> (String, usize, usize) {
    let tasks = b.within(f);
    let pending = tasks.iter().filter(|t| t.done_at.is_none()).count();
    let ready = tasks.iter().filter(|t| b.status(t) == Status::Ready).count();
    let said = if pending == 0 { tr!("无待办") } else { tr!("待办 {{pending}}，可做 {{ready}}", pending = pending, ready = ready) };
    (tr!("{{v1}}（{{v2}}）", v1 = name, v2 = said), pending, ready)
}

/// Who shares a folder with whom, in words and data.
fn shared(b: &Board, share: &Share) -> (String, Value) {
    let owner = usernames(b, std::slice::from_ref(&share.owner))[0];
    let (members, viewers) = (usernames(b, &share.members), usernames(b, &share.viewers));
    let listed: Vec<String> = members
        .iter()
        .map(|m| if viewers.contains(m) { tr!("{{v1}}（{{v2}}）", v1 = m, v2 = tr!("只能看")) } else { m.to_string() })
        .collect();
    let said = tr!("共享人 {{owner}}，成员 {{members}}", owner = owner, members = listed.join(&tr!("、")));
    (said, json!({ "owner": owner, "members": members, "viewers": viewers }))
}

pub fn tree(c: &Connection, cx: &Cx, _: NoArgs) -> Result<Output, ApiError> {
    let snap = store::snapshot(c, cx.user)?;
    let b = Board::new(&snap, cx.local.clone(), cx.user);
    let (mut lines, mut data) = (Vec::new(), Vec::new());
    for f in b.folder_tree() {
        let folder = f.and_then(|id| b.folder(id));
        let name = folder.map_or("/", |f| f.name.as_str());
        let depth = std::iter::successors(f, |id| b.folder(*id).and_then(|f| f.parent_id)).count();
        // Those shared with the user go by their path, which says whose they are.
        let foreign = b.shared_with_me().iter().any(|s| Some(s.id) == f);
        let (text, pending, ready) = counts(&b, f, &if foreign { b.path(f) } else { name.to_owned() });
        let mut v = json!({ "path": b.path(f), "name": name, "depth": depth, "pending": pending, "ready": ready });
        if let Some(color) = folder.and_then(|f| f.color) {
            v["color"] = json!(color);
        }
        if let Some(icon) = folder.and_then(|f| f.icon) {
            v["icon"] = json!(icon);
        }
        let mut line = format!("{}{text}", "  ".repeat(depth));
        if let Some(share) = b.share(f).filter(|s| Some(s.folder_id) == f) {
            let (said, share) = shared(&b, share);
            line += &format!(" · {said}");
            v["owner"] = share["owner"].clone();
            v["members"] = share["members"].clone();
            v["viewers"] = share["viewers"].clone();
        }
        lines.push(line);
        data.push(v);
    }
    Ok(Output { text: lines.join("\n"), data: data.into() })
}

pub fn list(c: &Connection, cx: &Cx, a: ListArgs) -> Result<Output, ApiError> {
    let snap = store::snapshot(c, cx.user)?;
    let b = Board::new(&snap, cx.local.clone(), cx.user);
    let f = find_folder(&b, a.folder.as_deref().unwrap_or("/"))?;
    let limit = limit(a.limit)?;
    let mut lines = vec![b.path(f)];
    let mut data = json!({ "folder": b.path(f) });
    if let Some((said, share)) = b.share(f).map(|s| shared(&b, s)) {
        lines.push(format!("  {said}"));
        data["owner"] = share["owner"].clone();
        data["members"] = share["members"].clone();
        data["viewers"] = share["viewers"].clone();
    }
    // The AI jobs here: an agent reading the folder sees that more is on its way, or failed.
    let mut jobs = serde_json::Map::new();
    let mut said = Vec::new();
    for state in [JobState::Waiting, JobState::Running, JobState::Failed, JobState::Ready] {
        match snap.ai_jobs.iter().filter(|j| j.folder_id == f && j.state == state).count() {
            0 => {}
            n => {
                jobs.insert(state.as_str().into(), n.into());
                said.push(match state {
                    JobState::Waiting => tr!("等待 {{count}}", count = n),
                    JobState::Running => tr!("整理中 {{count}}", count = n),
                    JobState::Failed => tr!("失败 {{count}}", count = n),
                    JobState::Ready => tr!("建议待确认 {{count}}", count = n),
                });
            }
        }
    }
    if !jobs.is_empty() {
        lines.push(format!("  {}", tr!("AI 整理：{{jobs}}（用 jobs 查看）", jobs = said.join(&tr!("、")))));
        data["jobs"] = jobs.into();
    }
    let mut folders = Vec::new();
    for sub in b.subfolders(f) {
        let (text, pending, ready) = counts(&b, Some(sub.id), &format!("{}/", sub.name.as_str()));
        lines.push(format!("  {text}"));
        folders.push(json!({ "path": b.path(Some(sub.id)), "name": sub.name, "pending": pending, "ready": ready }));
    }
    let mut tasks: Vec<&Task> = b.tasks_in(f).into_iter().filter(|t| a.all || t.done_at.is_none()).collect();
    let total = tasks.len();
    tasks.truncate(limit);
    lines.extend(tasks.iter().map(|t| format!("  {}", task_line(&b, t, false, true, None))));
    if lines.len() == 1 {
        lines.push(format!("  {}", tr!("（空）")));
    }
    data["folders"] = folders.into();
    data["tasks"] = tasks.iter().map(|t| task_view(&b, t)).collect();
    data["total"] = total.into();
    Ok(Output { text: listed(lines, tasks.len(), total).join("\n"), data })
}

pub fn next(c: &Connection, cx: &Cx, a: NextArgs) -> Result<Output, ApiError> {
    let limit = limit(a.limit)?;
    let snap = store::snapshot(c, cx.user)?;
    let b = Board::new(&snap, cx.local.clone(), cx.user);
    let steps = b.steps();
    let by = b.due_by();
    let mut tasks = b.next();
    // The root has the others in it, even those gone.
    let from = match a.folders.as_deref() {
        Some(paths) if !paths.iter().any(|p| b.find_folder(p) == Some(None)) => {
            paths.iter().map(|p| find_folder(&b, p)).collect::<Result<Vec<_>, _>>()?
        }
        _ => vec![None],
    };
    tasks.retain(|t| from.iter().any(|&f| b.in_next(t, f)));
    tasks.retain(|t| tagged(t, &a.tags));
    let total = tasks.len();
    tasks.truncate(limit);
    let text = if tasks.is_empty() {
        match (a.folders.is_some(), a.tags.is_empty()) {
            (true, true) => tr!("这些文件夹里暂无可做的事项。"),
            (true, false) => tr!("这些文件夹里暂无带这些标签的可做事项。"),
            (false, false) => tr!("暂无带这些标签的可做事项。"),
            (false, true) => tr!("暂无可做的事项。"),
        }
    } else {
        let lines = tasks
            .iter()
            .map(|t| {
                let line = task_line(&b, t, t.folder_id.is_some(), false, steps.get(&t.id).copied());
                match by.get(&t.id) {
                    Some(&s) => line + &text::due_by(&b, t, s),
                    None => line,
                }
            })
            .collect();
        listed(lines, tasks.len(), total).join("\n")
    };
    let tasks: Vec<Value> = tasks
        .iter()
        .map(|t| {
            let mut v = task_view(&b, t);
            if let Some(step) = steps.get(&t.id) {
                v["step"] = json!(step);
            }
            if let Some(&s) = by.get(&t.id) {
                v["due_by"] = text::due_by_view(s);
            }
            v
        })
        .collect();
    let mut data = json!({ "tasks": tasks, "total": total });
    if let Some((date, time)) = b.next_start() {
        data["next_start"] = text::moment(date, time).into();
    }
    Ok(Output { text, data })
}

/// The tasks in `folders` and the folders inside them; none, which is all of them, when the folders are
/// not given or the root is one, which has those others share too.
fn picked(b: &Board, folders: Option<&[String]>) -> Result<Option<HashSet<TaskId>>, ApiError> {
    let Some(paths) = folders.filter(|paths| !paths.iter().any(|p| b.find_folder(p) == Some(None))) else { return Ok(None) };
    let folders = paths.iter().map(|p| find_folder(b, p)).collect::<Result<Vec<_>, _>>()?;
    Ok(Some(folders.into_iter().flat_map(|f| b.within(f)).map(|t| t.id).collect()))
}

/// Whether task `t` has any of `tags`, or they are none (docs/design/tags.md#筛选).
fn tagged(t: &Task, tags: &[Tag]) -> bool {
    tags.is_empty() || t.tags.iter().any(|g| tags.contains(g))
}

/// How many days `agenda` lists, unless told otherwise.
const AGENDA_DAYS: u32 = 7;

/// A day's festival, solar term, and whether it is a day off or a made-up working day where the user
/// has them marked, with the name of the region's holiday (docs/design/repeat.md#其他地区), whatever
/// the folders asked for.
#[derive(Serialize)]
struct Mark {
    date: Date,
    #[serde(skip_serializing_if = "Option::is_none")]
    name: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    festival: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    term: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    holiday: Option<Holiday>,
}

pub fn agenda(c: &Connection, cx: &Cx, a: AgendaArgs) -> Result<Output, ApiError> {
    let days = match a.days.unwrap_or(AGENDA_DAYS) {
        // The “月历” widget's four months, each of six weeks (docs/android/widgets.md#月历).
        n @ 1..=140 => n,
        _ => return Err(ApiError::invalid(tr!("days 要在 1 到 140 之间"), Some("days".into()))),
    };
    let snap = store::snapshot(c, cx.user)?;
    let b = Board::new(&snap, cx.local.clone(), cx.user);
    let picked = picked(&b, a.folders.as_deref())?;
    let listed = |t: &Task| picked.as_ref().is_none_or(|p| p.contains(&t.id)) && tagged(t, &a.tags);
    let today = &b.now().today;
    let from = a.from.unwrap_or_else(|| today.clone());
    let mut agenda = calendar::agenda(&b, &from, days);
    agenda.overdue.retain(|t| listed(t));
    for list in agenda.days.values_mut() {
        list.retain(|d| listed(d.task));
    }
    agenda.days.retain(|_, list| !list.is_empty());
    let mut ended = if a.done { calendar::ended_between(&b, &from, &from.plus(days - 1)) } else { BTreeMap::new() };
    for list in ended.values_mut() {
        list.retain(|d| listed(d.task));
    }
    ended.retain(|_, list| !list.is_empty());
    // A later time is not one to do yet: what holds up the time now says nothing of it.
    let line = |t: &Task, later: bool| {
        let line = task_line(&b, t, t.folder_id.is_some(), !later, None);
        if later { format!("  {line} · {}", tr!("以后的一次")) } else { format!("  {line}") }
    };
    let done_line = |d: &DoneOn| {
        let line = task_line(&b, d.task, d.task.folder_id.is_some(), d.record.is_none(), None);
        match d.record {
            Some(r) => format!("  {line} · {}", tr!("这一次 {{date}} 完成", date = r.done.as_str())),
            None => format!("  {line}"),
        }
    };
    // The days asked for, which stop at the last date there is.
    let mut dates: Vec<Date> = (0..days).map(|i| from.plus(i)).collect();
    dates.dedup();
    let region = b.prefs().marked_region();
    let marks: Vec<Mark> = dates
        .iter()
        .cloned()
        .map(|date| {
            let name = region.and_then(|r| date.holiday_name(r));
            Mark {
                name,
                festival: date.festival().filter(|f| Some(f.as_str()) != name),
                term: date.solar_term(),
                holiday: region.and_then(|r| date.holiday_in(r)),
                date,
            }
        })
        .filter(|m| m.festival.is_some() || m.term.is_some() || m.holiday.is_some())
        .collect();
    let mut lines = Vec::new();
    if agenda.overdue.is_empty() && agenda.days.is_empty() && ended.is_empty() {
        lines.push(match (a.folders.is_some(), from == *today) {
            (false, true) => tr!("今天起 {{count}} 天没有截止的事项，也没有逾期的。", count = days),
            (false, false) => tr!("{{from}} 起 {{count}} 天没有截止的事项，也没有逾期的。", count = days, from = from.as_str()),
            (true, true) => tr!("这些文件夹里今天起 {{count}} 天没有截止的事项，也没有逾期的。", count = days),
            (true, false) => tr!("这些文件夹里{{from}} 起 {{count}} 天没有截止的事项，也没有逾期的。", count = days, from = from.as_str()),
        });
    }
    if !agenda.overdue.is_empty() {
        lines.push(tr!("已逾期："));
        lines.extend(agenda.overdue.iter().map(|t| line(t, false)));
    }
    for date in &dates {
        let (list, done) = (agenda.days.get(date), ended.get(date));
        let mark = marks.iter().find(|m| m.date == *date);
        if list.is_none() && done.is_none() && mark.is_none() {
            continue;
        }
        let when = match date.days_after(today) {
            -1 => Some(tr!("昨天")),
            0 => Some(tr!("今天")),
            1 => Some(tr!("明天")),
            _ => None,
        };
        let holiday = mark.and_then(|m| m.holiday).map(|h| if h == Holiday::Off { tr!("放假") } else { tr!("补班") });
        let notes: Vec<String> = [
            when,
            mark.and_then(|m| m.name).map(str::to_owned),
            mark.and_then(|m| m.festival.clone()),
            mark.and_then(|m| m.term.clone()),
            holiday,
        ]
        .into_iter()
        .flatten()
        .collect();
        let head = if notes.is_empty() {
            date.as_str().to_owned()
        } else {
            tr!("{{v1}}（{{v2}}）", v1 = date.as_str(), v2 = notes.join(&tr!("，")))
        };
        lines.push(if list.is_some() || done.is_some() { tr!("{{v1}}：", v1 = head) } else { head });
        lines.extend(list.into_iter().flatten().map(|d| line(d.task, d.later)));
        lines.extend(done.into_iter().flatten().map(done_line));
    }
    let text = lines.join("\n");
    // Of a shared folder's, one someone else is to do, or in one the user can only view.
    let task_view = |b: &Board, t: &Task| {
        let mut v = task_view(b, t);
        if !b.mine(t) {
            v["mine"] = false.into();
        }
        if b.share(t.folder_id).is_some_and(|s| !s.edits(b.me())) {
            v["editable"] = false.into();
        }
        v
    };
    let view = |t: &Task, later: bool| {
        let mut v = task_view(&b, t);
        if later {
            v["later"] = true.into();
        }
        v
    };
    let overdue: Vec<Value> = agenda.overdue.iter().map(|t| view(t, false)).collect();
    let done_view = |d: &DoneOn| {
        let mut v = task_view(&b, d.task);
        if let Some(r) = d.record {
            v["done_on"] = r.done.as_str().into();
        }
        v
    };
    let days: Vec<Value> = dates
        .iter()
        .filter(|date| agenda.days.contains_key(*date) || ended.contains_key(*date))
        .map(|date| {
            let mut day = json!({ "date": date, "tasks": agenda.days.get(date).into_iter().flatten().map(|d| view(d.task, d.later)).collect::<Vec<_>>() });
            if let Some(done) = ended.get(date) {
                day["done"] = done.iter().map(done_view).collect();
            }
            day
        })
        .collect();
    Ok(Output { text, data: json!({ "overdue": overdue, "days": days, "marks": marks }) })
}

pub fn show(c: &Connection, cx: &Cx, a: ShowArgs) -> Result<Output, ApiError> {
    let snap = store::snapshot(c, cx.user)?;
    let b = Board::new(&snap, cx.local.clone(), cx.user);
    let t = find_task(&b, &a.task)?;
    let mut lines =
        vec![format!("{} {} {}", b.label(t), status_tag(&b, t), t.title.as_str()), tr!("文件夹：{{path}}", path = b.path(t.folder_id))];
    if !t.assignees.is_empty() {
        lines.push(tr!("负责：{{names}}", names = usernames(&b, &t.assignees).join(&tr!("、"))));
    }
    if !t.tags.is_empty() {
        lines.push(tr!("标签：{{tags}}", tags = text::tag_names(&t.tags)));
    }
    if let Some(s) = text::start(t) {
        lines.push(tr!("开始：{{when}}", when = s));
    }
    if let Some(deadline) = text::deadline(t) {
        lines.push(tr!("截止：{{when}}", when = deadline));
    }
    let reminders = text::reminders(t);
    if !reminders.is_empty() {
        lines.push(tr!("提醒：{{reminders}}", reminders = reminders.join(&tr!("、"))));
    }
    if let Some(done_at) = t.done_at {
        let when = ago(cx.now, done_at);
        lines.push(match (t.dropped, text::took(t)) {
            (true, _) => tr!("放弃：{{when}}", when = when),
            (false, None) => tr!("完成：{{when}}", when = when),
            (false, Some(took)) => tr!("完成：{{when}}，用时 {{took}}", when = when, took = took),
        });
    }
    if let Some(c) = &t.completions {
        lines.push(tr!("完成次数：{{count}}，最近 {{last}}", count = c.count.get(), last = c.last.as_str()));
    }
    let mut records: Vec<&Completion> = snap.completions.iter().filter(|r| r.task_id == t.id).collect();
    records.sort_by(|a, b| (&b.done, &b.due).cmp(&(&a.done, &a.due)));
    records.truncate(SHOWN_RECORDS);
    if !records.is_empty() {
        lines.push(tr!("最近的完成记录："));
        lines.extend(records.iter().map(|r| {
            let record =
                tr!("{{done}} 完成，截止 {{due}}，{{lateness}}", done = r.done.as_str(), due = r.due.as_str(), lateness = lateness(r));
            format!("  {record}")
        }));
    }
    let (before, after) = (b.before(t), b.after(t));
    for (label, list) in [(tr!("前置："), &before), (tr!("后续："), &after)] {
        if !list.is_empty() {
            lines.push(label);
            lines.extend(list.iter().map(|l| format!("  {}", mention(&b, l, l.folder_id != t.folder_id))));
        }
    }
    let attachments = b.attachments(t);
    if !attachments.is_empty() {
        lines.push(tr!("附件："));
        lines.extend(attachments.iter().map(|a| format!("  {} {}", a.id, attachment_line(a))));
    }
    let source = |by: &str, via: &Option<String>| who(&b, by, via.as_deref());
    lines.push(tr!("创建：{{when}}，{{who}}", when = ago(cx.now, t.created_at), who = source(&t.created_by, &t.created_via)));
    if t.updated_at != t.created_at {
        lines.push(tr!("修改：{{when}}，{{who}}", when = ago(cx.now, t.updated_at), who = source(&t.updated_by, &t.updated_via)));
    }
    if !t.description.as_str().is_empty() {
        lines.push(String::new());
        lines.push(t.description.as_str().to_owned());
    }
    let mut data = task_view(&b, t);
    data["created_at"] = t.created_at.into();
    data["updated_at"] = t.updated_at.into();
    if !t.description.as_str().is_empty() {
        data["description"] = json!(t.description);
    }
    for (key, via) in [("created_via", &t.created_via), ("updated_via", &t.updated_via)] {
        if let Some(via) = via {
            data[key] = via.as_str().into();
        }
    }
    for (key, by) in [("created_by", &t.created_by), ("updated_by", &t.updated_by)] {
        if by != cx.user {
            data[key] = usernames(&b, std::slice::from_ref(by))[0].into();
        }
    }
    if !attachments.is_empty() {
        data["attachments"] = attachments.iter().map(|a| attachment_view(a)).collect();
    }
    if !records.is_empty() {
        data["completion_records"] = records.iter().map(|r| json!({ "due": r.due, "done": r.done })).collect();
    }
    for (key, list) in [("before", &before), ("after", &after)] {
        if !list.is_empty() {
            data[key] = list.iter().map(|t| task_view(&b, t)).collect();
        }
    }
    Ok(Output { text: lines.join("\n"), data })
}

/// How many completion records `show` lists.
const SHOWN_RECORDS: usize = 5;

/// `按时`, `晚 3 天`, `提前 2 天`: when a repeating task was done, against when it was due.
fn lateness(r: &Completion) -> String {
    match r.done.days_after(&r.due) {
        0 => tr!("按时"),
        late if late > 0 => tr!("晚 {{count}} 天", count = late),
        early => tr!("提前 {{count}} 天", count = -early),
    }
}

/// `图片 1.png（image/png，182 KB）`
fn attachment_line(a: &Attachment) -> String {
    tr!("{{v1}}（{{v2}}）", v1 = a.name.as_str(), v2 = [a.media_type.as_str().to_owned(), text::size(a.size.get())].join(&tr!("，")))
}

fn attachment_view(a: &Attachment) -> Value {
    json!({ "id": a.id, "name": a.name, "type": a.media_type, "size": a.size })
}

/// Text an agent can read as it is.
fn is_text(a: &Attachment) -> bool {
    a.media_type.as_str().starts_with("text/") || a.media_type.as_str() == "application/json"
}

pub fn attachment(c: &Connection, cx: &Cx, a: AttachmentArgs) -> Result<Output, ApiError> {
    let snap = store::snapshot(c, cx.user)?;
    let b = Board::new(&snap, cx.local.clone(), cx.user);
    let at = snap.attachments.iter().find(|x| x.id == a.id).ok_or_else(|| ApiError::not_found(tr!("附件不存在")))?;
    let of = match at.holder {
        Holder::Task(t) => text::item(&b, b.task(t).expect("the snapshot has the tasks of its attachments")),
        Holder::Job(_) => tr!("AI 整理请求的附件"),
    };
    let mut lines = vec![[attachment_line(at), of].join(&tr!("，"))];
    let mut data = attachment_view(at);
    if showable_image(at) {
        data["image"] = BASE64.encode(cx.files.read(at.id, at.size)?).into();
        lines.push(tr!("图片随结果返回"));
    } else if is_text(at)
        && at.size.get() <= MAX_TEXT
        && let Ok(content) = String::from_utf8(cx.files.read(at.id, at.size)?)
    {
        lines.push(String::new());
        lines.push(content.clone());
        data["text"] = content.into();
    } else {
        lines.push(tr!("这个文件不能在这里查看，命令行可以用 download 下载"));
    }
    Ok(Output { text: lines.join("\n"), data })
}

pub fn search(c: &Connection, cx: &Cx, a: SearchArgs) -> Result<Output, ApiError> {
    let limit = limit(a.limit)?;
    let query = Query::new(&a.query);
    if query.is_empty() {
        return Err(ApiError::invalid(tr!("关键词不能为空"), Some("query".into())));
    }
    let snap = store::snapshot(c, cx.user)?;
    let b = Board::new(&snap, cx.local.clone(), cx.user);
    let mut found: Vec<&Task> = snap.tasks.iter().filter(|t| query.finds(t)).collect();
    b.sort(&mut found);
    found.sort_by_key(|t| t.done_at.is_some());
    let total = found.len();
    found.truncate(limit);
    let text = match total {
        0 => tr!("未找到符合“{{query}}”的事项。", query = a.query.trim()),
        _ => {
            let lines = std::iter::once(tr!("找到 {{count}} 项：", count = total))
                .chain(found.iter().map(|t| task_line(&b, t, t.folder_id.is_some(), true, None)));
            listed(lines.collect(), found.len(), total).join("\n")
        }
    };
    let tasks: Vec<Value> = found.iter().map(|t| task_view(&b, t)).collect();
    Ok(Output { text, data: json!({ "tasks": tasks, "total": total }) })
}

pub fn graph(c: &Connection, cx: &Cx, a: GraphArgs) -> Result<Output, ApiError> {
    let snap = store::snapshot(c, cx.user)?;
    let b = Board::new(&snap, cx.local.clone(), cx.user);
    let scope = find_folder(&b, a.folder.as_deref().unwrap_or("/"))?;
    let shown = |t: &Task| a.all || t.done_at.is_none();
    let mut nodes: Vec<&Task> = snap.tasks.iter().filter(|t| shown(t) && b.in_subtree(t.folder_id, scope)).collect();
    let mut seen: HashSet<_> = nodes.iter().map(|t| t.id).collect();
    for i in 0..nodes.len() {
        let t = nodes[i];
        for n in b.before(t).into_iter().chain(b.after(t)) {
            if shown(n) && seen.insert(n.id) {
                nodes.push(n);
            }
        }
    }
    let nodes = b.order(nodes, shown);
    let edges: Vec<(&Task, &Task)> =
        nodes.iter().flat_map(|&t| b.before(t).into_iter().filter(|p| seen.contains(&p.id)).map(move |p| (p, t))).collect();
    let text = if nodes.is_empty() {
        tr!("暂无待办事项。")
    } else if a.mermaid {
        mermaid(&b, &nodes, &edges, scope)
    } else {
        nodes
            .iter()
            .map(|&t| {
                let line = task_line(&b, t, t.folder_id != scope, true, None);
                let before: Vec<String> = edges.iter().filter(|(_, a)| a.id == t.id).map(|(p, _)| b.label(p)).collect();
                if before.is_empty() { line } else { format!("{line} ← {}", before.join(", ")) }
            })
            .collect::<Vec<_>>()
            .join("\n")
    };
    let tasks: Vec<Value> = nodes.iter().map(|t| task_view(&b, t)).collect();
    // As tasks are given: by number, and those in folders others share as `@alice#42`.
    let refer = |t: &Task| if b.owner(t) == cx.user { json!(t.number) } else { json!(b.label(t)) };
    let edges: Vec<Value> = edges.iter().map(|(p, t)| json!({ "before": refer(p), "after": refer(t) })).collect();
    Ok(Output { text, data: json!({ "tasks": tasks, "edges": edges }) })
}

fn mermaid(b: &Board, nodes: &[&Task], edges: &[(&Task, &Task)], scope: Option<FolderId>) -> String {
    // Mermaid's entities: `#` first, so that a title cannot spell one out itself.
    let escape = |s: &str| s.replace('#', "#35;").replace('"', "#quot;").replace('<', "#lt;").replace('>', "#gt;").replace('`', "#96;");
    let mut lines = vec!["flowchart LR".to_owned()];
    // Numbers are each owner's: the nodes go by their place in the list.
    let node: HashMap<TaskId, usize> = nodes.iter().enumerate().map(|(i, t)| (t.id, i)).collect();
    for (i, t) in nodes.iter().enumerate() {
        let class = match b.status(t) {
            Status::Ready => "ready",
            Status::Waiting { .. } => "waiting",
            Status::Done | Status::Dropped => "done",
        };
        let mut label = format!("{} {}", b.label(t), escape(t.title.as_str()));
        if t.folder_id != scope {
            label += &format!("<br/>{}", escape(&b.path(t.folder_id)));
        }
        lines.push(format!("  t{i}[\"{label}\"]:::{class}"));
    }
    lines.extend(edges.iter().map(|(p, t)| format!("  t{} --> t{}", node[&p.id], node[&t.id])));
    lines.push("  classDef ready fill:#A6F2D1,stroke:#1B6B51,color:#002116".into());
    lines.push("  classDef waiting fill:#FFFFFF,stroke:#707973,stroke-dasharray:4 3,color:#404944".into());
    lines.push("  classDef done fill:#DEE4DF,stroke:#BFC9C2,color:#707973".into());
    lines.join("\n")
}

/// The AI jobs not done yet, oldest first: done ones are tasks by now, but for tidyings with
/// suggestions to take.
pub fn jobs(c: &Connection, cx: &Cx, _: NoArgs) -> Result<Output, ApiError> {
    let snap = store::snapshot(c, cx.user)?;
    if snap.ai_jobs.is_empty() {
        return Ok(Output { text: tr!("没有 AI 整理请求。"), data: json!([]) });
    }
    let b = Board::new(&snap, cx.local.clone(), cx.user);
    let (mut lines, mut data) = (Vec::new(), Vec::new());
    for j in &snap.ai_jobs {
        let state = match j.state {
            JobState::Waiting => tr!("等待整理"),
            JobState::Running => tr!("正在整理"),
            JobState::Failed => tr!("整理失败：{{error}}", error = j.error.as_deref().unwrap_or_default()),
            JobState::Ready => tr!("{{count}} 条建议待用户确认", count = j.suggestions.as_ref().map_or(0, Vec::len)),
        };
        let folder = b.path(j.folder_id);
        lines.push(format!("{} · {folder} · {state} · {}", job_item(j), ago(cx.now, j.updated_at)));
        let mut job =
            json!({ "id": j.id, "kind": j.kind, "start": job_item(j), "folder": folder, "state": j.state, "updated_at": j.updated_at });
        if let Some(error) = &j.error {
            job["error"] = error.as_str().into();
        }
        data.push(job);
    }
    Ok(Output { text: lines.join("\n"), data: data.into() })
}

/// The user's web and desktop apps, to lock and unlock them (docs/design.md#远程锁定和解锁).
pub fn devices(c: &Connection, cx: &Cx, _: NoArgs) -> Result<Output, ApiError> {
    let devices = store::devices(c, cx.user)?;
    if devices.is_empty() {
        return Ok(Output { text: tr!("没有能远程锁定的设备。"), data: json!([]) });
    }
    let lines = devices.iter().map(|d| {
        let state = match &d.request {
            Some(r) if r.lock => tr!("正在锁定，等它联网"),
            Some(r) if cx.now - r.at < UNLOCK_WITHIN_MS => tr!("正在解锁"),
            _ if d.locked => tr!("已锁定"),
            _ if !d.pin => tr!("未设隐私锁"),
            _ => tr!("未锁定"),
        };
        format!("{} · {state} · {}", d.alias.as_ref().unwrap_or(&d.name).as_str(), d.id)
    });
    Ok(Output { text: lines.collect::<Vec<_>>().join("\n"), data: serde_json::to_value(&devices)? })
}

/// What the user's calls to their models took (docs/ai.md#用量): all added up, then a page of them.
pub fn ai_usage(c: &Connection, cx: &Cx, a: UsageArgs) -> Result<Output, ApiError> {
    let u = usage::usage(c, cx.user, cx.now, &a)?;
    let asked: Vec<String> = a.kind.map(usage::Kind::name).into_iter().chain(a.model.clone()).collect();
    let days = a.days();
    let t = &u.total;
    let sum = |calls: String| {
        if asked.is_empty() {
            tr!("近 {{count}} 天{{calls}}", count = days, calls = calls)
        } else {
            tr!("近 {{count}} 天（{{of}}）{{calls}}", count = days, of = asked.join(" · "), calls = calls)
        }
    };
    let mut lines = vec![if t.calls == 0 {
        sum(tr!("没有调用。"))
    } else {
        let (input, output) = (text::count(t.input_tokens), text::count(t.output_tokens));
        sum(if t.failed > 0 {
            tr!(
                "调用 {{count}} 次（失败 {{failed}}），输入 {{input}}，输出 {{output}} token。",
                count = t.calls,
                failed = t.failed,
                input = input,
                output = output
            )
        } else {
            tr!("调用 {{count}} 次，输入 {{input}}，输出 {{output}} token。", count = t.calls, input = input, output = output)
        })
    }];
    for call in &u.calls {
        let n = |n: Option<i64>, of: Option<i64>, which: fn(i64) -> String| match (n, of) {
            (None, _) => "—".to_owned(),
            (Some(n), Some(of)) if of > 0 => tr!("{{v1}}（{{v2}}）", v1 = n, v2 = which(of)),
            (Some(n), _) => n.to_string(),
        };
        let secs = |ms: i64| tr!("{{seconds}} 秒", seconds = format!("{:.1}", ms as f64 / 1000.0));
        let mut line = format!("{} · {} · {} · {}", ago(cx.now, call.at), call.kind.name(), call.model, secs(call.total_ms));
        if let Some(error) = &call.error {
            line += &format!(" · {}", tr!("失败：{{error}}", error = error));
        }
        let input = n(call.input_tokens, call.cached_tokens, |n| tr!("缓存 {{count}}", count = n));
        let output = n(call.output_tokens, call.reasoning_tokens, |n| tr!("思考 {{count}}", count = n));
        line += &format!(" · {} · {}", tr!("输入 {{input}}", input = input), tr!("输出 {{output}}", output = output));
        if let Some(first) = call.first_ms {
            line += &format!(" · {}", tr!("首字 {{time}}", time = secs(first)));
        }
        if let Some(tps) = call.tps {
            line += &format!(" · {tps} TPS");
        }
        lines.push(line);
    }
    if let (true, Some(last)) = (u.more, u.calls.last()) {
        lines.push(tr!("还有更早的：before 用 {{id}}。", id = last.id));
    }
    Ok(Output { text: lines.join("\n"), data: serde_json::to_value(&u).expect("usage serializes") })
}

/// The settings that go with the account (docs/ui/settings.md#跟着账号的设置).
/// The user's tags, the most used first (docs/design/tags.md#标签是什么): those on the tasks they see,
/// and those they styled.
pub fn tags(c: &Connection, cx: &Cx, _: NoArgs) -> Result<Output, ApiError> {
    let snap = store::snapshot(c, cx.user)?;
    let styles = snap.prefs.tag_styles.as_ref().map_or(&[][..], |s| s.get());
    let mut lines = Vec::new();
    let mut data = Vec::new();
    for (name, Uses { all, open }) in used(&snap.tasks, styles) {
        let style = styles.iter().find(|s| s.name == *name);
        let mut line = format!("{} · {}", name.as_str(), tr!("{{open}} 项待办，共 {{count}} 项", count = all, open = open));
        let mut v = json!({ "name": name, "open": open, "all": all });
        if let Some(group) = style.and_then(|s| s.group.as_ref()) {
            line += &format!(" · {}", tr!("分组 {{group}}", group = group.as_str()));
            v["group"] = json!(group);
        }
        if let Some(color) = style.and_then(|s| s.color) {
            line += &format!(" · {}", tr!("颜色 {{color}}", color = String::from(color)));
            v["color"] = json!(color);
        }
        if style.is_some_and(|s| s.mark) {
            line += &format!(" · {}", tr!("在月历上标出"));
            v["mark"] = true.into();
        }
        if style.is_some_and(|s| s.countdown) {
            line += &format!(" · {}", tr!("倒数日"));
            v["countdown"] = true.into();
        }
        lines.push(line);
        data.push(v);
    }
    let text = if lines.is_empty() { tr!("还没有标签。") } else { lines.join("\n") };
    Ok(Output { text, data: json!({ "tags": data }) })
}

pub fn prefs(c: &Connection, cx: &Cx, _: NoArgs) -> Result<Output, ApiError> {
    let snap = store::snapshot(c, cx.user)?;
    let (lines, data) = text::prefs(&snap.prefs, &Board::new(&snap, cx.local.clone(), cx.user));
    Ok(Output { text: lines.join("\n"), data })
}

pub fn log(c: &Connection, cx: &Cx, a: LogArgs) -> Result<Output, ApiError> {
    // One batch in full, or a page of them, each kind of change listing a few items.
    let (limit, before, deleted, items) = match a.batch {
        Some(_) => (1, i64::MAX, false, usize::MAX),
        None => (a.limit.unwrap_or(10), a.before.unwrap_or(i64::MAX), a.deleted, 3),
    };
    if !(1..=100).contains(&limit) {
        return Err(ApiError::invalid(tr!("条数要在 1 到 100 之间"), Some("limit".into())));
    }
    let mut stmt = c.prepare(
        "SELECT m.seq, m.owner_id, m.actor, t.kind, coalesce(t.renamed, t.name), m.ops, coalesce(d.effects, m.effects), m.created_at, m.id
         FROM deliveries d JOIN mutations m ON m.seq = d.seq LEFT JOIN tokens t ON t.id = m.token_id
         WHERE d.user_id = ?1 AND m.effects IS NOT NULL AND d.seq < ?3 AND (?5 IS NULL OR d.seq = ?5)
           AND (json_array_length(m.ops) = 0 OR EXISTS (SELECT 1 FROM json_each(m.ops) o WHERE json_extract(o.value, '$.op') NOT IN ('prefs.set', 'device.set', 'device.request', 'device.alias', 'device.remove')))
           AND (NOT ?4 OR EXISTS (SELECT 1 FROM json_each(coalesce(d.effects, m.effects)) e
             WHERE json_extract(e.value, '$.kind') IN ('task', 'folder', 'attachment')
               AND json_type(e.value, '$.before') = 'object' AND json_type(e.value, '$.after') = 'null'))
         ORDER BY d.seq DESC LIMIT ?2",
    )?;
    struct Row {
        id: String,
        seq: i64,
        user: String,
        actor: Option<String>,
        device: Option<String>,
        ops: Vec<Op>,
        effects: Vec<Effect>,
        created_at: i64,
    }
    let mut rows = Vec::new();
    for r in stmt.query_map(params![cx.user, limit, before, deleted, a.batch], |r| {
        let kind: Option<String> = r.get(3)?;
        let name: Option<String> = r.get(4)?;
        Ok((
            r.get(0)?,
            r.get(1)?,
            r.get(2)?,
            name.filter(|_| kind.as_deref() == Some("session")).map(|name| crate::local::device(cx.local_mode, name)),
            r.get::<_, String>(5)?,
            r.get::<_, String>(6)?,
            r.get(7)?,
            r.get(8)?,
        ))
    })? {
        let (seq, user, actor, device, ops, effects, created_at, id) = r?;
        rows.push(Row {
            id,
            seq,
            user,
            actor,
            device,
            ops: serde_json::from_str(&ops)?,
            effects: serde_json::from_str(&effects)?,
            created_at,
        });
    }
    if rows.is_empty() {
        return Ok(Output { text: tr!("暂无改动记录。"), data: json!([]) });
    }
    let is_undone = undone(c, cx.user, rows[rows.len() - 1].seq)?;
    let snap = store::snapshot(c, cx.user)?;
    let mut others = log::strangers(&snap, rows.iter().flat_map(|r| &r.effects));
    for r in &rows {
        if !snap.people.iter().any(|p| p.id == r.user) && !others.contains(&r.user) {
            others.push(r.user.clone());
        }
    }
    let mut names = Names::new(&snap, cx.user, store::people(c, &others)?);
    // The folders as they were at each batch: the folder changes of those not read, after it, are
    // stepped back over too, which a later page, the deleted ones and one batch leave out.
    let read: HashSet<i64> = rows.iter().map(|r| r.seq).collect();
    let mut since = folder_changes(c, cx.user, rows[rows.len() - 1].seq)?.into_iter().peekable();
    let (mut lines, mut data) = (Vec::new(), Vec::new());
    for r in &rows {
        while let Some((seq, e)) = since.next_if(|(seq, _)| *seq > r.seq) {
            if !read.contains(&seq) {
                names.undo(&e);
            }
        }
        // In full only for the one batch asked for; the names are stepped back over it once, below.
        let detail = a.batch.is_some().then(|| log::items(&r.effects, &mut names.clone()));
        let mut head = log::head(&r.effects, &mut names.clone());
        let changes = log::changes(&r.effects, &mut names, items).0;
        let mut summary = if changes.is_empty() { tr!("没有变化") } else { changes.join(&tr!("；")) };
        // As the apps undo: one batch, alone. Several, or along with other changes, read as changes.
        let undoes = match r.ops.as_slice() {
            [Op::Undo { mutation }] => {
                let undoes: Option<i64> = c.query_row("SELECT seq FROM mutations WHERE id = ?1", [mutation], |r| r.get(0)).optional()?;
                summary = match undoes {
                    Some(batch) => tr!("撤销批次 {{batch}}：{{summary}}", batch = batch, summary = summary),
                    None => tr!("撤销：{{summary}}", summary = summary),
                };
                head = log::LogHead {
                    kind: "undo".into(),
                    verb: tr!("撤销", context = "log"),
                    title: tr!("撤销：{{title}}", title = head.title),
                    ..head
                };
                undoes
            }
            _ => None,
        };
        let source = match (&r.device, r.user == cx.user) {
            (Some(device), true) if r.actor.is_none() => tr!("{{v1}}（{{v2}}）", v1 = tr!("本人"), v2 = device),
            (_, true) => r.actor.as_deref().map_or_else(|| tr!("本人"), actor),
            (_, false) => source(&names.person(&r.user), r.actor.as_deref()),
        };
        let undone = is_undone(&r.id);
        let marked = if undone { format!(" · {}", tr!("已撤销")) } else { String::new() };
        lines.push(format!("{} · {} · {source}{marked}", tr!("批次 {{batch}}", batch = r.seq), ago(cx.now, r.created_at)));
        match &detail {
            Some(detail) => {
                lines.extend(undoes.map(|s| format!("  {}", tr!("撤销批次 {{batch}}", batch = s))));
                if detail.is_empty() {
                    lines.push(format!("  {}", tr!("没有变化")));
                }
                lines.extend(detail.iter().flat_map(|item| item.lines()).map(|l| format!("  {l}")));
            }
            None => lines.push(format!("  {summary}")),
        }
        data.push(LogBatch {
            batch: r.seq,
            user: (r.user != cx.user).then(|| names.username(&r.user)),
            actor: r.actor.clone(),
            source,
            created_at: r.created_at,
            summary,
            head,
            changes,
            undoes,
            undone,
            items: detail,
        });
    }
    Ok(Output { text: lines.join("\n"), data: serde_json::to_value(data)? })
}

/// A batch as `log` gives it (docs/agent.md#输出).
#[derive(Serialize, TS)]
#[ts(export)]
pub struct LogBatch {
    batch: i64,
    user: Option<String>,
    actor: Option<String>,
    source: String,
    created_at: i64,
    summary: String,
    /// As the change log's list heads it.
    head: log::LogHead,
    changes: Vec<String>,
    undoes: Option<i64>,
    undone: bool,
    /// Each thing it changed, in full, of the one batch asked for.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    items: Option<Vec<LogItem>>,
}

/// Whether a change the user sees is undone: what it did is not there now, as far as undoing goes.
/// The changes to folders user `user` was told of after batch `seq`, by batch, to be stepped back over:
/// the latest first.
fn folder_changes(c: &Connection, user: &str, seq: i64) -> Result<Vec<(i64, Effect)>, ApiError> {
    let mut stmt = c.prepare(
        "SELECT d.seq, e.value FROM deliveries d JOIN mutations m ON m.seq = d.seq, json_each(coalesce(d.effects, m.effects)) e
         WHERE d.user_id = ?1 AND d.seq > ?2 AND json_extract(e.value, '$.kind') = 'folder'
         ORDER BY d.seq DESC, e.key DESC",
    )?;
    let mut found = Vec::new();
    for r in stmt.query_map(params![user, seq], |r| Ok((r.get(0)?, r.get::<_, String>(1)?)))? {
        let (seq, e) = r?;
        found.push((seq, serde_json::from_str(&e)?));
    }
    Ok(found)
}

/// A change and the undos of it, each a batch undoing that one change alone, make a line, each
/// turning it over: a change is undone when it goes the other way from the latest in its line, so
/// undoing a change again after its undo was undone turns that undo of the undo back too. A batch
/// undoing several changes, or doing more besides, which only the API makes, undoes them while it is
/// not undone itself: which of them it changed is not known. Only the undos from batch `from` on can
/// be the latest of a line with a change from there on in it: what undoes a change comes after it.
fn undone(c: &Connection, user: &str, from: i64) -> Result<impl Fn(&str) -> bool, ApiError> {
    // An undo that changed nothing, of a change undone already, undoes nothing.
    const UNDOING: &str = "SELECT m.id, json_extract(o.value, '$.mutation'), json_array_length(m.ops)
         FROM deliveries d JOIN mutations m ON m.seq = d.seq, json_each(m.ops) o
         WHERE d.user_id = ?1 AND json_array_length(m.effects) > 0 AND json_extract(o.value, '$.op') = 'undo'";
    // What each undo of one change alone undoes, and those from `from` on in order; the batches
    // undoing several, by what they undo.
    let mut parent: HashMap<String, Option<String>> = HashMap::new();
    let mut order = Vec::new();
    let mut by: HashMap<String, Vec<String>> = HashMap::new();
    let mut stmt = c.prepare(&format!("{UNDOING} AND d.seq >= ?2 ORDER BY d.seq"))?;
    for r in stmt.query_map(params![user, from], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?)))? {
        let (undoing, undone, ops) = r?;
        if ops == 1 {
            order.push(undoing.clone());
            parent.insert(undoing, Some(undone));
        } else {
            by.entry(undone).or_default().push(undoing);
        }
    }
    // Where each line of those starts, and how far along it each is: lines run through undos from
    // before `from` too.
    let mut older = c.prepare(&format!("{UNDOING} AND m.id = ?2 AND json_array_length(m.ops) = 1"))?;
    let mut place: HashMap<String, (String, usize)> = HashMap::new();
    for undo in &order {
        // Up to where it starts, or to one placed already, placing those on the way after.
        let (mut way, mut at) = (Vec::new(), undo.clone());
        let (start, mut far) = loop {
            if let Some((start, far)) = place.get(&at) {
                break (start.clone(), *far);
            }
            let up = match parent.get(&at) {
                Some(up) => up.clone(),
                None => {
                    let up = older.query_row(params![user, at], |r| r.get::<_, String>(1)).optional()?;
                    parent.insert(at.clone(), up.clone());
                    up
                }
            };
            let Some(up) = up else { break (at, 0) };
            way.push(std::mem::replace(&mut at, up));
        };
        for id in way.into_iter().rev() {
            far += 1;
            place.insert(id, (start.clone(), far));
        }
    }
    // Which way each line goes now: as the latest in it.
    let now: HashMap<String, usize> = order.iter().map(|u| (place[u].0.clone(), place[u].1 % 2)).collect();
    fn undone(id: &str, place: &HashMap<String, (String, usize)>, now: &HashMap<String, usize>, by: &HashMap<String, Vec<String>>) -> bool {
        let (start, far) = place.get(id).map_or((id, 0), |(start, far)| (start.as_str(), *far));
        now.get(start).is_some_and(|way| *way != far % 2) || by.get(id).is_some_and(|all| all.iter().any(|b| !undone(b, place, now, by)))
    }
    Ok(move |id: &str| undone(id, &place, &now, &by))
}

/// Who made a change: `本人`, the token's name, or someone else by name, with their token's:
/// `Bob 的 Claude Code`.
fn who(b: &Board, user: &str, via: Option<&str>) -> String {
    if user == b.me() {
        return via.map_or_else(|| tr!("本人"), actor);
    }
    source(&b.person(user).map_or_else(text::left, |p| p.display_name.clone()), via)
}

/// Someone else's change, by name: `Bob`, or by their token: `Bob 的 Claude Code`.
fn source(name: &str, via: Option<&str>) -> String {
    match via {
        Some(via) => tr!("{{v1}} 的 {{actor}}", v1 = name, actor = actor(via)),
        None => name.to_owned(),
    }
}

/// What a change was made through, as kept: a token's name, or AI organizing's, which is said in the
/// language spoken.
fn actor(via: &str) -> String {
    if via == crate::ai::ACTOR { tr!("AI 整理") } else { via.to_owned() }
}

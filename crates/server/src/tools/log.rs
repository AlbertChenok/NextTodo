//! How changes read, one line each: in the change log, and as what a tool did.

use std::collections::{BTreeMap, HashMap, HashSet};

use nexttodo_core::board::{Now, Snapshot};
use nexttodo_core::i18n::upper_first;
use nexttodo_core::model::{
    AttachmentId, Change, Completion, Date, Due, Effect, Folder, FolderId, Holder, JobState, Link, Person, Task, TaskId,
};
use nexttodo_core::tr;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use ts_rs::TS;

use super::text::{SHORT, due_after, excerpt, job_item, moment, reminders, repeat, start};

/// Folder paths, task numbers and people as they were at one point in the change log, for the user
/// `me`.
#[derive(Clone)]
pub struct Names {
    me: String,
    people: HashMap<String, Person>,
    folders: HashMap<FolderId, (Option<FolderId>, String)>,
    /// The shared folders, by whose they are.
    shares: HashMap<FolderId, String>,
    /// A task's number changes only as it moves into or out of a folder someone else shares, so
    /// this keeps every task it has seen, by its latest number and whose it was then.
    tasks: HashMap<TaskId, (i64, Option<String>)>,
    /// The start of each such task's title, as it was then.
    titles: HashMap<TaskId, String>,
}

impl Names {
    /// The names now, in `snap`, also of the `others` the changes to read mention whom it doesn't
    /// know (`strangers`).
    pub fn new(snap: &Snapshot, me: &str, others: Vec<Person>) -> Self {
        let mut names = Names {
            me: me.to_owned(),
            people: snap.people.iter().cloned().chain(others).map(|p| (p.id.clone(), p)).collect(),
            folders: snap.folders.iter().map(|f| (f.id, (f.parent_id, f.name.as_str().to_owned()))).collect(),
            shares: snap.shares.iter().map(|sh| (sh.folder_id, sh.owner.clone())).collect(),
            tasks: HashMap::new(),
            titles: HashMap::new(),
        };
        for t in &snap.tasks {
            names.seen(t);
        }
        names
    }

    fn seen(&mut self, t: &Task) {
        let owner = self.foreign(t.folder_id);
        self.tasks.insert(t.id, (t.number, owner));
        self.titles.insert(t.id, excerpt(t.title.as_str(), SHORT));
    }

    /// The username of whose what is in folder `f` is, when that is someone else.
    fn foreign(&self, f: Option<FolderId>) -> Option<String> {
        let owner = self.up(f, HashSet::new()).find_map(|id| self.shares.get(&id))?;
        (*owner != self.me).then(|| self.username(owner))
    }

    /// Folder `from` and those it is in, as far as known, past those `seen`. Gone back over a time the
    /// user didn't see a folder, as a member taken off a share and added again, the folders can be
    /// inside one of their own: going up stops before it comes round again.
    fn up(&self, from: Option<FolderId>, mut seen: HashSet<FolderId>) -> impl Iterator<Item = FolderId> + '_ {
        std::iter::successors(from, |id| self.folders.get(id).and_then(|(parent, _)| *parent)).take_while(move |id| seen.insert(*id))
    }

    pub fn username(&self, id: &str) -> String {
        self.people.get(id).map_or_else(|| id.to_owned(), |p| p.username.clone())
    }

    /// Someone's display name.
    pub fn person(&self, id: &str) -> String {
        self.people.get(id).map_or_else(super::text::left, |p| p.display_name.clone())
    }

    /// A task's number in data, with whose it is when it is someone else's.
    fn task(&self, t: &Task) -> Value {
        match self.foreign(t.folder_id) {
            Some(owner) => json!({ "task": t.number, "owner": owner }),
            None => json!({ "task": t.number }),
        }
    }

    /// `#12`, or `@alice#12`.
    fn label(&self, t: &Task) -> String {
        match self.foreign(t.folder_id) {
            Some(owner) => format!("@{owner}#{}", t.number),
            None => format!("#{}", t.number),
        }
    }

    /// `#12 出设计稿`, or `@alice#12 出设计稿`.
    fn item(&self, t: &Task) -> String {
        format!("{} {}", self.label(t), excerpt(t.title.as_str(), SHORT))
    }

    /// A task by its number and title as last seen: `#12 出设计稿`.
    fn mention(&self, id: TaskId) -> String {
        match self.titles.get(&id) {
            Some(title) => format!("{} {title}", self.number(id)),
            None => self.number(id),
        }
    }

    /// Steps back over one change, to the names from before it. Sharing is stepped over a change at a
    /// time, by `changes`.
    pub fn undo(&mut self, e: &Effect) {
        match e {
            Effect::Folder(Change::Created(f)) => {
                self.folders.remove(&f.id);
            }
            Effect::Folder(Change::Updated { before: f, .. } | Change::Deleted(f)) => {
                self.folders.insert(f.id, (f.parent_id, f.name.as_str().to_owned()));
            }
            Effect::Task(Change::Created(t) | Change::Deleted(t)) | Effect::Task(Change::Updated { before: t, .. }) => self.seen(t),
            Effect::Dependency(_)
            | Effect::Completion(_)
            | Effect::Attachment(_)
            | Effect::AiJob(_)
            | Effect::Share(_)
            | Effect::Person(_)
            | Effect::Prefs(_)
            | Effect::Device(_) => {}
        }
    }

    fn path(&self, f: Option<FolderId>) -> String {
        let Some(id) = f else { return "/".into() };
        match self.folders.get(&id) {
            Some((parent, name)) => self.path_of(id, *parent, name),
            None => tr!("已删除的文件夹"),
        }
    }

    /// The path folder `id` had under `parent` with `name`: `/工作/网站改版`, or `@alice/装修/水电`.
    fn path_of(&self, id: FolderId, parent: Option<FolderId>, name: &str) -> String {
        let mut parts: Vec<&str> =
            self.up(parent, HashSet::from([id])).map_while(|up| self.folders.get(&up).map(|(_, name)| name.as_str())).collect();
        parts.reverse();
        parts.push(name);
        let owner = if self.shares.contains_key(&id) { self.foreign(Some(id)) } else { self.foreign(parent) };
        match owner {
            Some(owner) => format!("@{owner}/{}", parts.join("/")),
            None => format!("/{}", parts.join("/")),
        }
    }

    /// What an attachment belongs to: `#12`, or the AI job it came with.
    fn holder(&self, h: Holder) -> (String, Value) {
        match h {
            Holder::Task(t) => (self.number(t), self.tasks.get(&t).map_or(Value::Null, |(n, _)| (*n).into())),
            Holder::Job(_) => (tr!("AI 整理请求"), Value::Null),
        }
    }

    fn number(&self, id: TaskId) -> String {
        match self.tasks.get(&id) {
            None => tr!("已删除的事项"),
            Some((n, None)) => format!("#{n}"),
            Some((n, Some(owner))) => format!("@{owner}#{n}"),
        }
    }
}

/// The people `effects` mention whom `snap` doesn't know, as when they no longer share a folder
/// with the user: `Names` needs them too.
pub fn strangers<'a>(snap: &Snapshot, effects: impl IntoIterator<Item = &'a Effect>) -> Vec<String> {
    let mut found: Vec<String> = Vec::new();
    for e in effects {
        let shares = match e {
            Effect::Share(Change::Created(sh) | Change::Deleted(sh)) => vec![sh],
            Effect::Share(Change::Updated { before, after }) => vec![before, after],
            _ => continue,
        };
        for id in shares.into_iter().flat_map(|sh| std::iter::once(&sh.owner).chain(&sh.members)) {
            if !snap.people.iter().any(|p| p.id == *id) && !found.contains(id) {
                found.push(id.clone());
            }
        }
    }
    found
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Kind {
    FolderCreated,
    FolderRenamed,
    FolderMoved,
    FolderSorted,
    FolderStyled,
    FolderDeleted,
    TaskCreated,
    TaskDone,
    TaskDropped,
    TaskReopened,
    TaskRepeated,
    TaskMoved,
    TaskEdited,
    TaskDeleted,
    DepAdded,
    DepRemoved,
    AttachmentAdded,
    AttachmentRenamed,
    AttachmentMoved,
    AttachmentDeleted,
    JobCreated,
    JobStarted,
    JobFailed,
    JobReady,
    JobRetried,
    JobDeleted,
    MemberAdded,
    MemberRemoved,
    MemberRole,
    PersonRenamed,
}

impl Kind {
    /// How one change reads, before what it changed; in English starting in lower case, as it may
    /// follow another's. In the change log's own words: a command's help may say the same Chinese
    /// otherwise.
    fn one(self) -> String {
        match self {
            Kind::FolderCreated => tr!("新建文件夹", context = "log"),
            Kind::FolderRenamed => tr!("文件夹改名", context = "log"),
            Kind::FolderMoved => tr!("移动文件夹", context = "log"),
            Kind::FolderSorted => tr!("调整文件夹顺序", context = "log"),
            Kind::FolderStyled => tr!("改文件夹的颜色和图标", context = "log"),
            Kind::FolderDeleted => tr!("删除文件夹", context = "log"),
            Kind::TaskCreated => tr!("添加", context = "log"),
            Kind::TaskDone => tr!("完成", context = "log"),
            Kind::TaskDropped => tr!("放弃", context = "log"),
            Kind::TaskReopened => tr!("重新打开", context = "log"),
            Kind::TaskRepeated => tr!("顺延", context = "log"),
            Kind::TaskMoved => tr!("移动", context = "log"),
            Kind::TaskEdited => tr!("修改", context = "log"),
            Kind::TaskDeleted => tr!("删除", context = "log"),
            Kind::DepAdded => tr!("添加依赖", context = "log"),
            Kind::DepRemoved => tr!("删除依赖", context = "log"),
            Kind::AttachmentAdded => tr!("添加附件", context = "log"),
            Kind::AttachmentRenamed => tr!("附件改名", context = "log"),
            Kind::AttachmentMoved => tr!("移动附件", context = "log"),
            Kind::AttachmentDeleted => tr!("删除附件", context = "log"),
            Kind::JobCreated => tr!("提交 AI 整理", context = "log"),
            Kind::JobStarted => tr!("开始 AI 整理", context = "log"),
            Kind::JobFailed => tr!("AI 整理失败", context = "log"),
            Kind::JobReady => tr!("AI 整理建议就绪", context = "log"),
            Kind::JobRetried => tr!("重试 AI 整理", context = "log"),
            Kind::JobDeleted => tr!("移除 AI 整理请求", context = "log"),
            Kind::MemberAdded => tr!("添加成员", context = "log"),
            Kind::MemberRemoved => tr!("移除成员", context = "log"),
            Kind::MemberRole => tr!("改成员的权限", context = "log"),
            Kind::PersonRenamed => tr!("用户改名", context = "log"),
        }
    }

    /// How `count` changes read, before a list of what they changed.
    fn many(self, count: usize) -> String {
        match self {
            Kind::FolderCreated => tr!("新建 {{count}} 个文件夹", count = count),
            Kind::FolderRenamed => tr!("改名 {{count}} 个文件夹", count = count),
            Kind::FolderMoved => tr!("移动 {{count}} 个文件夹", count = count),
            Kind::FolderSorted => tr!("调整顺序 {{count}} 个文件夹", count = count),
            Kind::FolderStyled => tr!("改颜色和图标 {{count}} 个文件夹", count = count),
            Kind::FolderDeleted => tr!("删除 {{count}} 个文件夹", count = count),
            Kind::TaskCreated => tr!("添加 {{count}} 项", count = count),
            Kind::TaskDone => tr!("完成 {{count}} 项", count = count),
            Kind::TaskDropped => tr!("放弃 {{count}} 项", count = count),
            Kind::TaskReopened => tr!("重新打开 {{count}} 项", count = count),
            Kind::TaskRepeated => tr!("顺延 {{count}} 项", count = count),
            Kind::TaskMoved => tr!("移动 {{count}} 项", count = count),
            Kind::TaskEdited => tr!("修改 {{count}} 项", count = count),
            Kind::TaskDeleted => tr!("删除 {{count}} 项", count = count),
            Kind::DepAdded => tr!("添加 {{count}} 条依赖", count = count),
            Kind::DepRemoved => tr!("删除 {{count}} 条依赖", count = count),
            Kind::AttachmentAdded => tr!("添加 {{count}} 个附件", count = count),
            Kind::AttachmentRenamed => tr!("改名 {{count}} 个附件", count = count),
            Kind::AttachmentMoved => tr!("移动 {{count}} 个附件", count = count),
            Kind::AttachmentDeleted => tr!("删除 {{count}} 个附件", count = count),
            Kind::JobCreated => tr!("提交 AI 整理 {{count}} 条", count = count),
            Kind::JobStarted => tr!("开始 AI 整理 {{count}} 条", count = count),
            Kind::JobFailed => tr!("AI 整理失败 {{count}} 条", count = count),
            Kind::JobReady => tr!("AI 整理建议就绪 {{count}} 条", count = count),
            Kind::JobRetried => tr!("重试 AI 整理 {{count}} 条", count = count),
            Kind::JobDeleted => tr!("移除 AI 整理请求 {{count}} 条", count = count),
            Kind::MemberAdded => tr!("添加成员 {{count}} 人", count = count),
            Kind::MemberRemoved => tr!("移除成员 {{count}} 人", count = count),
            Kind::MemberRole => tr!("改权限 {{count}} 人", count = count),
            Kind::PersonRenamed => tr!("改名 {{count}} 人", count = count),
        }
    }

    /// Whether it adds what it is about, deletes it or changes it.
    fn change(self) -> LogChange {
        match self {
            Kind::FolderCreated | Kind::TaskCreated | Kind::DepAdded | Kind::AttachmentAdded | Kind::JobCreated | Kind::MemberAdded => {
                LogChange::Created
            }
            Kind::FolderDeleted
            | Kind::TaskDeleted
            | Kind::DepRemoved
            | Kind::AttachmentDeleted
            | Kind::JobDeleted
            | Kind::MemberRemoved => LogChange::Deleted,
            Kind::FolderRenamed
            | Kind::FolderMoved
            | Kind::FolderSorted
            | Kind::FolderStyled
            | Kind::TaskDone
            | Kind::TaskDropped
            | Kind::TaskReopened
            | Kind::TaskRepeated
            | Kind::TaskMoved
            | Kind::TaskEdited
            | Kind::AttachmentRenamed
            | Kind::AttachmentMoved
            | Kind::JobStarted
            | Kind::JobFailed
            | Kind::JobReady
            | Kind::JobRetried
            | Kind::MemberRole
            | Kind::PersonRenamed => LogChange::Updated,
        }
    }

    /// Its name in data.
    fn code(self) -> &'static str {
        match self {
            Kind::FolderCreated => "folder_created",
            Kind::FolderRenamed => "folder_renamed",
            Kind::FolderMoved => "folder_moved",
            Kind::FolderSorted => "folder_sorted",
            Kind::FolderStyled => "folder_styled",
            Kind::FolderDeleted => "folder_deleted",
            Kind::TaskCreated => "task_created",
            Kind::TaskDone => "task_done",
            Kind::TaskDropped => "task_dropped",
            Kind::TaskReopened => "task_reopened",
            Kind::TaskRepeated => "task_repeated",
            Kind::TaskMoved => "task_moved",
            Kind::TaskEdited => "task_edited",
            Kind::TaskDeleted => "task_deleted",
            Kind::DepAdded => "dep_added",
            Kind::DepRemoved => "dep_removed",
            Kind::AttachmentAdded => "attachment_added",
            Kind::AttachmentRenamed => "attachment_renamed",
            Kind::AttachmentMoved => "attachment_moved",
            Kind::AttachmentDeleted => "attachment_deleted",
            Kind::JobCreated => "job_created",
            Kind::JobStarted => "job_started",
            Kind::JobFailed => "job_failed",
            Kind::JobReady => "job_ready",
            Kind::JobRetried => "job_retried",
            Kind::JobDeleted => "job_deleted",
            Kind::MemberAdded => "member_added",
            Kind::MemberRemoved => "member_removed",
            Kind::MemberRole => "member_role",
            Kind::PersonRenamed => "person_renamed",
        }
    }
}

/// The due date a repeating task moved on to: done, counted once more, wherever its next time falls,
/// also when it was made to repeat as it was done; or skipped, only its date changed, and to a later
/// one, as a date moved on by hand reads too.
fn moved_on<'a>(before: &Task, after: &'a Task) -> Option<&'a Date> {
    let count = |t: &Task| t.completions.as_ref().map_or(0, |c| c.count.get());
    let a = after.due.as_ref()?;
    let done = count(after) > count(before) && a.repeat.is_some();
    let skipped =
        before.due.as_ref().is_some_and(|b| b.repeat.is_some() && count(after) == count(before) && a.date > b.date && only_date(b, a));
    (done || skipped).then_some(&a.date)
}

fn only_date(before: &Due, after: &Due) -> bool {
    let mut moved = before.clone();
    moved.moved_on(after.date.clone());
    *after == moved
}

/// Whether a repeating task was done or given up for good, the repeat ending with it: the last time,
/// or ended.
fn ended(before: &Task, after: &Task) -> bool {
    match (&before.due, &after.due) {
        (Some(b), Some(a)) => after.done_at.is_some() && b.repeat.is_some() && *a == Due { repeat: None, ..b.clone() },
        _ => false,
    }
}

/// What changed in a task besides whether it is done, which folder it is in, and a repeating one
/// moving on, its start date along with it, or its repeat ending as it is done; its place in a folder
/// only within the same folder, as a move puts it somewhere in the new one anyway.
fn edited(before: &Task, after: &Task) -> Vec<&'static str> {
    let moved = moved_on(before, after);
    let ended = ended(before, after);
    let start = match (moved, &before.due, &before.start, &after.start) {
        (Some(to), Some(from), Some(b), Some(a)) => *a != from.next_start(b, before.start_time.as_ref(), to),
        _ => before.start != after.start,
    };
    let due = match (moved, &before.due, &after.due) {
        (Some(_), Some(b), Some(a)) => !only_date(b, a),
        _ => (before.due != after.due || before.due_after != after.due_after) && !ended,
    };
    [
        ("title", before.title != after.title),
        ("description", before.description != after.description),
        ("done_at", before.done_at.zip(after.done_at).is_some_and(|(b, a)| b != a)),
        ("start", start || before.start_time != after.start_time),
        ("due", due),
        ("reminders", before.start_reminders != after.start_reminders || before.remind_at != after.remind_at),
        ("completions", before.completions != after.completions && moved.is_none() && !ended),
        ("assignees", before.assignees != after.assignees),
        ("tags", before.tags != after.tags),
        ("order", before.sort_key != after.sort_key && before.folder_id == after.folder_id),
    ]
    .into_iter()
    .filter_map(|(field, changed)| changed.then_some(field))
    .collect()
}

/// Each kind of change one change amounts to, as it reads and as data, given the names right after
/// it: renaming and moving a folder at once is two, and so is completing a task while retitling it.
/// A change touches one entity, so its old and new places both read in that tree.
fn describe(e: &Effect, n: &Names) -> Vec<(Kind, String, Value)> {
    match e {
        Effect::Folder(Change::Created(f)) => {
            let path = n.path_of(f.id, f.parent_id, f.name.as_str());
            vec![(Kind::FolderCreated, path.clone(), json!({ "folder": path }))]
        }
        Effect::Folder(Change::Updated { before, after }) => {
            let old = n.path_of(before.id, before.parent_id, before.name.as_str());
            let mut found = Vec::new();
            if before.name != after.name {
                found.push((Kind::FolderRenamed, format!("{old} → {}", after.name.as_str()), json!({ "folder": old, "name": after.name })));
            }
            if before.parent_id != after.parent_id {
                let to = n.path_of(after.id, after.parent_id, after.name.as_str());
                found.push((Kind::FolderMoved, format!("{old} → {to}"), json!({ "folder": old, "to": to })));
            }
            // Its place among the same folders; a move puts it somewhere in the new one anyway.
            if before.parent_id == after.parent_id && before.sort_key != after.sort_key {
                found.push((Kind::FolderSorted, old.clone(), json!({ "folder": old })));
            }
            if before.color != after.color || before.icon != after.icon {
                let mut data = json!({ "folder": old });
                if before.color != after.color {
                    data["color"] = json!(after.color);
                }
                if before.icon != after.icon {
                    data["icon"] = json!(after.icon);
                }
                found.push((Kind::FolderStyled, old, data));
            }
            found
        }
        Effect::Folder(Change::Deleted(f)) => {
            let path = n.path_of(f.id, f.parent_id, f.name.as_str());
            vec![(Kind::FolderDeleted, path.clone(), json!({ "folder": path }))]
        }
        Effect::Task(Change::Created(t)) => vec![(Kind::TaskCreated, n.item(t), n.task(t))],
        Effect::Task(Change::Updated { before, after: t }) => {
            let mut found = Vec::new();
            let with = |mut v: Value, key: &str, value: Value| {
                v[key] = value;
                v
            };
            // Whether it has ended, and given up.
            let end = |t: &Task| t.done_at.map(|_| t.dropped);
            match (end(before), end(t)) {
                (b, Some(dropped)) if b != Some(dropped) => {
                    found.push((if dropped { Kind::TaskDropped } else { Kind::TaskDone }, n.item(t), n.task(t)))
                }
                (Some(_), None) => found.push((Kind::TaskReopened, n.item(t), n.task(t))),
                _ => {}
            }
            if let Some(date) = moved_on(before, t) {
                found.push((Kind::TaskRepeated, format!("{} → {}", n.item(t), date.as_str()), with(n.task(t), "due", json!(date))));
            }
            if before.folder_id != t.folder_id {
                let to = n.path(t.folder_id);
                let mut v = with(n.task(before), "to", json!(to));
                if t.number != before.number {
                    v["number"] = t.number.into();
                }
                found.push((Kind::TaskMoved, format!("{} → {to}", n.item(before)), v));
            }
            let fields = edited(before, t);
            if !fields.is_empty() {
                found.push((Kind::TaskEdited, n.item(t), with(n.task(t), "fields", json!(fields))));
            }
            found
        }
        Effect::Task(Change::Deleted(t)) => vec![(Kind::TaskDeleted, n.item(t), n.task(t))],
        Effect::Dependency(link @ (Link::Added(d) | Link::Removed(d))) => {
            let kind = if matches!(link, Link::Added(_)) { Kind::DepAdded } else { Kind::DepRemoved };
            let text = format!("{} → {}", n.number(d.before), n.number(d.after));
            let number = |id| n.tasks.get(&id).map(|(number, _)| *number);
            let mut v = json!({ "before": number(d.before), "after": number(d.after) });
            if let Some((_, Some(owner))) = n.tasks.get(&d.before) {
                v["owner"] = owner.as_str().into();
            }
            vec![(kind, text, v)]
        }
        Effect::Attachment(Change::Created(a) | Change::Deleted(a)) => {
            let kind = if matches!(e, Effect::Attachment(Change::Created(_))) { Kind::AttachmentAdded } else { Kind::AttachmentDeleted };
            let (of, task) = n.holder(a.holder);
            vec![(
                kind,
                tr!("{{v1}}（{{v2}}）", v1 = a.name.as_str(), v2 = of),
                json!({ "attachment": a.id, "name": a.name, "task": task }),
            )]
        }
        Effect::Attachment(Change::Updated { before, after }) => {
            let mut found = Vec::new();
            if before.name != after.name {
                let text = format!("{} → {}", before.name.as_str(), after.name.as_str());
                found.push((Kind::AttachmentRenamed, text, json!({ "attachment": after.id, "name": after.name })));
            }
            if before.holder != after.holder {
                let (to, task) = n.holder(after.holder);
                found.push((
                    Kind::AttachmentMoved,
                    format!("{} → {to}", after.name.as_str()),
                    json!({ "attachment": after.id, "task": task }),
                ));
            }
            found
        }
        Effect::Share(change) => {
            let none = (&[][..], &[][..]);
            let (folder, (before, viewed), (after, viewing)) = match change {
                Change::Created(a) => (a.folder_id, none, (&a.members[..], &a.viewers[..])),
                Change::Updated { before: b, after: a } => {
                    (b.folder_id, (&b.members[..], &b.viewers[..]), (&a.members[..], &a.viewers[..]))
                }
                Change::Deleted(b) => (b.folder_id, (&b.members[..], &b.viewers[..]), none),
            };
            let path = n.path(Some(folder));
            let mut found = Vec::new();
            for (kind, people, other) in [(Kind::MemberAdded, after, before), (Kind::MemberRemoved, before, after)] {
                for u in people.iter().filter(|u| !other.contains(u)) {
                    let text = tr!("{{v1}}（{{v2}}）", v1 = n.person(u), v2 = path);
                    found.push((kind, text, json!({ "folder": path, "user": n.username(u) })));
                }
            }
            for u in after.iter().filter(|u| before.contains(u) && viewed.contains(u) != viewing.contains(u)) {
                let (role, words) = if viewing.contains(u) { ("view", tr!("只能看")) } else { ("edit", tr!("可编辑")) };
                found.push((
                    Kind::MemberRole,
                    tr!("{{person}} 改为{{role}}（{{path}}）", person = n.person(u), role = words, path = path),
                    json!({ "folder": path, "user": n.username(u), "role": role }),
                ));
            }
            found
        }
        Effect::Person(Change::Updated { before, after }) => vec![(
            Kind::PersonRenamed,
            format!("{} → {}", before.display_name, after.display_name),
            json!({ "user": after.username, "name": after.display_name }),
        )],
        // Someone met in a folder shared since: what is new is the sharing.
        // The task's change says it was done.
        Effect::Person(_) | Effect::Completion(_) | Effect::Prefs(_) | Effect::Device(_) => Vec::new(),
        Effect::AiJob(Change::Created(j)) => vec![(Kind::JobCreated, job_item(j), json!({ "job": j.id }))],
        Effect::AiJob(Change::Updated { after: j, .. }) => vec![match j.state {
            JobState::Running => (Kind::JobStarted, job_item(j), json!({ "job": j.id })),
            JobState::Failed => {
                let error = j.error.as_deref().unwrap_or_default();
                (Kind::JobFailed, tr!("{{v1}}（{{v2}}）", v1 = job_item(j), v2 = error), json!({ "job": j.id, "error": error }))
            }
            JobState::Waiting => (Kind::JobRetried, job_item(j), json!({ "job": j.id })),
            JobState::Ready => (Kind::JobReady, job_item(j), json!({ "job": j.id })),
        }],
        Effect::AiJob(Change::Deleted(j)) => vec![(Kind::JobDeleted, job_item(j), json!({ "job": j.id }))],
    }
}

/// The task to list a change by.
fn number(e: &Effect, n: &Names) -> Option<i64> {
    match e {
        Effect::Folder(_) | Effect::AiJob(_) | Effect::Share(_) | Effect::Person(_) | Effect::Prefs(_) | Effect::Device(_) => None,
        Effect::Completion(Link::Added(r) | Link::Removed(r)) => n.tasks.get(&r.task_id).map(|(number, _)| *number),
        Effect::Task(Change::Created(t) | Change::Updated { after: t, .. } | Change::Deleted(t)) => Some(t.number),
        Effect::Dependency(Link::Added(d) | Link::Removed(d)) => n.tasks.get(&d.before).map(|(number, _)| *number),
        Effect::Attachment(Change::Created(a) | Change::Updated { after: a, .. } | Change::Deleted(a)) => match a.holder {
            Holder::Task(t) => n.tasks.get(&t).map(|(number, _)| *number),
            Holder::Job(_) => None,
        },
    }
}

/// What `look` makes of each change of a batch, in order. `names` are those from after the batch; this
/// steps them back over it, one change at a time, so that every change reads with the folders as they
/// were right after it, also in the middle of a batch and going through the log newest first.
fn step<T>(
    effects: &[Effect],
    names: &mut Names,
    mut look: impl FnMut(&Effect, &Names, Option<(&Completion, &Completion)>) -> T,
) -> Vec<T> {
    // Sharing changes nothing of whose what is: what a change that stops sharing a folder did in it
    // is its owner's, as before it.
    for e in effects {
        if let Effect::Share(Change::Created(sh) | Change::Deleted(sh) | Change::Updated { before: sh, .. }) = e {
            names.shares.insert(sh.folder_id, sh.owner.clone());
        }
    }
    let mut seen = Vec::with_capacity(effects.len());
    let mut rest = effects;
    while let Some((e, before)) = rest.split_last() {
        seen.push(look(e, names, before.last().and_then(|previous| Effect::completion_edit(previous, e))));
        names.undo(e);
        rest = before;
    }
    for e in effects {
        if let Effect::Share(Change::Created(sh)) = e {
            names.shares.remove(&sh.folder_id);
        }
    }
    seen.reverse();
    seen
}

/// What a batch changed: one line per kind of change, listing at most `limit` items per line, and
/// each change as data, in order, with the names as `step` has them.
pub fn changes(effects: &[Effect], names: &mut Names, limit: usize) -> (Vec<String>, Vec<Value>) {
    let described = step(effects, names, |e, n, edit| {
        let found = match edit {
            Some((b, a)) => vec![(
                Kind::TaskEdited,
                tr!("{{task}} 的完成日期", task = n.mention(a.task_id)),
                json!({
                    "number": number(e, n), "fields": ["completion"], "due": a.due, "again": a.again, "before": b.done, "done": a.done
                }),
            )],
            None => describe(e, n),
        };
        (number(e, n), found)
    });
    let mut groups: BTreeMap<Kind, Vec<(Option<i64>, String)>> = BTreeMap::new();
    let mut data = Vec::with_capacity(described.len());
    for (number, found) in described {
        for (kind, item, mut d) in found {
            groups.entry(kind).or_default().push((number, item));
            d["kind"] = kind.code().into();
            data.push(d);
        }
    }
    let lines = groups
        .into_iter()
        .map(|(kind, mut items)| {
            items.sort_by_key(|(number, _)| *number);
            let items: Vec<String> = items.into_iter().map(|(_, item)| item).collect();
            match items.as_slice() {
                [only] => upper_first(&format!("{} {only}", kind.one())),
                _ => {
                    let listed = items[..items.len().min(limit)].join(&tr!("、"));
                    let listed = if items.len() > limit { tr!("{{items}} 等", items = listed) } else { listed };
                    tr!("{{what}}：{{items}}", what = kind.many(items.len()), items = listed)
                }
            }
        })
        .collect();
    (lines, data)
}

/// How the change log's list heads a batch (docs/ui/history.md): its main change, the kind of change
/// first in the order of `Kind`; what that was done to, by name, or how many; and what was done.
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct LogHead {
    /// The main change's kind, as `changes` names it in data (`task_done`); `undo` for undoing a batch.
    pub kind: String,
    /// What it does (`完成`), to say of several such batches together.
    pub verb: String,
    /// The thing's name, or how many: `交季度报告`, `添加 12 项`.
    pub title: String,
    /// What was done to it, or which they are, and what else: `修改截止、提醒`, `每日清点、每日记录、周报 等`.
    pub detail: String,
    /// The task it changed, when it changed that alone.
    pub task: Option<TaskId>,
}

/// What a change was to, telling the same thing changed twice from two alike: a member by the folder and
/// the user; what no change elsewhere is to, by where it was said.
#[derive(PartialEq)]
enum Subject {
    Task(TaskId),
    Folder(FolderId),
    Attachment(AttachmentId),
    Member(Value, Value),
    Said(usize, usize),
}

/// A thing a batch changed, once however often: what it is, its name, and each kind of change to it with
/// what to say of it.
struct Thing {
    subject: Subject,
    name: String,
    said: Vec<(Kind, String)>,
}

/// The head of a batch that changed `effects`, with the names as `step` has them.
pub fn head(effects: &[Effect], names: &mut Names) -> LogHead {
    // Each change to each thing: what it is, its name, and what to say of the change.
    let mut seen = 0;
    let found = step(effects, names, |e, n, edit| {
        seen += 1;
        let task = match (e, edit) {
            (_, Some((_, a))) => Some(a.task_id),
            (Effect::Task(Change::Created(t) | Change::Updated { after: t, .. } | Change::Deleted(t)), None) => Some(t.id),
            _ => None,
        };
        let subject = |i: usize, data: &Value| match (e, task) {
            (_, Some(id)) => Subject::Task(id),
            (Effect::Folder(Change::Created(f) | Change::Updated { after: f, .. } | Change::Deleted(f)), _) => Subject::Folder(f.id),
            (Effect::Attachment(Change::Created(a) | Change::Updated { after: a, .. } | Change::Deleted(a)), _) => {
                Subject::Attachment(a.id)
            }
            (Effect::Share(_), _) => Subject::Member(data["folder"].clone(), data["user"].clone()),
            _ => Subject::Said(seen, i),
        };
        let found = match edit {
            Some((_, a)) => vec![(Kind::TaskEdited, n.mention(a.task_id), json!({ "fields": ["completion_date"] }))],
            None => describe(e, n),
        };
        let name = |item: String| match e {
            Effect::Folder(Change::Created(f) | Change::Updated { after: f, .. } | Change::Deleted(f)) => {
                n.path_of(f.id, f.parent_id, f.name.as_str())
            }
            Effect::Task(Change::Created(t) | Change::Updated { after: t, .. } | Change::Deleted(t)) => excerpt(t.title.as_str(), SHORT),
            _ => task.and_then(|id| n.titles.get(&id)).map_or(item, |title| excerpt(title, SHORT)),
        };
        let said = |kind: Kind, data: &Value| match kind {
            Kind::TaskEdited => {
                let fields: Vec<String> = data["fields"]
                    .as_array()
                    .expect("an edit lists its fields")
                    .iter()
                    .map(|f| ChangedField::deserialize(f).expect("edited names its fields as ChangedField").name())
                    .collect();
                tr!("修改{{fields}}", fields = fields.join(&tr!("、")))
            }
            Kind::TaskMoved | Kind::FolderMoved => tr!("移到“{{to}}”", to = data["to"].as_str().expect("a move says where to")),
            _ => kind.one(),
        };
        let found = found.into_iter().enumerate();
        found.map(|(i, (kind, item, data))| (subject(i, &data), name(item), kind, said(kind, &data))).collect::<Vec<_>>()
    });
    // Each thing once, however often it changed.
    let mut things: Vec<Thing> = Vec::new();
    for (subject, name, kind, said) in found.into_iter().flatten() {
        match things.iter_mut().find(|t| t.subject == subject) {
            Some(t) if t.said.iter().any(|(_, s)| *s == said) => {}
            Some(t) => t.said.push((kind, said)),
            None => things.push(Thing { subject, name, said: vec![(kind, said)] }),
        }
    }
    let Some(main) = things.iter().flat_map(|t| t.said.iter().map(|(kind, _)| *kind)).min() else {
        return LogHead { kind: String::new(), verb: String::new(), title: tr!("没有变化"), detail: String::new(), task: None };
    };
    let of_main: Vec<&Thing> = things.iter().filter(|t| t.said.iter().any(|(kind, _)| *kind == main)).collect();
    let (title, detail) = match of_main.as_slice() {
        [t] => (t.name.clone(), upper_first(&t.said.iter().map(|(_, said)| said.as_str()).collect::<Vec<_>>().join(&tr!("、")))),
        many => {
            let listed = many.iter().take(3).map(|t| t.name.as_str()).collect::<Vec<_>>().join(&tr!("、"));
            (upper_first(&main.many(many.len())), if many.len() > 3 { tr!("{{items}} 等", items = listed) } else { listed })
        }
    };
    let others = things.len() - of_main.len();
    let detail = if others > 0 { tr!("{{detail}}，连同其他 {{count}} 处改动", count = others, detail = detail) } else { detail };
    let task = match things.as_slice() {
        [Thing { subject: Subject::Task(id), .. }] => Some(*id),
        _ => None,
    };
    LogHead { kind: main.code().into(), verb: main.one(), title, detail, task }
}

/// One thing a batch changed, in full (docs/agent.md#输出): what was done to it, and each field it
/// changed; of one added or deleted, each it had.
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct LogItem {
    pub text: String,
    pub change: LogChange,
    pub fields: Vec<LogField>,
}

/// Whether a thing was added, changed or deleted: of the first and last, a field has only the value
/// it was added with or deleted with.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum LogChange {
    Created,
    Updated,
    Deleted,
}

impl LogItem {
    /// Its line, then a line for each field, indented under it.
    pub fn lines(&self) -> impl Iterator<Item = String> + '_ {
        std::iter::once(self.text.clone()).chain(self.fields.iter().map(|f| format!("  {}", f.line(self.change))))
    }
}

/// A field as it was and as it became, written as the text has it, colours and icons by their code;
/// `None` for no value, and for the other side of one added or deleted.
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct LogField {
    pub field: ChangedField,
    pub name: String,
    pub before: Option<String>,
    pub after: Option<String>,
}

impl LogField {
    /// `截止：2026-11-20 18:00 → 2026-11-22`, or of one added or deleted `截止：2026-11-20`, or `调整了顺序`;
    /// a description by its start.
    fn line(&self, change: LogChange) -> String {
        let value = |v: &Option<String>| match (v, self.field) {
            (None, _) => tr!("无"),
            (Some(v), ChangedField::Description) => excerpt(&v.split_whitespace().collect::<Vec<_>>().join(" "), SHORT),
            (Some(v), ChangedField::DoneAt) => {
                let at: i64 = v.parse().expect("a timestamp");
                if (-62_167_219_200_000..253_402_300_800_000).contains(&at) {
                    let utc = Now::utc(at);
                    format!("{} UTC", moment(&utc.today, utc.time.as_ref()))
                } else {
                    v.clone()
                }
            }
            (Some(v), _) => v.clone(),
        };
        match change {
            _ if self.field == ChangedField::Order => tr!("调整了顺序"),
            LogChange::Created => tr!("{{field}}：{{value}}", field = self.name, value = value(&self.after)),
            LogChange::Deleted => tr!("{{field}}：{{value}}", field = self.name, value = value(&self.before)),
            LogChange::Updated => {
                tr!("{{field}}：{{before}} → {{after}}", field = self.name, before = value(&self.before), after = value(&self.after))
            }
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum ChangedField {
    Title,
    Description,
    Folder,
    Number,
    Start,
    Due,
    Reminders,
    Repeat,
    Assignees,
    Tags,
    Completions,
    DoneAt,
    CompletionDate,
    Order,
    Name,
    Parent,
    Color,
    Icon,
    Holder,
}

impl ChangedField {
    fn name(self) -> String {
        match self {
            ChangedField::Title => tr!("标题", context = "log"),
            ChangedField::Description => tr!("描述", context = "log"),
            ChangedField::Folder => tr!("所在文件夹", context = "log"),
            ChangedField::Number => tr!("编号", context = "log"),
            ChangedField::Start => tr!("开始", context = "log"),
            ChangedField::Due => tr!("截止", context = "log"),
            ChangedField::Reminders => tr!("提醒", context = "log"),
            ChangedField::Repeat => tr!("重复", context = "log"),
            ChangedField::Assignees => tr!("负责人", context = "log"),
            ChangedField::Tags => tr!("标签", context = "log"),
            ChangedField::Completions => tr!("完成次数", context = "log"),
            ChangedField::DoneAt => tr!("完成时间", context = "log"),
            ChangedField::CompletionDate => tr!("完成日期", context = "log"),
            ChangedField::Order => tr!("顺序", context = "log"),
            ChangedField::Name => tr!("名称", context = "log"),
            ChangedField::Parent => tr!("位置", context = "log"),
            ChangedField::Color => tr!("颜色", context = "log"),
            ChangedField::Icon => tr!("图标", context = "log"),
            ChangedField::Holder => tr!("所属", context = "log"),
        }
    }
}

/// Each thing a batch changed, in order, with the names as `step` has them.
pub fn items(effects: &[Effect], names: &mut Names) -> Vec<LogItem> {
    step(effects, names, |e, n, edit| match edit {
        Some((b, a)) => vec![LogItem {
            text: tr!("修改 {{task}} 的完成记录（截止 {{due}}）", task = n.mention(a.task_id), due = a.due.as_str()),
            change: LogChange::Updated,
            fields: vec![LogField {
                field: ChangedField::CompletionDate,
                name: ChangedField::CompletionDate.name(),
                before: Some(b.done.as_str().into()),
                after: Some(a.done.as_str().into()),
            }],
        }],
        None => detail(e, n),
    })
    .into_iter()
    .flatten()
    .collect()
}

fn detail(e: &Effect, n: &Names) -> Vec<LogItem> {
    let found = describe(e, n);
    let subject = match e {
        Effect::Folder(Change::Created(f) | Change::Updated { after: f, .. } | Change::Deleted(f)) => {
            n.path_of(f.id, f.parent_id, f.name.as_str())
        }
        // Its whole title: the fields of one added or deleted leave it out.
        Effect::Task(Change::Created(t) | Change::Updated { after: t, .. } | Change::Deleted(t)) => {
            format!("{} {}", n.label(t), t.title.as_str())
        }
        Effect::Attachment(Change::Created(a) | Change::Updated { after: a, .. } | Change::Deleted(a)) => {
            tr!("{{v1}}（{{v2}}）", v1 = a.name.as_str(), v2 = n.holder(a.holder).0)
        }
        Effect::Dependency(Link::Added(d) | Link::Removed(d)) => format!("{} → {}", n.mention(d.before), n.mention(d.after)),
        // What their lines say is all there is to them.
        Effect::AiJob(_) | Effect::Share(_) | Effect::Person(_) | Effect::Completion(_) | Effect::Prefs(_) | Effect::Device(_) => {
            return found
                .into_iter()
                .map(|(kind, text, _)| LogItem {
                    text: upper_first(&format!("{} {text}", kind.one())),
                    change: kind.change(),
                    fields: Vec::new(),
                })
                .collect();
        }
    };
    // What one change does to one thing is all of a kind: adding it, deleting it, or changing it.
    let Some(&(kind, ..)) = found.first() else { return Vec::new() };
    let verbs: Vec<String> = found.iter().map(|(kind, ..)| kind.one()).collect();
    vec![LogItem { text: upper_first(&format!("{} {subject}", verbs.join(&tr!("、")))), change: kind.change(), fields: fields(e, n) }]
}

/// The fields a change changed; of what it added or deleted, those it had, its name aside, which the
/// line has.
fn fields(e: &Effect, n: &Names) -> Vec<LogField> {
    let field = |field: ChangedField, before: Option<String>, after: Option<String>| LogField { field, name: field.name(), before, after };
    let had = |values: Vec<(ChangedField, Option<String>)>, added: bool| {
        values
            .into_iter()
            .filter(|(f, _)| !matches!(f, ChangedField::Title | ChangedField::Number | ChangedField::Name | ChangedField::Parent))
            .filter_map(|(f, v)| v.map(|v| if added { field(f, None, Some(v)) } else { field(f, Some(v), None) }))
            .collect()
    };
    let changed = |before: Vec<(ChangedField, Option<String>)>, after: Vec<(ChangedField, Option<String>)>| {
        before.into_iter().zip(after).filter(|((_, b), (_, a))| b != a).map(|((f, b), (_, a))| field(f, b, a)).collect::<Vec<_>>()
    };
    match e {
        Effect::Task(Change::Created(t)) => had(task_values(t, n), true),
        Effect::Task(Change::Deleted(t)) => had(task_values(t, n), false),
        Effect::Task(Change::Updated { before, after }) => {
            let mut found = changed(task_values(before, n), task_values(after, n));
            if let Some((b, a)) = before.done_at.zip(after.done_at).filter(|(b, a)| b != a) {
                found.push(field(ChangedField::DoneAt, Some(b.to_string()), Some(a.to_string())));
            }
            // Its place among the same tasks; a move puts it somewhere in the new folder anyway.
            if before.folder_id == after.folder_id && before.sort_key != after.sort_key {
                found.push(field(ChangedField::Order, None, None));
            }
            found
        }
        Effect::Folder(Change::Created(f)) => had(folder_values(f, n), true),
        Effect::Folder(Change::Deleted(f)) => had(folder_values(f, n), false),
        Effect::Folder(Change::Updated { before, after }) => {
            let mut found = changed(folder_values(before, n), folder_values(after, n));
            if before.parent_id == after.parent_id && before.sort_key != after.sort_key {
                found.push(field(ChangedField::Order, None, None));
            }
            found
        }
        Effect::Attachment(Change::Updated { before, after }) => {
            let holder = |h: Holder| match h {
                Holder::Task(t) => n.mention(t),
                Holder::Job(_) => n.holder(h).0,
            };
            changed(
                vec![(ChangedField::Name, Some(before.name.as_str().to_owned())), (ChangedField::Holder, Some(holder(before.holder)))],
                vec![(ChangedField::Name, Some(after.name.as_str().to_owned())), (ChangedField::Holder, Some(holder(after.holder)))],
            )
        }
        _ => Vec::new(),
    }
}

/// A task's fields as a change shows them, in order.
fn task_values(t: &Task, n: &Names) -> Vec<(ChangedField, Option<String>)> {
    let due = t.due.as_ref();
    let reminders = reminders(t);
    let people: Vec<String> = t.assignees.iter().map(|u| n.person(u)).collect();
    vec![
        (ChangedField::Title, Some(t.title.as_str().to_owned())),
        (ChangedField::Description, (!t.description.as_str().is_empty()).then(|| t.description.as_str().to_owned())),
        (ChangedField::Folder, Some(n.path(t.folder_id))),
        (ChangedField::Number, Some(n.label(t))),
        (ChangedField::Start, start(t)),
        (
            ChangedField::Due,
            match (due.map(|d| moment(&d.date, d.at.as_ref().map(|at| &at.time))), &t.due_after) {
                (Some(m), Some(a)) => Some(tr!("{{v1}}（{{v2}}）", v1 = m, v2 = due_after(a))),
                (m, a) => m.or_else(|| a.as_ref().map(due_after)),
            },
        ),
        (ChangedField::Reminders, (!reminders.is_empty()).then(|| reminders.join(&tr!("、")))),
        (ChangedField::Repeat, due.and_then(|d| d.repeat.as_ref().map(|r| repeat(r, d.usual())))),
        (ChangedField::Assignees, (!people.is_empty()).then(|| people.join(&tr!("、")))),
        (ChangedField::Tags, (!t.tags.is_empty()).then(|| super::text::tag_names(&t.tags))),
        (ChangedField::Completions, t.completions.as_ref().map(|c| tr!("{{count}} 次", count = c.count.get()))),
    ]
}

/// A folder's fields as a change shows them, in order.
fn folder_values(f: &Folder, n: &Names) -> Vec<(ChangedField, Option<String>)> {
    vec![
        (ChangedField::Name, Some(f.name.as_str().to_owned())),
        (ChangedField::Parent, Some(n.path(f.parent_id))),
        (ChangedField::Color, f.color.map(String::from)),
        (ChangedField::Icon, f.icon.map(|i| i.as_str().to_owned())),
    ]
}

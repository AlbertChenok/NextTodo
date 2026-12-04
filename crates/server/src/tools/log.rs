//! How changes read, one line each: in the change log, and as what a tool did.

use std::collections::{BTreeMap, HashMap, HashSet};

use nexttodo_core::board::{Now, Snapshot};
use nexttodo_core::model::{Change, Completion, Date, Due, Effect, Folder, FolderId, Holder, JobState, Link, Person, Task, TaskId};
use serde::Serialize;
use serde_json::{Value, json};
use ts_rs::TS;

use super::text::{LEFT, SHORT, due_after, excerpt, job_item, moment, reminders, repeat, start};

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
        self.people.get(id).map_or_else(|| LEFT.to_owned(), |p| p.display_name.clone())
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
            | Effect::Prefs(_) => {}
        }
    }

    fn path(&self, f: Option<FolderId>) -> String {
        let Some(id) = f else { return "/".into() };
        match self.folders.get(&id) {
            Some((parent, name)) => self.path_of(id, *parent, name),
            None => "已删除的文件夹".into(),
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
            Holder::Job(_) => ("AI 整理请求".into(), Value::Null),
        }
    }

    fn number(&self, id: TaskId) -> String {
        match self.tasks.get(&id) {
            None => "已删除的事项".into(),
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
    /// How one change reads, how several read, and what they are counted in.
    fn words(self) -> (&'static str, &'static str, &'static str) {
        match self {
            Kind::FolderCreated => ("新建文件夹", "新建", "个文件夹"),
            Kind::FolderRenamed => ("文件夹改名", "改名", "个文件夹"),
            Kind::FolderMoved => ("移动文件夹", "移动", "个文件夹"),
            Kind::FolderSorted => ("调整文件夹顺序", "调整顺序", "个文件夹"),
            Kind::FolderStyled => ("改文件夹的颜色和图标", "改颜色和图标", "个文件夹"),
            Kind::FolderDeleted => ("删除文件夹", "删除", "个文件夹"),
            Kind::TaskCreated => ("添加", "添加", "项"),
            Kind::TaskDone => ("完成", "完成", "项"),
            Kind::TaskDropped => ("放弃", "放弃", "项"),
            Kind::TaskReopened => ("重新打开", "重新打开", "项"),
            Kind::TaskRepeated => ("顺延", "顺延", "项"),
            Kind::TaskMoved => ("移动", "移动", "项"),
            Kind::TaskEdited => ("修改", "修改", "项"),
            Kind::TaskDeleted => ("删除", "删除", "项"),
            Kind::DepAdded => ("添加依赖", "添加", "条依赖"),
            Kind::DepRemoved => ("删除依赖", "删除", "条依赖"),
            Kind::AttachmentAdded => ("添加附件", "添加", "个附件"),
            Kind::AttachmentRenamed => ("附件改名", "改名", "个附件"),
            Kind::AttachmentMoved => ("移动附件", "移动", "个附件"),
            Kind::AttachmentDeleted => ("删除附件", "删除", "个附件"),
            Kind::JobCreated => ("提交 AI 整理", "提交 AI 整理", "条"),
            Kind::JobStarted => ("开始 AI 整理", "开始 AI 整理", "条"),
            Kind::JobFailed => ("AI 整理失败", "AI 整理失败", "条"),
            Kind::JobReady => ("AI 整理建议就绪", "AI 整理建议就绪", "条"),
            Kind::JobRetried => ("重试 AI 整理", "重试 AI 整理", "条"),
            Kind::JobDeleted => ("移除 AI 整理请求", "移除 AI 整理请求", "条"),
            Kind::MemberAdded => ("添加成员", "添加成员", "人"),
            Kind::MemberRemoved => ("移除成员", "移除成员", "人"),
            Kind::MemberRole => ("改成员的权限", "改权限", "人"),
            Kind::PersonRenamed => ("用户改名", "改名", "人"),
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
            vec![(kind, format!("{}（{of}）", a.name.as_str()), json!({ "attachment": a.id, "name": a.name, "task": task }))]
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
                    found.push((kind, format!("{}（{path}）", n.person(u)), json!({ "folder": path, "user": n.username(u) })));
                }
            }
            for u in after.iter().filter(|u| before.contains(u) && viewed.contains(u) != viewing.contains(u)) {
                let (role, words) = if viewing.contains(u) { ("view", "只能看") } else { ("edit", "可编辑") };
                found.push((
                    Kind::MemberRole,
                    format!("{} 改为{words}（{path}）", n.person(u)),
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
        Effect::Person(_) | Effect::Completion(_) | Effect::Prefs(_) => Vec::new(),
        Effect::AiJob(Change::Created(j)) => vec![(Kind::JobCreated, job_item(j), json!({ "job": j.id }))],
        Effect::AiJob(Change::Updated { after: j, .. }) => vec![match j.state {
            JobState::Running => (Kind::JobStarted, job_item(j), json!({ "job": j.id })),
            JobState::Failed => {
                let error = j.error.as_deref().unwrap_or_default();
                (Kind::JobFailed, format!("{}（{error}）", job_item(j)), json!({ "job": j.id, "error": error }))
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
        Effect::Folder(_) | Effect::AiJob(_) | Effect::Share(_) | Effect::Person(_) | Effect::Prefs(_) => None,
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
                format!("{} 的完成日期", n.mention(a.task_id)),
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
            let (one, many, unit) = kind.words();
            match items.as_slice() {
                [only] => format!("{one} {only}"),
                _ => {
                    let more = if items.len() > limit { " 等" } else { "" };
                    format!("{many} {} {unit}：{}{more}", items.len(), items[..items.len().min(limit)].join("、"))
                }
            }
        })
        .collect();
    (lines, data)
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
            (None, _) => "无".into(),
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
            _ if self.field == ChangedField::Order => "调整了顺序".into(),
            LogChange::Created => format!("{}：{}", self.name, value(&self.after)),
            LogChange::Deleted => format!("{}：{}", self.name, value(&self.before)),
            LogChange::Updated => format!("{}：{} → {}", self.name, value(&self.before), value(&self.after)),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, TS)]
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
    fn name(self) -> &'static str {
        match self {
            ChangedField::Title => "标题",
            ChangedField::Description => "描述",
            ChangedField::Folder => "所在文件夹",
            ChangedField::Number => "编号",
            ChangedField::Start => "开始",
            ChangedField::Due => "截止",
            ChangedField::Reminders => "提醒",
            ChangedField::Repeat => "重复",
            ChangedField::Assignees => "负责人",
            ChangedField::Tags => "标签",
            ChangedField::Completions => "完成次数",
            ChangedField::DoneAt => "完成时间",
            ChangedField::CompletionDate => "完成日期",
            ChangedField::Order => "顺序",
            ChangedField::Name => "名称",
            ChangedField::Parent => "位置",
            ChangedField::Color => "颜色",
            ChangedField::Icon => "图标",
            ChangedField::Holder => "所属",
        }
    }
}

/// Each thing a batch changed, in order, with the names as `step` has them.
pub fn items(effects: &[Effect], names: &mut Names) -> Vec<LogItem> {
    step(effects, names, |e, n, edit| match edit {
        Some((b, a)) => vec![LogItem {
            text: format!("修改 {} 的完成记录（截止 {}）", n.mention(a.task_id), a.due.as_str()),
            change: LogChange::Updated,
            fields: vec![LogField {
                field: ChangedField::CompletionDate,
                name: ChangedField::CompletionDate.name().into(),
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
            format!("{}（{}）", a.name.as_str(), n.holder(a.holder).0)
        }
        Effect::Dependency(Link::Added(d) | Link::Removed(d)) => format!("{} → {}", n.mention(d.before), n.mention(d.after)),
        // What their lines say is all there is to them.
        Effect::AiJob(_) | Effect::Share(_) | Effect::Person(_) | Effect::Completion(_) | Effect::Prefs(_) => {
            return found
                .into_iter()
                .map(|(kind, text, _)| LogItem { text: format!("{} {text}", kind.words().0), change: kind.change(), fields: Vec::new() })
                .collect();
        }
    };
    // What one change does to one thing is all of a kind: adding it, deleting it, or changing it.
    let Some(&(kind, ..)) = found.first() else { return Vec::new() };
    let verbs: Vec<&str> = found.iter().map(|(kind, ..)| kind.words().0).collect();
    vec![LogItem { text: format!("{} {subject}", verbs.join("、")), change: kind.change(), fields: fields(e, n) }]
}

/// The fields a change changed; of what it added or deleted, those it had, its name aside, which the
/// line has.
fn fields(e: &Effect, n: &Names) -> Vec<LogField> {
    let field =
        |field: ChangedField, before: Option<String>, after: Option<String>| LogField { field, name: field.name().into(), before, after };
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
                (Some(m), Some(a)) => Some(format!("{m}（{}）", due_after(a))),
                (m, a) => m.or_else(|| a.as_ref().map(due_after)),
            },
        ),
        (ChangedField::Reminders, (!reminders.is_empty()).then(|| reminders.join("、"))),
        (ChangedField::Repeat, due.and_then(|d| d.repeat.as_ref().map(|r| repeat(r, d.usual())))),
        (ChangedField::Assignees, (!people.is_empty()).then(|| people.join("、"))),
        (ChangedField::Tags, (!t.tags.is_empty()).then(|| super::text::tag_names(&t.tags))),
        (ChangedField::Completions, t.completions.as_ref().map(|c| format!("{} 次", c.count))),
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

//! Each operation, as the writes it is made of.

use std::collections::BTreeSet;
use std::num::NonZeroU32;

use nexttodo_core::board::Now;
use nexttodo_core::model::{
    AiJob, Attachment, Completion, Completions, Dependency, Device, Effect, Filter, Folder, Holder, JobKind, JobState, JobText,
    LockRequest, Prefs, RepeatFrom, Role, SortKey, Tag, Task, Updated,
};
use nexttodo_core::ops::Op;
use nexttodo_core::tr;

use crate::error::ApiError;
use crate::store;

use super::check::{at_times, both_due, by_start, check_assignees, retag};
use super::{Cx, Side};

impl Cx<'_> {
    fn check_done_at(&self, at: i64) -> Result<(), ApiError> {
        if at < 0 {
            return Err(done_at_error(tr!("完成时间不能早于 1970-01-01")));
        }
        if at > self.now {
            return Err(done_at_error(tr!("完成时间不能晚于现在")));
        }
        Ok(())
    }

    pub(super) fn op(&mut self, op: &Op, local: &Now) -> Result<(), ApiError> {
        match op {
            Op::FolderCreate { id, name, parent_id, sort_key, color, icon } => {
                if store::folder_id_taken(self.c, *id)? {
                    return Err(ApiError::conflict(tr!("文件夹 ID 已存在")));
                }
                let owner = self.owner_in(*parent_id)?;
                let sort_key = match sort_key {
                    Some(k) => k.clone(),
                    None => SortKey::after(store::last_folder_key(self.c, &owner, *parent_id)?.as_ref()),
                };
                let f = Folder {
                    id: *id,
                    parent_id: *parent_id,
                    name: name.clone(),
                    sort_key,
                    color: *color,
                    icon: *icon,
                    created_at: self.now,
                    updated_at: self.now,
                };
                self.create_folder(f, &owner)
            }
            Op::FolderUpdate { id, name, parent_id, sort_key, color, icon } => {
                let (before, owner) = self.folder(*id)?;
                let mut f = before.clone();
                if let Some(name) = name {
                    f.name = name.clone();
                }
                if let Some(color) = color {
                    f.color = *color;
                }
                if let Some(icon) = icon {
                    f.icon = *icon;
                }
                if let Some(parent_id) = parent_id {
                    f.parent_id = *parent_id;
                }
                if let Some(k) = sort_key {
                    f.sort_key = k.clone();
                }
                self.update_folder(before, &owner, f)
            }
            Op::FolderDelete { id } => {
                let (_, owner) = self.folder(*id)?;
                self.delete_folder(*id, &owner)
            }
            Op::TaskCreate {
                id,
                title,
                folder_id,
                description,
                start,
                start_time,
                start_reminders,
                remind_at,
                due,
                due_after,
                sort_key,
                done,
                done_at,
                assignees,
                tags,
            } => {
                if store::task_id_taken(self.c, *id)? {
                    return Err(ApiError::conflict(tr!("事项 ID 已存在")));
                }
                if due.is_some() && due_after.is_some() {
                    return Err(both_due());
                }
                if let Some(at) = done_at {
                    self.check_done_at(*at)?;
                    if !done {
                        return Err(done_at_error(tr!("新建事项时，只有标为完成才能指定完成时间")));
                    }
                    if due.as_ref().is_some_and(|d| d.repeat.is_some()) {
                        return Err(done_at_error(tr!("重复的事项要修改完成记录里的日期")));
                    }
                }
                let owner = self.owner_in(*folder_id)?;
                let mut assignees = assignees.clone();
                assignees.sort();
                assignees.dedup();
                check_assignees(&self.space(&owner, *folder_id)?, &assignees)?;
                let sort_key = match sort_key {
                    Some(k) => k.clone(),
                    None => self.new_task_key(&owner, *folder_id)?,
                };
                let task = Task {
                    id: *id,
                    number: store::take_task_number(self.c, &owner)?,
                    folder_id: *folder_id,
                    title: title.clone(),
                    description: description.clone(),
                    done_at: done.then_some(done_at.unwrap_or(self.now)),
                    dropped: false,
                    start: start.clone(),
                    start_time: start_time.clone(),
                    start_reminders: by_start(start_time.as_ref(), start_reminders)?,
                    remind_at: at_times(remind_at),
                    due_after: due_after.clone(),
                    unlocked_on: None,
                    due: due.clone(),
                    completions: None,
                    sort_key,
                    assignees,
                    tags: retag(&[], tags, &[]),
                    created_at: self.now,
                    updated_at: self.now,
                    created_by: self.user.to_owned(),
                    updated_by: self.user.to_owned(),
                    created_via: self.via.clone(),
                    updated_via: self.via.clone(),
                };
                self.create_task(task, &owner)
            }
            Op::TaskUpdate {
                id,
                folder_id,
                title,
                description,
                start,
                start_time,
                start_reminders,
                remind_at,
                due,
                due_after,
                sort_key,
                done,
                done_at,
                today,
                occurrence,
                assign,
                unassign,
                tag,
                untag,
            } => {
                let (before, owner) = self.task(*id)?;
                let mut t = before.clone();
                if let Some(folder_id) = folder_id {
                    t.folder_id = *folder_id;
                }
                if let Some(title) = title {
                    t.title = title.clone();
                }
                if let Some(description) = description {
                    t.description = description.clone();
                }
                if let Some(start) = start {
                    // The time goes with the date; a new date keeps it.
                    t.start_time = t.start_time.take().filter(|_| start.is_some());
                    t.start = start.clone();
                }
                if let Some(time) = start_time {
                    t.start_time = time.clone();
                }
                match start_reminders {
                    Some(given) => t.start_reminders = by_start(t.start_time.as_ref(), given)?,
                    None => t.fit_start_reminders(),
                }
                if let Some(at) = remind_at {
                    t.remind_at = at_times(at);
                }
                match (due, due_after) {
                    (Some(_), Some(_)) => return Err(both_due()),
                    (Some(due), None) => {
                        t.due = due.clone();
                        t.due_after = None;
                        t.unlocked_on = None;
                    }
                    (None, Some(due_after)) => {
                        // Turned to or from counting after the prerequisites, the due date goes: given
                        // again when they are done, or now if they are. A due date of its own stays when
                        // there was no `due_after` to clear.
                        if t.due_after.is_some() != due_after.is_some() {
                            t.unlocked_on = None;
                            t.due = None;
                        }
                        t.due_after = due_after.clone();
                    }
                    (None, None) => {}
                }
                if let Some(k) = sort_key {
                    t.sort_key = k.clone();
                }
                if !assign.is_empty() || !unassign.is_empty() {
                    let target = if t.folder_id == before.folder_id { owner.clone() } else { self.owner_in(t.folder_id)? };
                    check_assignees(&self.space(&target, t.folder_id)?, assign)?;
                    let mut people: BTreeSet<String> = t.assignees.iter().chain(assign).cloned().collect();
                    people.retain(|u| !unassign.contains(u));
                    t.assignees = people.into_iter().collect();
                }
                if !tag.is_empty() || !untag.is_empty() {
                    t.tags = retag(&t.tags, tag, untag);
                }
                if let Some(at) = done_at {
                    self.check_done_at(*at)?;
                    if t.due.as_ref().is_some_and(|d| d.repeat.is_some()) {
                        return Err(done_at_error(tr!("重复的事项要修改完成记录里的日期")));
                    }
                    if *done == Some(false) || (*done != Some(true) && t.done_at.is_none()) {
                        return Err(done_at_error(tr!("只有已结束或标为完成的事项才能指定完成时间")));
                    }
                }
                let mut record = None;
                // Done from a list behind the task: that time of a repeating one is done already, or
                // gone (docs/api.md#改动).
                let behind = occurrence.as_ref().is_some_and(|o| before.occurrence().is_some_and(|was| was != *o));
                // Done once given up, it was done after all, ending when it did; not a time of a
                // repeating one a list behind showed, which giving it up ended (docs/api.md#改动).
                if *done == Some(true) && t.dropped && occurrence.is_none() {
                    t.dropped = false;
                } else if let Some(done) = done
                    && *done != t.done_at.is_some()
                    && !(*done && behind)
                {
                    t.dropped = false;
                    match t.due.as_mut().map(|d| (d.repeat.clone(), d)) {
                        // Done, a repeating task stays open, due next time; done the last time, it is
                        // done (docs/design/repeat.md#重复).
                        Some((Some(r), d)) if *done => {
                            let today = today
                                .as_ref()
                                .ok_or_else(|| ApiError::invalid(tr!("完成重复的事项需要给出今天的日期"), Some("today".into())))?;
                            let again = store::next_again(self.c, t.id, &d.date)?;
                            record = Some(Completion { task_id: t.id, due: d.date.clone(), done: today.clone(), again });
                            match r.next(&d.date, today) {
                                Some(next) => {
                                    // The start date keeps as far before it, at the same time (docs/design/dates.md#开始时间).
                                    t.start = t.start.as_ref().map(|s| d.next_start(s, t.start_time.as_ref(), &next));
                                    d.moved_on(next);
                                }
                                None => {
                                    d.repeat = None;
                                    t.done_at = Some(self.now);
                                }
                            }
                            let count = t.completions.as_ref().map_or(NonZeroU32::MIN, |c| c.count.saturating_add(1));
                            t.completions = Some(Completions { count, last: today.clone() });
                        }
                        _ => t.done_at = done.then_some(self.now),
                    }
                }
                if let Some(at) = done_at {
                    t.done_at = Some(*at);
                }
                self.update_task(before, &owner, t, None)?;
                match record {
                    Some(r) => self.record_completion(r),
                    None => Ok(()),
                }
            }
            Op::TaskDrop { id } => {
                let (before, owner) = self.task(*id)?;
                let mut t = before.clone();
                // Done already, it ends given up as it did.
                t.done_at = t.done_at.or(Some(self.now));
                t.dropped = true;
                // Given up for good, it has no next time (docs/design.md#放弃).
                if let Some(d) = &mut t.due {
                    d.repeat = None;
                }
                self.update_task(before, &owner, t, None)
            }
            Op::TaskDelete { id } => {
                self.task(*id)?;
                self.delete_task(*id)
            }
            Op::CompletionUpdate { task_id, due, again, done } => {
                let (before, owner) = self.task(*task_id)?;
                let old =
                    store::load_completion(self.c, *task_id, due, *again)?.ok_or_else(|| ApiError::not_found(tr!("该完成记录不存在")))?;
                super::check_completion_date(done).map_err(|e| ApiError::invalid(e, Some("done".into())))?;
                if done > &local.today {
                    return Err(ApiError::invalid(tr!("完成日期不能晚于今天"), Some("done".into())));
                }
                if *done == old.done {
                    return Ok(());
                }
                let latest = store::latest_completion(self.c, *task_id)?.as_ref() == Some(&old);
                let space = self.space(&owner, before.folder_id)?;
                let new = Completion { done: done.clone(), ..old.clone() };
                self.delete_completion(old, &space)?;
                self.record_completion(new)?;
                let mut t = before.clone();
                if let Some(c) = &mut t.completions {
                    c.last = store::latest_completion(self.c, *task_id)?.expect("just recorded").done;
                }
                if latest
                    && let Some(d) = &mut t.due
                    && let Some(r) = &d.repeat
                    && r.from == RepeatFrom::Done
                {
                    let date = if let Some(next) = r.next(due, done) {
                        next
                    } else {
                        d.repeat = None;
                        t.done_at = Some(self.now);
                        due.clone()
                    };
                    t.start = t.start.as_ref().map(|s| s.shifted(&d.date, &date));
                    d.date = date;
                }
                self.update_task(before, &owner, t, None)
            }
            Op::DepAdd { before, after } => {
                if before == after {
                    return Err(ApiError::invalid(tr!("事项不能依赖自己"), None));
                }
                let (b, b_owner) = self.task(*before)?;
                let (a, a_owner) = self.task(*after)?;
                let space = self.space(&b_owner, b.folder_id)?;
                if space != self.space(&a_owner, a.folder_id)? {
                    return Err(ApiError::invalid(tr!("只能连同一处的事项：私人的事项之间，或同一个共享的文件夹里的事项之间"), None));
                }
                if store::load_dependency(self.c, *before, *after)?.is_some() {
                    return Err(ApiError::conflict(tr!("该依赖已存在")));
                }
                self.create_dependency(Dependency { before: *before, after: *after, created_at: self.now }, &space)
            }
            Op::DepRemove { before, after } => {
                let (b, owner) = self.task(*before)?;
                let d = store::load_dependency(self.c, *before, *after)?.ok_or_else(|| ApiError::not_found(tr!("该依赖不存在")))?;
                let space = self.space(&owner, b.folder_id)?;
                self.delete_dependency(d, &space)
            }
            Op::AttachmentAdd { id, name, media_type, size, task_id, job_id } => {
                let holder = match (task_id, job_id) {
                    (Some(t), None) => Holder::Task(*t),
                    (None, Some(j)) => Holder::Job(*j),
                    _ => return Err(ApiError::invalid(tr!("附件要属于一个事项或一条 AI 整理请求：task_id 和 job_id 给且只给一个"), None)),
                };
                let side = self.holder_side(holder)?;
                match store::load_file(self.c, *id)? {
                    Some(f) if f.owner == self.user => {
                        if store::attachment_id_taken(self.c, *id)? {
                            return Err(ApiError::conflict(tr!("附件 ID 已存在")));
                        }
                        if f.media_type != *media_type || f.size != *size {
                            return Err(ApiError::invalid(tr!("附件的类型或大小和上传的文件不一致"), None));
                        }
                    }
                    _ => return Err(ApiError::file_missing()),
                }
                let a =
                    Attachment { id: *id, holder, name: name.clone(), media_type: media_type.clone(), size: *size, created_at: self.now };
                self.create_attachment(a, side)
            }
            Op::AttachmentUpdate { id, name, task_id } => {
                let (before, side) = self.attachment(*id)?;
                let mut a = before.clone();
                if let Some(name) = name {
                    a.name = name.clone();
                }
                if let Some(t) = task_id {
                    a.holder = Holder::Task(*t);
                }
                self.update_attachment(before, side, a)
            }
            Op::AttachmentDelete { id } => {
                let (a, side) = self.attachment(*id)?;
                self.delete_attachment(a, side)
            }
            Op::AiJobCreate { id, kind, text, local_time, folder_id, reminders, day, time, apply } => {
                if store::job_id_taken(self.c, *id)? {
                    return Err(ApiError::conflict(tr!("请求 ID 已存在")));
                }
                let kind = kind.unwrap_or_default();
                if day.is_some() && kind != JobKind::Organize {
                    return Err(ApiError::invalid(tr!("只有整理成事项的请求可以指定日历日期"), Some("day".into())));
                }
                if time.is_some() && day.is_none() {
                    return Err(ApiError::invalid(tr!("指定日历钟点时也要指定日期"), Some("time".into())));
                }
                if *apply && kind != JobKind::Tidy {
                    return Err(ApiError::invalid(tr!("只有整理文件夹的请求可以直接应用"), Some("apply".into())));
                }
                asks(kind, text)?;
                if let Some(f) = folder_id {
                    self.folder(*f)?;
                }
                self.create_job(AiJob {
                    id: *id,
                    folder_id: *folder_id,
                    kind,
                    text: text.clone(),
                    local_time: local_time.clone(),
                    day: day.clone(),
                    time: time.clone(),
                    apply: *apply,
                    to_tidy: false,
                    reminders: reminders.clone(),
                    state: JobState::Waiting,
                    error: None,
                    suggestions: None,
                    created_at: self.now,
                    updated_at: self.now,
                })
            }
            Op::AiJobRetry { id, text, folder_id, reminders } => {
                let before = self.job(*id)?;
                match before.state {
                    JobState::Failed | JobState::Ready => {}
                    JobState::Running => return Err(ApiError::conflict(tr!("正在整理，稍后再改"))),
                    JobState::Waiting => return Err(ApiError::conflict(tr!("这条请求已在等待整理"))),
                }
                let mut j = AiJob {
                    state: JobState::Waiting,
                    error: None,
                    suggestions: None,
                    to_tidy: false,
                    reminders: reminders.clone(),
                    ..before.clone()
                };
                if let Some(text) = text {
                    asks(j.kind, text)?;
                    j.text = text.clone();
                }
                if let Some(folder_id) = folder_id {
                    if let Some(f) = folder_id {
                        self.folder(*f)?;
                    }
                    j.folder_id = *folder_id;
                }
                let user = self.user;
                self.update_job(before, j, user)
            }
            Op::AiJobDelete { id, if_updated_at } => {
                let j = self.job(*id)?;
                if if_updated_at.is_some_and(|t| t != j.updated_at) {
                    return Err(ApiError::conflict(tr!("整理结果已更新")));
                }
                let user = self.user;
                self.delete_job(j, user)
            }
            Op::ShareAdd { folder_id, username, role } => {
                let (f, owner) = self.folder(*folder_id)?;
                if owner != self.user {
                    return Err(ApiError::forbidden(tr!("只有共享人能添加成员")));
                }
                let person = store::person_named(self.c, username)?
                    .ok_or_else(|| ApiError::not_found(tr!("没有用户“{{username}}”", username = username.trim())))?;
                if person.id == owner {
                    return Err(ApiError::invalid(tr!("不能共享给自己"), Some("username".into())));
                }
                let id = person.id.clone();
                self.add_member(&f, &owner, person)?;
                match role {
                    Some(Role::View) => self.set_role(&f, &owner, &id, Role::View),
                    Some(Role::Edit) | None => Ok(()),
                }
            }
            Op::ShareRemove { folder_id, user_id } => {
                let (f, owner) = self.seen_folder(*folder_id)?;
                if self.user != owner && self.user != user_id {
                    return Err(ApiError::forbidden(tr!("只有共享人能移除成员")));
                }
                self.remove_member(&f, &owner, user_id)
            }
            Op::ShareRole { folder_id, user_id, role } => {
                let (f, owner) = self.folder(*folder_id)?;
                if owner != self.user {
                    return Err(ApiError::forbidden(tr!("只有共享人能改成员的权限")));
                }
                self.set_role(&f, &owner, user_id, *role)
            }
            Op::TagRename { from, to } => self.retag_all(from, Some(to)),
            Op::TagDelete { name } => self.retag_all(name, None),
            Op::PrefsSet {
                language,
                reminders,
                accent,
                week_start,
                time_grid,
                holidays,
                holiday_region,
                lunar,
                task_colors,
                countdown,
                keep_done,
                add_to,
                new_tasks,
                hidden_from_next,
                calendar_only_mine,
                tidy_prompts,
                ai_pictures,
                tag_styles,
                filters,
                time_zone,
                system_language,
                if_unset,
            } => {
                let before = store::prefs(self.c, self.user)?;
                let mut p = before.clone();
                set(&mut p.language, language, *if_unset);
                set(&mut p.reminders, reminders, *if_unset);
                set(&mut p.accent, accent, *if_unset);
                set(&mut p.week_start, week_start, *if_unset);
                set(&mut p.time_grid, time_grid, *if_unset);
                set(&mut p.holidays, holidays, *if_unset);
                set(&mut p.holiday_region, holiday_region, *if_unset);
                set(&mut p.lunar, lunar, *if_unset);
                set(&mut p.task_colors, task_colors, *if_unset);
                set(&mut p.countdown, countdown, *if_unset);
                set(&mut p.keep_done, keep_done, *if_unset);
                set(&mut p.add_to, add_to, *if_unset);
                set(&mut p.new_tasks, new_tasks, *if_unset);
                set(&mut p.hidden_from_next, hidden_from_next, *if_unset);
                set(&mut p.calendar_only_mine, calendar_only_mine, *if_unset);
                set(&mut p.tidy_prompts, tidy_prompts, *if_unset);
                set(&mut p.ai_pictures, ai_pictures, *if_unset);
                set(&mut p.tag_styles, tag_styles, *if_unset);
                set(&mut p.filters, filters, *if_unset);
                set(&mut p.time_zone, time_zone, *if_unset);
                set(&mut p.system_language, system_language, *if_unset);
                self.set_prefs(before, p)
            }
            Op::DeviceSet { id, name, desktop, pin, locked, answered } => {
                let before = self.device(*id)?;
                let request = before.as_ref().and_then(|d| d.request.clone()).filter(|r| Some(r.at) != *answered);
                // As named by the user, which the device does not know: as the session it registers through
                // is named, kept while that is the session it was registered through.
                let alias = match &before {
                    Some(d) if store::device_session(self.c, *id)?.as_deref() == Some(self.token) => d.alias.clone(),
                    _ => store::session_name(self.c, self.token)?,
                };
                self.set_device(
                    before,
                    Device { id: *id, name: name.clone(), desktop: *desktop, pin: *pin, alias, locked: *locked, request },
                )?;
                Ok(store::link_device(self.c, *id, self.token)?)
            }
            Op::DeviceAlias { id, alias } => {
                let before = self.device(*id)?.ok_or_else(|| ApiError::not_found(tr!("这台设备已不在列表里")))?;
                self.set_device(Some(before.clone()), Device { alias: alias.clone(), ..before })
            }
            Op::DeviceRequest { id, lock, by, at } => {
                let before = self.device(*id)?.ok_or_else(|| ApiError::not_found(tr!("这台设备已不在列表里")))?;
                if *lock && !before.pin && !store::has_password(self.c, self.user)? {
                    return Err(ApiError::invalid(tr!("这台设备没开隐私锁，账号又没有密码，锁上后就只能远程解开"), None));
                }
                let request = LockRequest { lock: *lock, by: by.clone(), at: *at };
                self.set_device(Some(before.clone()), Device { request: Some(request), ..before })
            }
            Op::DeviceRemove { id } => match self.device(*id)? {
                Some(d) => self.delete_device(d),
                None => Ok(()),
            },
            Op::Undo { mutation } => self.undo(*mutation),
        }
    }
}

/// Sets `field` to what `to` gives, if anything; with `if_unset`, only if it is not set yet.
impl Cx<'_> {
    pub(super) fn set_prefs(&mut self, before: Prefs, after: Prefs) -> Result<(), ApiError> {
        if after == before {
            return Ok(());
        }
        store::set_prefs(self.c, self.user, &after)?;
        let me = Side::of(vec![self.user.to_owned()]);
        self.push(Effect::Prefs(Updated { before: Box::new(before), after: Box::new(after) }), me.clone(), me, false);
        Ok(())
    }

    /// Puts tag `to` in place of `tag` on the tasks the user sees, or with none takes it off: those
    /// where they can only view them keep it. The user's style for it follows, and so do their kept
    /// filters when it is renamed: deleted, a filter keeps it, rather than show more than it did
    /// (docs/design/tags.md#颜色和日历标记).
    fn retag_all(&mut self, tag: &Tag, to: Option<&Tag>) -> Result<(), ApiError> {
        if to == Some(tag) {
            return Ok(());
        }
        for (before, owner) in store::tagged_tasks(self.c, self.user, tag)? {
            if self.place(&owner, before.folder_id)?.edits(self.user) {
                let after = Task { tags: renamed(&before.tags, tag, to), ..before.clone() };
                self.update_task(before, &owner, after, None)?;
            }
        }
        let before = store::prefs(self.c, self.user)?;
        let mut p = before.clone();
        p.tag_styles = p.tag_styles.map(|s| s.renamed(tag, to));
        if let (Some(filters), Some(_)) = (&p.filters, to) {
            let kept: Vec<Filter> = filters.get().iter().map(|f| Filter { tags: renamed(&f.tags, tag, to), ..f.clone() }).collect();
            p.filters = Some(kept.try_into().expect("as many, each named once still"));
        }
        self.set_prefs(before, p)
    }
}

/// `tags` with `to` in place of `tag`, or without it, each once.
fn renamed(tags: &[Tag], tag: &Tag, to: Option<&Tag>) -> Vec<Tag> {
    let mut kept: Vec<Tag> = Vec::new();
    for t in tags.iter().filter_map(|t| if t == tag { to } else { Some(t) }) {
        if !kept.contains(t) {
            kept.push(t.clone());
        }
    }
    kept
}

fn set<T: Clone>(field: &mut Option<T>, to: &Option<Option<T>>, if_unset: bool) {
    if let Some(to) = to
        && !(if_unset && field.is_some())
    {
        field.clone_from(to);
    }
}

/// Whether a job of `kind` says what to do with `text`: a tidying has to, an organizing may leave it
/// to its pictures, which only running it can tell the model sees.
fn asks(kind: JobKind, text: &JobText) -> Result<(), ApiError> {
    if kind == JobKind::Tidy && text.as_str().trim().is_empty() {
        return Err(ApiError::invalid(tr!("要求不能为空"), Some("text".into())));
    }
    Ok(())
}

fn done_at_error(message: String) -> ApiError {
    ApiError::invalid(message, Some("done_at".into()))
}

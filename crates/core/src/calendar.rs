//! What the user is to do each day, and in shared folders others too (docs/design/sharing.md): the
//! agenda the `agenda` tool and the Android widget give. The web app has a TypeScript twin, `apps/web/src/domain/calendar.ts`; both are checked
//! against `fixtures/board.json`.

use std::collections::BTreeMap;

use crate::board::Board;
use crate::model::{Completion, Date, Task};

/// A task due on a day: when it is due now, or, `later`, a time a repeating one will be due after that.
pub struct DueOn<'a> {
    pub task: &'a Task,
    pub later: bool,
}

/// The tasks on the user's calendar due from `from` to `to`, both in, by day: those with a time first by the time,
/// then in folder order and manual order. A repeating one is due again each time on from its due
/// date, as if done on the day, up to the day it repeats until.
pub fn due_between<'a>(b: &Board<'a>, from: &Date, to: &Date) -> BTreeMap<Date, Vec<DueOn<'a>>> {
    let mut tasks: Vec<&Task> = b.tasks().filter(|t| t.done_at.is_none() && b.on_calendar(t)).collect();
    b.sort(&mut tasks);
    let mut days: BTreeMap<Date, Vec<DueOn>> = BTreeMap::new();
    for task in tasks {
        let Some(due) = &task.due else { continue };
        if (from..=to).contains(&&due.date) {
            days.entry(due.date.clone()).or_default().push(DueOn { task, later: false });
        }
        // As it goes on when done each time.
        let mut at = due.clone();
        while let Some(next) = at.repeat.as_ref().and_then(|r| r.next(&at.date, &at.date)).filter(|next| next <= to) {
            if next >= *from {
                days.entry(next.clone()).or_default().push(DueOn { task, later: true });
            }
            at.moved_on(next);
        }
    }
    for list in days.values_mut() {
        // Stable: in folder order and manual order at the same time.
        list.sort_by_key(|d| d.task.due.as_ref().and_then(|due| due.at.as_ref()).map_or("24:00", |at| at.time.as_str()));
    }
    days
}

/// Something due on a day that has ended: a task done or given up, or, with its `record`, a time a
/// repeating one was done.
pub struct DoneOn<'a> {
    pub task: &'a Task,
    pub record: Option<&'a Completion>,
}

/// The record of the time that ended `task`, done for good the last time it repeated: its due date stays
/// that time's, and that time done more than once, the record is the latest. None for a task given up,
/// which was not done; the times it was done before were.
pub fn ending_record<'a>(b: &Board<'a>, task: &Task) -> Option<&'a Completion> {
    if task.done_at.is_none() || task.dropped {
        return None;
    }
    let due = &task.due.as_ref()?.date;
    b.completions().iter().filter(|r| r.task_id == task.id && r.due == *due).max_by_key(|r| r.again)
}

/// What was due from `from` to `to`, both in, and has ended, by the day it was due, as the calendar's
/// month with titles shows it: the tasks on the user's calendar done or given up, and the times repeating ones were done,
/// but for the one that ended a task, which is there as the task. Those with a time first by the time,
/// then the tasks in folder order and manual order, then the times.
pub fn ended_between<'a>(b: &Board<'a>, from: &Date, to: &Date) -> BTreeMap<Date, Vec<DoneOn<'a>>> {
    let within = |d: &Date| (from..=to).contains(&d);
    let mut ended: Vec<&Task> =
        b.tasks().filter(|t| t.done_at.is_some() && b.on_calendar(t) && t.due.as_ref().is_some_and(|d| within(&d.date))).collect();
    b.sort(&mut ended);
    let mut days: BTreeMap<Date, Vec<DoneOn>> = BTreeMap::new();
    let mut ending = Vec::new();
    for task in ended {
        days.entry(task.due.as_ref().expect("filtered").date.clone()).or_default().push(DoneOn { task, record: None });
        ending.extend(ending_record(b, task));
    }
    for record in b.completions() {
        let Some(task) = b.task(record.task_id).filter(|t| b.on_calendar(t)) else { continue };
        if within(&record.due) && !ending.iter().any(|e| std::ptr::eq(*e, record)) {
            days.entry(record.due.clone()).or_default().push(DoneOn { task, record: Some(record) });
        }
    }
    for list in days.values_mut() {
        list.sort_by_key(|d| d.task.due.as_ref().and_then(|due| due.at.as_ref()).map_or("24:00", |at| at.time.as_str()));
    }
    days
}

/// What is due over some days, and what is overdue before them.
pub struct Agenda<'a> {
    /// The open tasks on the user's calendar due before today and before the days, in the order of `Board::by_due`.
    pub overdue: Vec<&'a Task>,
    /// The days with something due.
    pub days: BTreeMap<Date, Vec<DueOn<'a>>>,
}

/// The agenda for `days` days, 1 or more, from `from`, which may be before the board's today: the days
/// before it have what is overdue from then on.
pub fn agenda<'a>(b: &Board<'a>, from: &Date, days: u32) -> Agenda<'a> {
    let before = from.min(&b.now().today);
    let mut overdue: Vec<&Task> =
        b.tasks().filter(|t| t.done_at.is_none() && b.on_calendar(t) && t.due.as_ref().is_some_and(|d| d.date < *before)).collect();
    b.by_due(&mut overdue);
    Agenda { overdue, days: due_between(b, from, &from.plus(days - 1)) }
}

//! When to remind of the user's tasks (docs/design/dates.md#提醒) and what a reminder says, as the web
//! app's `domain/reminders.ts` has it: for the email reminders the server sends (docs/design/email.md).
//! `fixtures/board.json` holds both to the same.

use crate::board::Board;
use crate::i18n;
use crate::model::{Date, Remind, RemindOn, Task, Time};
use crate::repeat::{day_number, parts};
use crate::tr;

/// Where the user is: their local dates and times as moments, milliseconds since 1970-01-01, and back.
pub trait Zone {
    /// The moment it is `time` on `date`; of a time the clocks skip, as long after it as they skip,
    /// and of one they go through twice, the first, as browsers have it. None out of the zone's range.
    fn moment(&self, date: &Date, time: &Time) -> Option<i64>;
    /// The date at moment `ms`, at most a month before one `moment` gave; none before the first date
    /// there is.
    fn date(&self, ms: i64) -> Option<Date>;
}

/// A reminder of an unfinished task of the user's: when it comes, and what it says under the title.
pub struct Reminder<'a> {
    pub task: &'a Task,
    /// Milliseconds since 1970-01-01.
    pub at: i64,
    pub body: String,
}

/// Every reminder there is, those past too, earliest first.
pub fn reminders<'a>(b: &Board<'a>, zone: &impl Zone) -> Vec<Reminder<'a>> {
    let mut all: Vec<Reminder> = b.tasks().flat_map(|t| reminders_of(b, t, zone)).collect();
    all.sort_by_key(|r| r.at);
    all
}

/// A due date or a start, which reminders go by.
struct Until<'t> {
    date: &'t Date,
    time: Option<&'t Time>,
    /// Whether it is the start, not the due date.
    starts: bool,
}

/// The reminders of `t`, one at each moment, but for those before the first date there is.
fn reminders_of<'a>(b: &Board<'a>, t: &'a Task, zone: &impl Zone) -> Vec<Reminder<'a>> {
    if t.done_at.is_some() || !b.mine(t) {
        return Vec::new();
    }
    let due = t.due.as_ref().map(|d| Until { date: &d.date, time: d.at.as_ref().map(|a| &a.time), starts: false });
    let start = t.start.as_ref().map(|date| Until { date, time: t.start_time.as_ref(), starts: true });
    // What a moment says is what the first of its reminders, by the due date, the start or at a time
    // of its own, goes by.
    let mut moments: Vec<(i64, Option<&Until>)> = Vec::new();
    let mut add = |at: Option<i64>, says| {
        if let Some(at) = at
            && !moments.iter().any(|&(m, _)| m == at)
        {
            moments.push((at, says));
        }
    };
    if let (Some(d), Some(u)) = (&t.due, &due) {
        for r in d.reminders() {
            add(remind_at(zone, u, &r), Some(u));
        }
    }
    if let Some(u) = &start {
        for r in &t.start_reminders {
            add(remind_at(zone, u, r), Some(u));
        }
    }
    for r in &t.remind_at {
        add(zone.moment(&r.date, &r.time), due.as_ref());
    }
    let place = t.folder_id.map(|f| b.place(f));
    let times = t
        .due
        .as_ref()
        .filter(|d| d.repeat.is_some())
        .and(t.completions.as_ref())
        .map(|c| tr!("已完成 {{count}} 次", count = c.count.get()));
    moments
        .into_iter()
        .filter_map(|(at, says)| {
            let today = zone.date(at)?;
            let when = says.map(|u| {
                let when = format_due(u.date, u.time, &today);
                i18n::upper_first(&match (u.starts, u.time.is_some()) {
                    (false, true) => tr!("{{when}} 截止", when = when),
                    (false, false) => tr!("{{when}}截止", when = when),
                    (true, true) => tr!("{{when}} 开始", when = when),
                    (true, false) => tr!("{{when}}开始", when = when),
                })
            });
            let body = [when, place.clone(), times.clone()].into_iter().flatten().collect::<Vec<_>>().join(" · ");
            Some(Reminder { task: t, at, body })
        })
        .collect()
}

/// When reminder `r` of `u` comes.
fn remind_at(zone: &impl Zone, u: &Until, r: &Remind) -> Option<i64> {
    match r {
        Remind::Before(b) => deadline(zone, u).map(|d| d - i64::from(b.before) * 60_000),
        Remind::On(RemindOn { days, time }) => zone.moment(&u.date.minus(*days), time),
    }
}

/// The time given, or the end of the day for a date alone.
fn deadline(zone: &impl Zone, u: &Until) -> Option<i64> {
    match u.time {
        Some(time) => zone.moment(u.date, time),
        None => zone.moment(&u.date.plus(1), &Time::try_from("00:00".to_owned()).expect("a time of day")),
    }
}

/// `今天 18:00`, `明天`, `周五`, `11月20日 18:00`, `2027年3月15日`, as of `today`, in the language spoken
/// as the web app's `formatDue` writes them: `today 18:00`, `Fri`, `Mar 15, 2027`.
fn format_due(date: &Date, time: Option<&Time>, today: &Date) -> String {
    let time = time.map_or_else(String::new, |t| format!(" {}", t.as_str()));
    // From Monday, 0; 1970-01-01 was a Thursday.
    let weekday = |d: &Date| (day_number(parts(d)) + 3).rem_euclid(7);
    match date.days_after(today) {
        0 => tr!("今天{{time}}", time = time),
        -1 => tr!("昨天{{time}}", time = time),
        1 => tr!("明天{{time}}", time = time),
        days if days > 1 && days < 7 - weekday(today) => format!("{}{time}", i18n::weekday_of(date)),
        _ => format!("{}{time}", i18n::date(date, parts(today).0)),
    }
}

//! Dates, reminders and repeats as tools and models write them, made into a task's (docs/design/dates.md).

use nexttodo_core::board::Now;
use nexttodo_core::holidays::Region;
use nexttodo_core::model::{
    Date, Due, DueAfter, Every, Misfit, Monthdays, Period, Remind, RemindAt, RemindBefore, RemindOn, Repeat, RepeatFrom, Time,
};
use nexttodo_core::tr;

use super::args::{DueAfterText, Monthly, PeriodText, RepeatText, WhenText};
use crate::error::ApiError;
use crate::mutate;

/// The date and time `w` stands for `now`, of a task repeating `monthly` if it is; `field` is where it
/// was given.
pub(crate) fn when(w: WhenText, now: &Now, monthly: Option<Monthly>, field: &str) -> Result<(Date, Option<Time>), ApiError> {
    Ok((w.date(now, monthly).map_err(|m| ApiError::invalid(m, Some(field.into())))?, w.time))
}

/// The days of every lunar month a repeat goes on, if that is what it does.
pub(super) fn lunar_days(every: Every, period: Period) -> Option<Monthdays> {
    match period {
        Period::LunarMonth(days) if every.get() == 1 => Some(days),
        _ => None,
    }
}

pub(super) fn due(due: Option<(Date, Option<Time>)>, remind: Vec<Remind>, repeat: Option<Repeat>) -> Result<Option<Due>, ApiError> {
    match (due, repeat) {
        (None, _) if !remind.is_empty() => Err(ApiError::invalid(tr!("设置提醒需要截止时间"), Some("remind".into()))),
        (None, None) => Ok(None),
        (None, Some(_)) => Err(no_due_to_repeat()),
        (Some((date, time)), repeat) => {
            let remind = on_days(remind, time.is_some());
            Due::new(date, time, remind, repeat).map(Some).map_err(|m| ApiError::invalid(m, Some("due".into())))
        }
    }
}

fn no_due_to_repeat() -> ApiError {
    ApiError::invalid(tr!("设置重复需要截止时间"), Some("repeat".into()))
}

/// When the day is all there is, as long before as whole days, which is how models and people say a
/// reminder for a date (`1d`), at 09:00 so many days before, as the app's custom reminder has it.
pub(super) fn on_days(remind: Vec<Remind>, timed: bool) -> Vec<Remind> {
    if timed {
        return remind;
    }
    let nine = || Time::try_from("09:00".to_owned()).expect("a time of day");
    remind
        .into_iter()
        .map(|r| match r {
            Remind::Before(RemindBefore { before }) if before % 1440 == 0 => Remind::On(RemindOn { days: before / 1440, time: nine() }),
            r => r,
        })
        .collect()
}

/// A repeat as a tool or a model gives it.
pub(crate) struct RepeatGiven {
    pub rule: Option<RepeatText>,
    pub from: Option<RepeatFrom>,
    pub until: Option<Date>,
    /// The account's, for 每个法定工作日.
    pub region: Region,
}

/// A new task's due date as a plan gives it: a date, or some days after its prerequisites are done.
pub(crate) fn new_due(
    due_text: Option<WhenText>,
    after: Option<DueAfterText>,
    remind: Vec<Remind>,
    repeat_given: RepeatGiven,
    start: Option<&Date>,
    now: &Now,
) -> Result<(Option<Due>, Option<DueAfter>), ApiError> {
    let said = due_text.as_ref().and_then(WhenText::lunar_day);
    let days = repeat_given.rule.and_then(|r| match r.period {
        PeriodText::Is(period) => lunar_days(r.every, period),
        PeriodText::LunarDueDay | PeriodText::LegalWorkdays => None,
    });
    let monthly = days.map(|days| Monthly { days, start });
    let due_at = due_text.map(|d| when(d, now, monthly, "due")).transpose()?;
    let repeat = repeat(repeat_given, due_at.as_ref().map(|(date, _)| (date, said)))?;
    match (due_at, after) {
        (due_at, None) => Ok((due(due_at, remind, repeat)?, None)),
        (Some(_), Some(_)) => Err(mutate::both_due()),
        (None, Some(_)) if repeat.is_some() => Err(repeating_after()),
        (None, Some(a)) => Ok((None, Some(due_after(a.days, a.time, remind)?))),
    }
}

/// The reminders by the start and at times of their own given, for a task starting on `start`, at its
/// time if any, as a change keeps them: the times as `now` has them.
pub(crate) fn others(
    by_start: Vec<Remind>,
    at: Vec<WhenText>,
    start: Option<(&Date, Option<&Time>)>,
    now: &Now,
) -> Result<(Vec<Remind>, Vec<RemindAt>), ApiError> {
    let at = at
        .into_iter()
        .map(|w| {
            let (date, time) = when(w, now, None, "remind")?;
            Ok(RemindAt { date, time: time.expect("read with its time") })
        })
        .collect::<Result<Vec<_>, ApiError>>()?;
    let by_start = match start {
        Some((_, time)) => nexttodo_core::model::start_reminders(time, on_days(by_start, time.is_some()))
            .map_err(|m| ApiError::invalid(m, Some("remind".into())))?,
        None if by_start.is_empty() => by_start,
        None => return Err(ApiError::invalid(tr!("按开始时间算的提醒（start …）需要开始时间"), Some("remind".into()))),
    };
    Ok((by_start, mutate::at_times(&at)))
}

pub(super) fn due_after(days: u16, time: Option<Time>, remind: Vec<Remind>) -> Result<DueAfter, ApiError> {
    let remind = on_days(remind, time.is_some());
    DueAfter::new(days, time, remind).map_err(|m| ApiError::invalid(m, Some("due_after".into())))
}

pub(super) fn repeating_after() -> ApiError {
    ApiError::invalid(tr!("前置完成后几天内的截止不能重复：重复要从一个具体的截止日期往后推"), Some("repeat".into()))
}

/// The repeat given, from the due date and on and on unless said, of a task due on `due`, a date and
/// the day of the lunar month it was given as, if it was: 三十 in a month of 29 days is still 三十.
pub(super) fn repeat(given: RepeatGiven, due: Option<(&Date, Option<u32>)>) -> Result<Option<Repeat>, ApiError> {
    let RepeatGiven { rule, from, until, region } = given;
    let r = match (rule, from, &until) {
        (None, Some(_), _) => return Err(ApiError::invalid(tr!("repeat_from 只能和 repeat 一起给"), Some("repeat_from".into()))),
        (None, _, Some(_)) => return Err(ApiError::invalid(tr!("repeat_until 只能和 repeat 一起给"), Some("repeat_until".into()))),
        (None, None, None) => return Ok(None),
        (Some(r), ..) => r,
    };
    let period = match r.period {
        PeriodText::Is(period) => period,
        PeriodText::LegalWorkdays => Period::LegalWorkdays(region),
        PeriodText::LunarDueDay => {
            let (date, said) = due.ok_or_else(no_due_to_repeat)?;
            let off = || ApiError::invalid(Misfit::OffTable.to_string(), Some("repeat".into()));
            let day = match said {
                Some(day) => day,
                None => date.lunar().ok_or_else(off)?.day,
            };
            Period::LunarMonth(Monthdays::lunar(vec![u8::try_from(day).expect("1–30")]).expect("a day of a lunar month"))
        }
    };
    Ok(Some(Repeat { every: r.every, period, from: from.unwrap_or(RepeatFrom::Due), until, moved_from: None }))
}

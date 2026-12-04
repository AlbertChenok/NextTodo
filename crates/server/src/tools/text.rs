//! Text output: short Chinese lines meant for people and agents alike. See `docs/agent.md`.

use nexttodo_core::board::{Board, Status};
use nexttodo_core::holidays::Region;
use nexttodo_core::lunar;
use nexttodo_core::model::{
    AiJob, Date, DefaultReminders, Due, DueAfter, Language, Period, Prefs, Remind, RemindBefore, RemindOn, Repeat, RepeatFrom, Tag,
    TagStyle, Task, Time, WeekStart, Weekdays,
};

use super::args::remind_text;
use serde_json::{Value, json};

/// How much of a title is shown where a task is only mentioned, not listed.
pub(super) const SHORT: usize = 30;

/// `[可做]`, `[等 2 项]`, `[2026-11-14 09:30 开始]`, both `[等 2 项，2026-11-14 开始]`, `[已完成]` or `[已放弃]`.
pub fn status_tag(b: &Board, t: &Task) -> String {
    let start = || format!("{} 开始", start(t).expect("a start to wait for"));
    match b.status(t) {
        Status::Ready => "[可做]".into(),
        Status::Waiting { on, not_started: false } => format!("[等 {on} 项]"),
        Status::Waiting { on: 0, not_started: true } => format!("[{}]", start()),
        Status::Waiting { on, not_started: true } => format!("[等 {on} 项，{}]", start()),
        Status::Done => "[已完成]".into(),
        Status::Dropped => "[已放弃]".into(),
    }
}

/// When it starts, `2026-11-14` or `2026-11-14 09:30`, if it has a start.
pub fn start(t: &Task) -> Option<String> {
    Some(moment(t.start.as_ref()?, t.start_time.as_ref()))
}

/// `2026-11-14`, or `2026-11-14 09:30` with a time.
pub fn moment(date: &Date, time: Option<&Time>) -> String {
    time.map_or_else(|| date.as_str().to_owned(), |time| format!("{} {}", date.as_str(), time.as_str()))
}

/// A reminder by the due as the app writes it: `截止时`, `提前 90 分钟`, `提前 3 小时`, `提前 2 天`,
/// `当天 09:00`, `前一天 20:00`, `提前 3 天 09:00`.
pub fn remind(r: &Remind) -> String {
    anchored(r, "截止时", "提前", "")
}

/// One by the start: `开始时`, `开始前 90 分钟`, `开始当天 09:00`, `开始前一天 20:00`, `开始前 3 天 09:00`.
pub fn start_remind(r: &Remind) -> String {
    anchored(r, "开始时", "开始前", "开始")
}

fn anchored(r: &Remind, at: &str, before: &str, day: &str) -> String {
    match r {
        Remind::Before(RemindBefore { before: 0 }) => at.into(),
        Remind::Before(RemindBefore { before: m }) if m % 1440 == 0 => format!("{before} {} 天", m / 1440),
        Remind::Before(RemindBefore { before: m }) if m % 60 == 0 => format!("{before} {} 小时", m / 60),
        Remind::Before(RemindBefore { before: m }) => format!("{before} {m} 分钟"),
        Remind::On(RemindOn { days: 0, time }) => format!("{day}当天 {}", time.as_str()),
        Remind::On(RemindOn { days: 1, time }) => format!("{day}前一天 {}", time.as_str()),
        Remind::On(RemindOn { days, time }) => format!("{before} {days} 天 {}", time.as_str()),
    }
}

/// The settings that go with the account (docs/ui/settings.md#跟着账号的设置), a line each, and as the
/// `set_prefs` tool takes them, with the defaults of those not set.
pub fn prefs(p: &Prefs, b: &Board) -> (Vec<String>, Value) {
    let defaults = p.reminders.clone().unwrap_or_else(|| DefaultReminders::new(Vec::new(), Vec::new()).expect("none"));
    let timed: Vec<Remind> = defaults.timed().iter().cloned().map(Remind::Before).collect();
    let dated: Vec<Remind> = defaults.dated().iter().cloned().map(Remind::On).collect();
    let listed = |rs: &[Remind]| if rs.is_empty() { "不提醒".to_owned() } else { rs.iter().map(remind).collect::<Vec<_>>().join("、") };
    let accent = p.accent.map_or_else(|| "emerald".to_owned(), String::from);
    let on = |v: Option<bool>| v.unwrap_or(true);
    let words = |v: bool| if v { "开" } else { "关" };
    let keep_done = p.keep_done.map_or(0, u8::from);
    // A folder fixed and since deleted or no longer shared: there is no path to it.
    let gone = p.add_to.as_ref().is_some_and(|a| a.folder.is_some_and(|id| b.folder(id).is_none()));
    let add_to = p.add_to.as_ref().filter(|_| !gone).map(|a| b.path(a.folder));
    let tidy = p.tidy_prompts();
    // Those still shared with the user; one they have left is no longer anything.
    let only_mine: Vec<String> =
        p.calendar_only_mine.iter().flatten().filter(|&&id| b.folder(id).is_some()).map(|&id| b.path(Some(id))).collect();
    // As `set_prefs` takes them: folders by path, those gone left out (docs/design/tags.md#保存的筛选).
    let filters: Vec<(&str, Vec<String>, &[Tag])> = p
        .filters
        .iter()
        .flat_map(|f| f.get())
        .map(|f| {
            (f.name.as_str(), f.folders.iter().filter(|&&id| b.folder(id).is_some()).map(|&id| b.path(Some(id))).collect(), &f.tags[..])
        })
        .collect();
    let styles = p.tag_styles.as_ref().map_or(&[][..], |s| s.get());
    let style_text = |s: &TagStyle| {
        let parts: Vec<String> = s.color.map(String::from).into_iter().chain(s.mark.then(|| "在月历上标出".to_owned())).collect();
        format!("#{}（{}）", s.name.as_str(), parts.join("，"))
    };
    let filter_text = |(name, folders, tags): &(&str, Vec<String>, &[Tag])| {
        let parts: Vec<String> = folders.iter().cloned().chain(tags.iter().map(|t| format!("#{}", t.as_str()))).collect();
        format!("{name}（{}）", parts.join("、"))
    };
    let lines = vec![
        format!(
            "语言：{}",
            match p.language {
                None => "跟随系统",
                Some(Language::Zh) => "简体中文",
                Some(Language::En) => "English",
            }
        ),
        format!("有具体时间的事项默认提醒：{}", listed(&timed)),
        format!("只有日期的事项默认提醒：{}", listed(&dated)),
        format!("主题色：{accent}"),
        format!("一周的第一天：{}", if p.week_start == Some(WeekStart::Sunday) { "周日" } else { "周一" }),
        format!("时间轴视图：{}", words(on(p.time_grid))),
        format!("节假日：{}", p.marked_region().map_or("不标", Region::name)),
        format!("农历：{}", words(on(p.lunar))),
        format!("事项用文件夹的颜色：{}", words(on(p.task_colors))),
        format!("倒数日：{}", words(p.countdown == Some(true))),
        format!("保留最近完成的事项：{keep_done} 项"),
        format!("快速添加到：{}", if gone { "固定的文件夹已不在，改用默认位置" } else { add_to.as_deref().unwrap_or("上次选的文件夹") }),
        format!("日历里只列我的事项的共享文件夹：{}", if only_mine.is_empty() { "无".to_owned() } else { only_mine.join("、") }),
        format!(
            "AI 整理的快捷指令：{}",
            if tidy.is_empty() { "无".to_owned() } else { tidy.iter().map(|t| t.name.as_str()).collect::<Vec<_>>().join("、") }
        ),
        format!(
            "保存的筛选：{}",
            if filters.is_empty() { "无".to_owned() } else { filters.iter().map(filter_text).collect::<Vec<_>>().join("；") }
        ),
        format!(
            "标签的颜色和标记：{}",
            if styles.is_empty() { "无".to_owned() } else { styles.iter().map(style_text).collect::<Vec<_>>().join("、") }
        ),
    ];
    let mut data = json!({
        "language": p.language,
        "remind_timed": timed.iter().map(remind_text).collect::<Vec<_>>(),
        "remind_dated": dated.iter().map(remind_text).collect::<Vec<_>>(),
        "accent": accent,
        "week_start": p.week_start.unwrap_or(WeekStart::Monday),
        "time_grid": on(p.time_grid),
        "holidays": on(p.holidays),
        "holiday_region": p.region(),
        "lunar": on(p.lunar),
        "task_colors": on(p.task_colors),
        "countdown": p.countdown == Some(true),
        "keep_done": keep_done,
        "add_to": add_to,
        "calendar_only_mine": only_mine,
        "tidy_prompts": tidy,
        "filters": filters.iter().map(|(name, folders, tags)| json!({ "name": name, "folders": folders, "tags": tags })).collect::<Vec<_>>(),
        "tag_styles": styles,
    });
    if gone {
        data["add_to_gone"] = true.into();
    }
    (lines, data)
}

/// All its reminders, as the app writes them: by the due, by the start, then at times of their own
/// (`2026-12-15 10:00`).
pub fn reminders(t: &Task) -> Vec<String> {
    let at = t.remind_at.iter().map(|r| moment(&r.date, Some(&r.time)));
    t.reminders().iter().map(remind).chain(t.start_reminders.iter().map(start_remind)).chain(at).collect()
}

/// `2026-11-20 18:00`, with how it repeats: `2026-11-20，每周`, `2026-11-20，每天，到 2026-12-19`,
/// `2026-12-18，每月（只改这一次，原为 2026-12-15）`; by the lunar calendar with the lunar date too,
/// `2027-09-15（农历八月十五），每年农历八月十五`.
pub fn due(d: &Due) -> String {
    let mut s = d.date.as_str().to_owned();
    if let Some(at) = &d.at {
        s += &format!(" {}", at.time.as_str());
    }
    if let Some(r) = &d.repeat {
        if matches!(r.period, Period::LunarMonth(_)) {
            s += &format!("（农历{}）", d.date.lunar().expect("a lunar repeat's due date is in the table"));
        }
        s += &format!("，{}", repeat(r, d.usual()));
        if let Some(from) = &r.moved_from {
            s += &format!("（只改这一次，原为 {}）", from.as_str());
        }
    }
    s
}

/// `前置完成后 3 天内`, `前置完成当天 18:00`.
pub fn due_after(a: &DueAfter) -> String {
    let days = if a.days == 0 { "前置完成当天".to_owned() } else { format!("前置完成后 {} 天内", a.days) };
    a.at.as_ref().map_or(days.clone(), |at| format!("{days} {}", at.time.as_str()))
}

/// When a task is due: `2026-11-20 18:00`, as `due` writes it, `2026-12-24（前置完成后 30 天内）` once its
/// prerequisites gave it the date, `前置完成后 30 天内` before.
pub fn deadline(t: &Task) -> Option<String> {
    match (&t.due, &t.due_after) {
        (Some(d), Some(a)) => Some(format!("{}（{}）", due(d), due_after(a))),
        (Some(d), None) => Some(due(d)),
        (None, Some(a)) => Some(due_after(a)),
        (None, None) => None,
    }
}

/// `每天`, `每 2 周`, `每个工作日`, `每个法定工作日`, `每 2 周的周二、四`, `每月 1、15 号`, `每年`, `每 3 个月，从完成那天算`,
/// `每天，到 2026-12-19`; by the lunar calendar, `农历每月初一、十五`, `每年农历八月十五`, its month that of
/// the task `due`. The web app's `repeatLabel` has them so too, but for the last day.
pub fn repeat(r: &Repeat, due: &Date) -> String {
    let every = match (r.every.get(), r.period) {
        (n, Period::LunarMonth(days)) => {
            let days: Vec<String> = Vec::from(days).into_iter().map(|d| lunar::day_name(d.into())).collect();
            let days = days.join("、");
            let month = || lunar::month_name(due.lunar().expect("a lunar repeat's due date is in the table").month);
            match n {
                1 => format!("农历每月{days}"),
                12 => format!("每年农历{}{days}", month()),
                n if n % 12 == 0 => format!("每 {} 年的农历{}{days}", n / 12, month()),
                n => format!("农历每 {n} 个月的{days}"),
            }
        }
        (1, Period::Week(Some(Weekdays::WORKDAYS))) => "每个工作日".to_owned(),
        (_, Period::LegalWorkdays(Region::CHINA)) => "每个法定工作日".to_owned(),
        (_, Period::LegalWorkdays(region)) => format!("每个法定工作日（{}）", region.name()),
        (n, Period::Week(Some(days))) => {
            let names: Vec<&str> =
                (0..7).filter(|&i| days.has(i)).map(|i| ["一", "二", "三", "四", "五", "六", "日"][i as usize]).collect();
            let names = names.join("、");
            if n == 1 { format!("每周{names}") } else { format!("每 {n} 周的周{names}") }
        }
        (n, Period::Month(Some(days))) => {
            let days: Vec<String> = Vec::from(days).iter().map(u8::to_string).collect();
            let days = days.join("、");
            if n == 1 { format!("每月 {days} 号") } else { format!("每 {n} 个月的 {days} 号") }
        }
        (12, Period::Month(None)) => "每年".to_owned(),
        (n, Period::Month(None)) if n % 12 == 0 => format!("每 {} 年", n / 12),
        (1, Period::Day) => "每天".to_owned(),
        (1, Period::Week(None)) => "每周".to_owned(),
        (1, Period::Month(None)) => "每月".to_owned(),
        (n, Period::Day) => format!("每 {n} 天"),
        (n, Period::Week(None)) => format!("每 {n} 周"),
        (n, Period::Month(None)) => format!("每 {n} 个月"),
    };
    let every = match r.from {
        RepeatFrom::Due => every,
        RepeatFrom::Done => format!("{every}，从完成那天算"),
    };
    match &r.until {
        Some(until) => format!("{every}，到 {}", until.as_str()),
        None => every,
    }
}

/// `#12 [可做] 出设计稿 · /工作 · 负责 bob · 截止 2026-11-20 18:00 · 第 1/3 步 · 解锁 1 项 · 标签 早上、电话`,
/// with the step where it is given.
pub fn task_line(b: &Board, t: &Task, folder: bool, status: bool, step: Option<(usize, usize)>) -> String {
    let mut line = b.label(t);
    if status {
        line += &format!(" {}", status_tag(b, t));
    }
    line += &format!(" {}", t.title.as_str());
    if folder {
        line += &format!(" · {}", b.path(t.folder_id));
    }
    if !t.assignees.is_empty() {
        line += &format!(" · 负责 {}", usernames(b, &t.assignees).join("、"));
    }
    if let Some(d) = deadline(t) {
        line += &format!(" · 截止 {d}");
    }
    if let Some((n, of)) = step {
        line += &format!(" · 第 {n}/{of} 步");
    }
    match b.unlocks(t).len() {
        0 => {}
        n => line += &format!(" · 解锁 {n} 项"),
    }
    if !t.tags.is_empty() {
        line += &format!(" · 标签 {}", tag_names(&t.tags));
    }
    line
}

/// `早上、电话`.
pub fn tag_names(tags: &[Tag]) -> String {
    tags.iter().map(Tag::as_str).collect::<Vec<_>>().join("、")
}

/// ` · 后续 #12 写报告 2026-11-30 18:00 截止`, or ` · 截止晚于后续 #12 写报告（2026-11-30 18:00）`: the
/// deadline `d` of `by`, after `t`, that `t` is to make (docs/design/dates.md#后续的截止).
pub fn due_by(b: &Board, t: &Task, (by, d): (&Task, &Due)) -> String {
    let when = moment(&d.date, d.at.as_ref().map(|at| &at.time));
    let what = format!("{} {}", b.label(by), excerpt(by.title.as_str(), SHORT));
    if t.due.is_some() { format!(" · 截止晚于后续 {what}（{when}）") } else { format!(" · 后续 {what} {when} 截止") }
}

/// The data of the deadline `d` of `by`, which the task before it is to make.
pub fn due_by_view((by, d): (&Task, &Due)) -> Value {
    let mut v = json!({ "date": d.date, "number": by.number, "title": by.title });
    if let Some(at) = &d.at {
        v["time"] = json!(at.time);
    }
    v
}

/// The usernames of people by user id.
pub fn usernames<'a>(b: &Board<'a>, ids: &'a [String]) -> Vec<&'a str> {
    ids.iter().map(|id| b.person(id).map_or(id.as_str(), |p| p.username.as_str())).collect()
}

/// `#12 [可做] 出设计稿 · /工作`: a task mentioned, by its title shortened.
pub fn mention(b: &Board, t: &Task, folder: bool) -> String {
    let mut line = format!("{} {} {}", b.label(t), status_tag(b, t), excerpt(t.title.as_str(), SHORT));
    if folder {
        line += &format!(" · {}", b.path(t.folder_id));
    }
    line
}

/// The data for a task in lists, without the fields that have nothing to say.
pub fn task_view(b: &Board, t: &Task) -> Value {
    let status = b.status(t);
    let mut v = json!({
        "id": t.id, "number": t.number, "title": t.title, "folder": b.path(t.folder_id),
        "status": match status { Status::Ready => "ready", Status::Waiting { .. } => "waiting", Status::Done => "done", Status::Dropped => "dropped" },
    });
    if let Some(owner) = foreign(b, t) {
        v["owner"] = owner.into();
    }
    if !t.assignees.is_empty() {
        v["assignees"] = usernames(b, &t.assignees).into();
    }
    if !t.tags.is_empty() {
        v["tags"] = json!(t.tags);
    }
    if let Status::Waiting { on, .. } = status
        && on > 0
    {
        v["waiting_on"] = on.into();
    }
    match b.unlocks(t).len() {
        0 => {}
        n => v["unlocks"] = n.into(),
    }
    if let Some(s) = &t.start {
        v["start"] = json!(s);
    }
    if let Some(time) = &t.start_time {
        v["start_time"] = json!(time);
    }
    if let Some(d) = &t.due {
        v["due"] = json!(d);
    }
    if let Some(a) = &t.due_after {
        v["due_after"] = json!(a);
    }
    if !t.start_reminders.is_empty() {
        v["start_reminders"] = json!(t.start_reminders);
    }
    if !t.remind_at.is_empty() {
        v["remind_at"] = json!(t.remind_at);
    }
    if let Some(at) = t.done_at {
        v["done_at"] = at.into();
    }
    if let Some(c) = &t.completions {
        v["completions"] = json!(c);
    }
    v
}

/// The username of whose a task is, when it is someone else's.
fn foreign<'a>(b: &Board<'a>, t: &Task) -> Option<&'a str> {
    let owner = b.owner(t);
    (owner != b.me()).then(|| b.person(owner).map_or(owner, |p| p.username.as_str()))
}

/// The first line of `s`, cut to `max` characters, with `…` when anything was left out.
pub fn excerpt(s: &str, max: usize) -> String {
    let s = s.trim();
    let first = s.lines().next().unwrap_or_default();
    let short: String = first.chars().take(max).collect();
    if short.len() < s.len() { format!("{short}…") } else { short }
}

/// A count of tokens as read in Chinese: in 万 and 亿 once that large, to one decimal place.
pub fn count(n: i64) -> String {
    let (unit, of) = match n {
        ..10_000 => return n.to_string(),
        10_000..100_000_000 => (10_000.0, "万"),
        _ => (100_000_000.0, "亿"),
    };
    let x = format!("{:.1}", n as f64 / unit);
    format!("{} {of}", x.strip_suffix(".0").unwrap_or(&x))
}

/// Someone the user's data no longer knows: no longer sharing a folder with them, or deleted
/// (docs/design.md#账号).
pub const LEFT: &str = "已离开的成员";

/// How long ago, without needing the reader's time zone.
pub fn ago(now: i64, then: i64) -> String {
    match (now - then).max(0) / 1000 {
        s if s < 60 => "刚刚".into(),
        s if s < 3600 => format!("{} 分钟前", s / 60),
        s if s < 86_400 => format!("{} 小时前", s / 3600),
        s => format!("{} 天前", s / 86_400),
    }
}

/// How long `t` took from being created to being done (docs/design.md#完成时间); none for one given up
/// or repeated.
pub fn took(t: &Task) -> Option<String> {
    if t.dropped || t.completions.is_some() {
        return None;
    }
    duration(t.done_at? - t.created_at)
}

/// `45 分钟`, `3 小时 20 分钟`, `2 天 4 小时`, as `fixtures/duration.json` has them; none under a minute.
fn duration(ms: i64) -> Option<String> {
    let m = ms.div_euclid(60_000);
    if m < 1 {
        return None;
    }
    let and = |n: i64, unit: &str| if n == 0 { String::new() } else { format!(" {n} {unit}") };
    Some(match m {
        ..60 => format!("{m} 分钟"),
        60..1440 => format!("{} 小时{}", m / 60, and(m % 60, "分钟")),
        _ => format!("{} 天{}", m / 1440, and(m / 60 % 24, "小时")),
    })
}

/// A file's size as people read it: `820 B`, `320 KB`, `1.2 MB`.
pub fn size(bytes: u32) -> String {
    const KB: u32 = 1024;
    const MB: u32 = KB * KB;
    match bytes {
        0..KB => format!("{bytes} B"),
        KB..MB => format!("{} KB", bytes.div_ceil(KB)),
        _ => format!("{:.1} MB", f64::from(bytes) / f64::from(MB)).replace(".0 MB", " MB"),
    }
}

/// `#12 出设计稿`, the title shortened.
pub fn item(b: &Board, t: &Task) -> String {
    format!("{} {}", b.label(t), excerpt(t.title.as_str(), SHORT))
}

/// An AI job by the start of its text.
pub fn job_item(j: &AiJob) -> String {
    format!("“{}”", excerpt(j.text.as_str(), 20))
}

#[cfg(test)]
mod tests {
    #[derive(serde::Deserialize)]
    struct Case {
        ms: i64,
        text: Option<String>,
    }

    #[test]
    fn durations_read_as_the_fixture_has_them() {
        let cases: Vec<Case> = serde_json::from_str(include_str!("../../../../fixtures/duration.json")).unwrap();
        for c in cases {
            assert_eq!(super::duration(c.ms), c.text, "{}", c.ms);
        }
    }
}

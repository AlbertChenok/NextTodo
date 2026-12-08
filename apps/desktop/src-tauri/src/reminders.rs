//! Reminders, and the daily digests, while the app runs. The web app hands over the ones to
//! come whenever they change (`apps/web/src/desktop.ts`); a thread waits for the earliest and shows it.
//! Those not shown yet are kept on disk, for the ones that come due while the app is not running.

use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use nexttodo_server::error::for_user;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};
#[cfg(not(windows))]
use tauri_plugin_notification::NotificationExt;

/// The longest wait between looks at the clock. The wait's own clock stops while the computer sleeps, so
/// a reminder due meanwhile would otherwise come as late as the sleep was long.
const LOOK_AGAIN: Duration = Duration::from_secs(30);

/// How long after its time a reminder missed is still shown (docs/design/dates.md#提醒).
const CATCH_UP_MS: i64 = 72 * 3600 * 1000;

/// How many times a reminder not handled comes again at most.
const MOST_AGAIN: u32 = 5;

#[derive(Clone, Deserialize, Serialize)]
pub struct Reminder {
    title: String,
    body: String,
    /// When to show it, in Unix milliseconds.
    at: i64,
    /// The task, which a click on the reminder opens; none for a daily digest, which opens 接下来.
    task: Option<String>,
}

#[derive(Default)]
pub struct Reminders {
    queue: Mutex<Queue>,
    changed: Condvar,
}

#[derive(Default)]
struct Queue {
    list: Vec<Reminder>,
    /// When the thread last looked at the clock and showed what was due by then.
    looked: i64,
    /// Whether the web app has handed them over since the app started: until then, `list` is what was
    /// kept from before, which may have been done or changed since.
    handed: bool,
    /// Where `list` is kept.
    file: Option<PathBuf>,
    /// Minutes after which a reminder shown and not handled comes again; none for never.
    every: Option<u32>,
    /// The reminders shown and not handled, one a task, to come again (docs/desktop.md#提醒).
    again: Vec<Again>,
}

struct Again {
    reminder: Reminder,
    /// When it comes again, and the how manyth time that is.
    at: i64,
    n: u32,
}

impl Queue {
    /// `r` has just been shown: it comes again, unless handled, in place of its task's one before.
    fn shown(&mut self, r: &Reminder, n: u32, now: i64) {
        self.again.retain(|a| a.reminder.task != r.task);
        if let Some(every) = self.every
            && n < MOST_AGAIN
        {
            self.again.push(Again { reminder: r.clone(), at: now + i64::from(every) * 60_000, n: n + 1 });
        }
    }

    /// The page handed over `reminders`, to come again `every` so many minutes. Those coming again go
    /// on as handed over now; not those done, deleted or moved since, and none with the setting off or
    /// another interval, which counts afresh from the next shown.
    fn hand(&mut self, reminders: Vec<Reminder>, every: Option<u32>, now: i64) {
        let again = std::mem::take(&mut self.again);
        if every.is_some() && every == self.every {
            self.again = again
                .into_iter()
                .filter_map(|a| {
                    let handed = reminders.iter().find(|r| r.task == a.reminder.task && r.at == a.reminder.at)?;
                    Some(Again { reminder: handed.clone(), ..a })
                })
                .collect();
        }
        self.every = every;
        self.list = kept(&self.list, reminders, self.looked, now);
        self.handed = true;
    }
}

impl Queue {
    /// Writes the list down for the next start, which shows what of it came due meanwhile.
    fn keep(&self) -> std::io::Result<()> {
        let Some(file) = &self.file else { return Ok(()) };
        // Written whole, then put in its place: a write cut short leaves the last one as it was.
        let part = file.with_extension("json.part");
        std::fs::create_dir_all(file.parent().expect("in the data directory"))?;
        std::fs::write(&part, serde_json::to_vec(&self.list).expect("plain data"))?;
        std::fs::rename(&part, file)
    }
}

/// The reminders kept, none when there are none or they can't be read.
fn kept_before(file: &Path) -> Vec<Reminder> {
    match std::fs::read(file) {
        Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|e| {
            tracing::warn!("reminders kept unreadable: {e}");
            Vec::new()
        }),
        Err(e) if e.kind() == ErrorKind::NotFound => Vec::new(),
        Err(e) => {
            tracing::warn!("reminders kept not read: {e}");
            Vec::new()
        }
    }
}

/// The kind of notification a reminder is: one with an 打开 button. Only with a button does macOS
/// wait for a click on the notification and report it.
#[cfg(not(windows))]
pub const KIND: &str = "reminder";
#[cfg(not(windows))]
pub const OPEN: &str = "open";

/// The page of the web app a click on a reminder opens: its task, or 接下来 for a daily digest.
pub fn page(task: Option<&str>) -> String {
    task.map_or_else(|| "/".into(), |task| format!("/?open={task}"))
}

/// The link a reminder opens on Windows, as on the phones (docs/android.md): `nexttodo://task/<id>`, or
/// `nexttodo://home` for a daily digest. Windows hands it to the app, started anew when it has quit,
/// also from the notification center, where a click no longer reaches the app that showed the toast.
#[cfg(windows)]
fn link(task: Option<&str>) -> String {
    task.map_or_else(|| "nexttodo://home".into(), |task| format!("nexttodo://task/{task}"))
}

/// The task a `nexttodo://` link opens; none for any other, as a daily digest's. Anyone can start the
/// app with a link: only an ID is taken from it.
#[cfg(windows)]
pub fn task_of(url: &tauri::Url) -> Option<&str> {
    let id = url.path().trim_start_matches('/');
    let is_id = id.len() == 36 && id.chars().all(|c| c.is_ascii_hexdigit() || c == '-');
    (url.host_str() == Some("task") && is_id).then_some(id)
}

/// Shows `r` as a notification whose 打开 button, and on Windows the notification itself, opens its
/// task: on macOS the notification plugin hears the click (`lib.rs`).
#[cfg(not(windows))]
fn notify(app: &AppHandle, r: &Reminder) -> tauri_plugin_notification::Result<()> {
    app.notification().builder().title(&r.title).body(&r.body).action_type_id(KIND).extra("task", &r.task).show()
}

#[cfg(windows)]
fn notify(app: &AppHandle, r: &Reminder) -> windows::core::Result<()> {
    use windows::Data::Xml::Dom::{XmlDocument, XmlElement};
    use windows::UI::Notifications::{ToastNotification, ToastNotificationManager};
    use windows::core::{HSTRING, Interface, h};
    // The link is an ID's letters, digits and dashes; the words are set as text and attributes.
    let link = link(r.task.as_deref());
    let toast = XmlDocument::new()?;
    toast.LoadXml(&HSTRING::from(format!(
        r#"<toast launch="{link}" activationType="protocol"><visual><binding template="ToastGeneric"><text/><text/></binding></visual><actions><action arguments="{link}" activationType="protocol"/></actions></toast>"#
    )))?;
    let texts = toast.GetElementsByTagName(h!("text"))?;
    texts.Item(0)?.SetInnerText(&HSTRING::from(&r.title))?;
    texts.Item(1)?.SetInnerText(&HSTRING::from(&r.body))?;
    let open = toast.GetElementsByTagName(h!("action"))?.Item(0)?.cast::<XmlElement>()?;
    open.SetAttribute(h!("content"), &HSTRING::from(nexttodo_core::tr!("打开")))?;
    let notifier = ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(&app.config().identifier))?;
    notifier.Show(&ToastNotification::CreateToastNotification(&toast)?)
}

/// Whether Windows shows the app's notifications. It has no setting for the app until the app has shown
/// one, and says the setting is not found: they are on then, as for any app new to it.
#[cfg(windows)]
fn notifying(app: &AppHandle) -> windows::core::Result<bool> {
    use windows::UI::Notifications::{NotificationSetting, ToastNotificationManager};
    use windows::Win32::Foundation::ERROR_NOT_FOUND;
    let notifier = ToastNotificationManager::CreateToastNotifierWithId(&windows::core::HSTRING::from(&app.config().identifier))?;
    match notifier.Setting() {
        Err(e) if e.code() == ERROR_NOT_FOUND.to_hresult() => Ok(true),
        setting => Ok(setting? == NotificationSetting::Enabled),
    }
}

/// Started at login on Windows, where a new tray icon goes behind “^”: says so, once, for the app not
/// to seem not to have started. A click opens it (docs/desktop.md#开机自启).
#[cfg(windows)]
pub fn tell_started_hidden(app: &AppHandle) {
    let told = match app.path().app_config_dir() {
        Ok(dir) => dir.join("told-hidden"),
        Err(e) => return tracing::warn!("not told where the app is, no config directory: {e}"),
    };
    if told.exists() {
        return;
    }
    // With the app's notifications turned off, it tells the next time, once they are on.
    match notifying(app) {
        Ok(true) => {}
        Ok(false) => return,
        Err(e) => return tracing::warn!("not told where the app is: {e}"),
    }
    let notice = Reminder {
        title: nexttodo_core::tr!("NextTodo 已在后台运行"),
        body: nexttodo_core::tr!("图标在右下角，收在“^”里时可以拖到任务栏上"),
        at: now_ms(),
        task: None,
    };
    if let Err(e) = notify(app, &notice) {
        return tracing::warn!("not told where the app is: {e}");
    }
    if let Err(e) = std::fs::create_dir_all(told.parent().expect("in the config directory")).and_then(|()| std::fs::write(&told, "")) {
        tracing::warn!("told where the app is, not noted: {e}");
    }
}

/// Takes over the reminders to come, and those due since the last handover that are still wanted. Not
/// written down, they are shown all the same while the app runs.
#[tauri::command]
pub fn set_reminders(state: State<Reminders>, reminders: Vec<Reminder>, again: Option<u32>) -> Result<(), String> {
    let mut queue = state.queue.lock().expect("never poisoned");
    queue.hand(reminders, again, now_ms());
    state.changed.notify_one();
    queue.keep().map_err(|e| for_user(&nexttodo_core::tr!("保存提醒"), &e))
}

/// Of `reminders`, those to come, and those due since the thread last `looked` that `list` had already,
/// as when the computer has just woken or the app started again: they are still shown, once, if not
/// longer ago than `CATCH_UP_MS`. One just set in the app for a time already past is not, as on
/// Android. Those due before it looked were shown then, if they were to be; unless the clock has gone
/// back since.
fn kept(list: &[Reminder], reminders: Vec<Reminder>, looked: i64, now: i64) -> Vec<Reminder> {
    let shown = looked.min(now).max(now - CATCH_UP_MS);
    let scheduled = |r: &Reminder| list.iter().any(|s| s.task == r.task && s.at == r.at);
    reminders.into_iter().filter(|r| r.at > now || (r.at > shown && scheduled(r))).collect()
}

/// Takes back every reminder, those due but not shown yet too: signed out.
#[tauri::command]
pub fn clear_reminders(state: State<Reminders>) -> Result<(), String> {
    let mut queue = state.queue.lock().expect("never poisoned");
    queue.list.clear();
    queue.again.clear();
    queue.keep().map_err(|e| for_user(&nexttodo_core::tr!("清除提醒"), &e))
}

/// `task`'s reminder, or the daily digest's, clicked: it no longer comes again.
pub fn opened(app: &AppHandle, task: Option<&str>) {
    let Some(task) = task else { return };
    let state = app.state::<Reminders>();
    state.queue.lock().expect("never poisoned").again.retain(|a| a.reminder.task.as_deref() != Some(task));
}

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).expect("after 1970").as_millis() as i64
}

/// Takes back the reminders kept from before, which the web app's first handover is checked against: so
/// before any window is made, whose page may hand them over at once.
pub fn load(app: &AppHandle) {
    let state = app.state::<Reminders>();
    let mut queue = state.queue.lock().expect("never poisoned");
    match app.path().app_data_dir() {
        Ok(dir) => {
            let file = dir.join("reminders.json");
            queue.list = kept_before(&file);
            queue.file = Some(file);
        }
        Err(e) => tracing::warn!("reminders not kept, no data directory: {e}"),
    }
}

/// Shows each reminder when its time comes, once the web app has handed them over: of those kept from
/// before, the ones it still wants.
pub fn start(app: AppHandle) {
    std::thread::spawn(move || {
        let state = app.state::<Reminders>();
        let mut queue = state.changed.wait_while(state.queue.lock().expect("never poisoned"), |q| !q.handed).expect("never poisoned");
        loop {
            let now = now_ms();
            let (due, rest): (Vec<_>, Vec<_>) = queue.list.drain(..).partition(|r| r.at <= now);
            queue.list = rest;
            queue.looked = now;
            if !due.is_empty()
                && let Err(e) = queue.keep()
            {
                tracing::warn!("reminders shown not kept: {e}");
            }
            // Not those missed long ago, as while the computer slept for days.
            let due: Vec<_> = due.into_iter().filter(|r| r.at > now - CATCH_UP_MS).collect();
            // Of the daily digests come due while the computer slept, the last: the others are of days gone.
            let digest = due.iter().filter(|r| r.task.is_none()).map(|r| r.at).max();
            for r in due.into_iter().filter(|r| r.task.is_some() || Some(r.at) == digest) {
                if let Err(e) = notify(&app, &r) {
                    tracing::warn!("reminder not shown: {e}");
                }
                if r.task.is_some() {
                    queue.shown(&r, 0, now);
                }
            }
            // Once, should several times have gone by while the computer slept; not missed long ago, as the
            // reminders are not.
            let (again, rest): (Vec<_>, Vec<_>) = std::mem::take(&mut queue.again).into_iter().partition(|a| a.at <= now);
            queue.again = rest;
            for a in again.into_iter().filter(|a| a.at > now - CATCH_UP_MS) {
                if let Err(e) = notify(&app, &a.reminder) {
                    tracing::warn!("reminder not shown again: {e}");
                }
                queue.shown(&a.reminder, a.n, now);
            }
            let next = queue.list.iter().map(|r| r.at).chain(queue.again.iter().map(|a| a.at)).min();
            let wait = next.map_or(LOOK_AGAIN, |at| LOOK_AGAIN.min(Duration::from_millis((at - now) as u64)));
            queue = state.changed.wait_timeout(queue, wait).expect("never poisoned").0;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reminder(task: &str, at: i64) -> Reminder {
        Reminder { title: task.into(), body: String::new(), at, task: Some(task.into()) }
    }

    fn tasks(list: Vec<Reminder>) -> Vec<String> {
        list.into_iter().filter_map(|r| r.task).collect()
    }

    #[test]
    fn keeps_what_is_to_come_and_what_was_scheduled_and_missed() {
        let list = [reminder("missed", 150), reminder("moved", 150)];
        let handed = vec![
            reminder("shown", 50),
            reminder("missed", 150),
            reminder("moved", 160),
            reminder("set-past", 150),
            reminder("to-come", 300),
        ];
        assert_eq!(tasks(kept(&list, handed, 100, 200)), ["missed", "to-come"]);
    }

    #[test]
    fn keeps_what_was_missed_only_for_a_while() {
        let day = 24 * 3600 * 1000;
        let now = 10 * day;
        let list = [reminder("days-ago", now - 4 * day), reminder("yesterday", now - day)];
        // Started again: nothing looked since then.
        let handed = vec![reminder("days-ago", now - 4 * day), reminder("yesterday", now - day)];
        assert_eq!(tasks(kept(&list, handed, 0, now)), ["yesterday"]);
    }

    #[test]
    fn handed_again_before_shown_keeps_what_was_missed_while_wanted() {
        let now = 1_000_000;
        let list = [reminder("missed", now - 100)];
        let again = kept(&list, vec![reminder("missed", now - 100)], 0, now);
        assert_eq!(tasks(kept(&again, vec![reminder("missed", now - 100)], 0, now + 10)), ["missed"]);
        assert!(kept(&again, Vec::new(), 0, now + 10).is_empty());
    }

    #[test]
    fn a_reminder_comes_again_five_times_at_most_and_only_its_tasks_last() {
        let mut queue = Queue { every: Some(5), ..Queue::default() };
        queue.shown(&reminder("a", 100), 0, 1000);
        queue.shown(&reminder("a", 200), 0, 2000);
        assert_eq!(queue.again.iter().map(|a| (a.reminder.at, a.at, a.n)).collect::<Vec<_>>(), [(200, 2000 + 300_000, 1)]);
        for n in 1..5 {
            queue.shown(&reminder("a", 200), n, 3000);
        }
        assert_eq!(queue.again[0].n, 5);
        queue.shown(&reminder("a", 200), 5, 4000);
        assert!(queue.again.is_empty());
    }

    #[test]
    fn coming_again_goes_on_as_handed_over_but_stops_for_another_interval() {
        let mut queue = Queue { every: Some(5), ..Queue::default() };
        queue.shown(&reminder("a", 100), 0, 1000);
        queue.shown(&reminder("b", 100), 0, 1000);
        queue.hand(vec![reminder("a", 100)], Some(5), 2000);
        assert_eq!(queue.again.iter().map(|a| a.reminder.task.as_deref()).collect::<Vec<_>>(), [Some("a")]);
        queue.hand(vec![reminder("a", 100)], Some(10), 3000);
        assert!(queue.again.is_empty());
    }

    #[test]
    fn clock_gone_back_keeps_only_what_is_to_come() {
        let list = [reminder("a", 150)];
        assert_eq!(tasks(kept(&list, vec![reminder("a", 150), reminder("b", 250)], 300, 200)), ["b"]);
    }
}

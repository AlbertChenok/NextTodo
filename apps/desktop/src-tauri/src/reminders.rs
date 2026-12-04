//! Reminders, and the daily digests, while the app runs. The web app hands over the ones to
//! come whenever they change (`apps/web/src/desktop.ts`); a thread waits for the earliest and shows it.

use std::sync::{Condvar, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Deserialize;
use tauri::{AppHandle, Manager, State};
#[cfg(not(windows))]
use tauri_plugin_notification::NotificationExt;

/// The longest wait between looks at the clock. The wait's own clock stops while the computer sleeps, so
/// a reminder due meanwhile would otherwise come as late as the sleep was long.
const LOOK_AGAIN: Duration = Duration::from_secs(30);

#[derive(Deserialize)]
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

/// Takes over the reminders to come, and those due since the last handover that are still wanted.
#[tauri::command]
pub fn set_reminders(state: State<Reminders>, reminders: Vec<Reminder>) {
    let mut queue = state.queue.lock().expect("never poisoned");
    queue.list = kept(&queue.list, reminders, queue.looked, now_ms());
    state.changed.notify_one();
}

/// Of `reminders`, those to come, and those due since the thread last `looked` that `list` had already,
/// as when the computer has just woken: they are still shown, once. One just set in the app for a time
/// already past is not, as on Android. Those due before it looked were shown then, if they were to be;
/// unless the clock has gone back since.
fn kept(list: &[Reminder], reminders: Vec<Reminder>, looked: i64, now: i64) -> Vec<Reminder> {
    let shown = looked.min(now);
    let scheduled = |r: &Reminder| list.iter().any(|s| s.task == r.task && s.at == r.at);
    reminders.into_iter().filter(|r| r.at > now || (r.at > shown && scheduled(r))).collect()
}

/// Takes back every reminder, those due but not shown yet too: signed out.
#[tauri::command]
pub fn clear_reminders(state: State<Reminders>) {
    state.queue.lock().expect("never poisoned").list.clear();
}

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).expect("after 1970").as_millis() as i64
}

/// Shows each reminder when its time comes.
pub fn start(app: AppHandle) {
    std::thread::spawn(move || {
        let state = app.state::<Reminders>();
        let mut queue = state.queue.lock().expect("never poisoned");
        loop {
            let now = now_ms();
            let (due, rest): (Vec<_>, Vec<_>) = queue.list.drain(..).partition(|r| r.at <= now);
            queue.list = rest;
            queue.looked = now;
            // Of the daily digests come due while the computer slept, the last: the others are of days gone.
            let digest = due.iter().filter(|r| r.task.is_none()).map(|r| r.at).max();
            for r in due.into_iter().filter(|r| r.task.is_some() || Some(r.at) == digest) {
                if let Err(e) = notify(&app, &r) {
                    eprintln!("提醒弹出失败：{e}");
                }
            }
            let wait =
                queue.list.iter().map(|r| r.at - now).min().map_or(LOOK_AGAIN, |ms| LOOK_AGAIN.min(Duration::from_millis(ms as u64)));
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
    fn clock_gone_back_keeps_only_what_is_to_come() {
        let list = [reminder("a", 150)];
        assert_eq!(tasks(kept(&list, vec![reminder("a", 150), reminder("b", 250)], 300, 200)), ["b"]);
    }
}

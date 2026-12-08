import UserNotifications

/// A time of a repeating task, as `Occurrence` in `apps/web/src/api/types`: the one due on `due` after
/// it was done `completions` times (docs/api.md#改动).
struct Occurrence: Codable, Equatable {
    let due: String
    let completions: Int

    /// As JSON has it, in a change or a notification.
    var json: [String: Any] { ["due": due, "completions": completions] }
}

extension Optional where Wrapped == Occurrence {
    /// Whether a time marked `self`, every time of the task without one, is time `o`.
    func covers(_ o: Occurrence?) -> Bool { self == nil || self == o }
}

/// Reminders (docs/ios.md#提醒): the list the page hands over, scheduled with the system,
/// which shows each when due, the app running or not. One thing at a time, on `queue`.
enum Reminders {
    static let queue = DispatchQueue(label: "cn.juniexd.nexttodo.reminders")

    private static let center = UNUserNotificationCenter.current()
    /// The list last handed over, as JSON.
    private static let LIST = "reminders.list"
    /// The reminders put off on this phone, by task, as JSON `{task: {at, until}}`: one a task, which the
    /// next of its reminders to come takes the place of.
    private static let SNOOZED = "reminders.snoozed"
    /// The daily digests last handed over, less the tasks done here since, as JSON.
    private static let DIGESTS = "reminders.digests"
    /// The times of tasks done here, as JSON of `[Done]`. A list handed over behind one leaves it out.
    private static let DONE_HERE = "reminders.done"
    /// The most the system keeps scheduled for an app.
    private static let MOST = 64
    /// Minutes after which a reminder not handled comes again; none for never (docs/ios.md#提醒).
    private static let EVERY = "reminders.every"
    /// The reminders handled, by their notification's id, as JSON `{id: since}`: opened or put off at
    /// `since`, or then handed over past already, or come already as the interval changed. Those they
    /// were to come again by then no longer do; one put off comes again after it shows, as it came after
    /// it.
    private static let HANDLED = "reminders.handled"
    /// How many times a reminder comes again at most.
    private static let MOST_AGAIN = 5

    /// Categories of a reminder: of a task that can be marked done when it shows, or one that cannot.
    static let DONE = "remind"
    static let WAITING = "remind-waiting"
    /// Of a daily digest, which has no actions: tapping it opens 接下来.
    private static let DIGEST = "digest"
    /// In a reminder's `userInfo`: shown again as it is now, not come due.
    static let AGAIN = "again"

    /// How long a reminder can be put off by, in minutes: the presets of Android's.
    static let SNOOZES = [15, 60, 180]

    /// A reminder as `apps/web/src/mobile.ts` gives it: `at` in ms; `occurrence`, the time it is of
    /// should the task repeat, the same for a task's reminders of one time; `completable`, whether it can
    /// be done from the reminder, which a repeating task's at a time of its own can't, being of none of
    /// its times, none from an earlier version; `note`, the line of the task's description it shows, when
    /// the settings say so; `waiting`, how many of its prerequisites are not done.
    private struct Reminder: Codable {
        let task: String
        let at: Int64
        let occurrence: Occurrence?
        let completable: Bool?
        let title: String
        let body: String
        let note: String?
        let waiting: Int
        let start: String?
        let start_time: String?

        /// What the notification says under the title.
        var text: String { [body, note].compactMap { $0 }.joined(separator: "\n") }
    }

    /// The daily digests as `apps/web/src/mobile.ts` gives them, and whether they hide what they are of.
    private struct Digests: Codable {
        var hide: Bool
        var list: [Digest]
    }

    /// A daily digest: at `at`, in ms, of `tasks`, each with its time, as a reminder has it.
    private struct Digest: Codable {
        struct Left: Codable {
            let task: String
            let occurrence: Occurrence?
            let title: String
        }

        let at: Int64
        var tasks: [Left]
    }

    /// `task`'s time `occurrence`, every time of it without one, done here by change `id`, which became
    /// change `seq` on the server; none while not sent (docs/android/reminders.md).
    private struct Done: Codable {
        let id: String
        let task: String
        let occurrence: Occurrence?
        var seq: Int64?
    }

    private static var doneHere: [Done] {
        get { UserDefaults.standard.data(forKey: DONE_HERE).map { try! JSONDecoder().decode([Done].self, from: $0) } ?? [] }
        set { UserDefaults.standard.set(try! JSONEncoder().encode(newValue), forKey: DONE_HERE) }
    }

    /// `task`'s time `occurrence` is being done here, by change `id`.
    static func completing(id: String, task: String, occurrence: Occurrence?) {
        dispatchPrecondition(condition: .onQueue(queue))
        doneHere.append(Done(id: id, task: task, occurrence: occurrence))
        // Its reminders go from now, put off, coming again or shown, not once the server has heard.
        completed(task: task, occurrence: occurrence)
    }

    /// Change `id` became change `seq` on the server.
    static func sent(id: String, seq: Int64) {
        dispatchPrecondition(condition: .onQueue(queue))
        doneHere = doneHere.map { d in
            var d = d
            if d.id == id { d.seq = seq }
            return d
        }
    }

    /// Change `id` was turned down: its time is to be done still.
    static func unmark(id: String) {
        dispatchPrecondition(condition: .onQueue(queue))
        doneHere.removeAll { $0.id == id }
    }

    /// Put off: until when, the reminder at `at`.
    private struct Snooze: Codable {
        let at: Int64
        let until: Int64
    }

    private static var snoozed: [String: Snooze] {
        get { UserDefaults.standard.data(forKey: SNOOZED).map { try! JSONDecoder().decode([String: Snooze].self, from: $0) } ?? [:] }
        set { UserDefaults.standard.set(try! JSONEncoder().encode(newValue), forKey: SNOOZED) }
    }

    private static var handled: [String: Int64] {
        get { UserDefaults.standard.data(forKey: HANDLED).map { try! JSONDecoder().decode([String: Int64].self, from: $0) } ?? [:] }
        set { UserDefaults.standard.set(try! JSONEncoder().encode(newValue), forKey: HANDLED) }
    }

    /// The actions on a reminder, in the app's language: as the app starts, before the system hands it
    /// one, and as the language changes, which those shown take too.
    static func register() {
        let later = SNOOZES.map { UNNotificationAction(identifier: "snooze-\($0)", title: $0 < 60 ? tr("snooze_minutes", $0) : tr("snooze_hours", $0 / 60), options: []) }
        center.setNotificationCategories([
            UNNotificationCategory(identifier: DONE, actions: [UNNotificationAction(identifier: "done", title: tr("complete"), options: [])] + later, intentIdentifiers: []),
            UNNotificationCategory(identifier: WAITING, actions: later, intentIdentifiers: []),
        ])
    }

    /// Takes `json`, the reminders as the page reckons them, past ones too, and `digest`, the daily
    /// digests, of its copy as of change `seq`. The times done here that the copy may not have yet, sent
    /// after `seq` or not sent, are left out. The first time there are some, asks for notifications.
    static func set(_ json: String, digest: String, seq: Int64, again: Int?) throws {
        dispatchPrecondition(condition: .onQueue(queue))
        // Another interval: those coming again stop, as on Android and the desktop, counting afresh from
        // the next shown.
        let restart = (again ?? 0) != UserDefaults.standard.integer(forKey: EVERY)
        UserDefaults.standard.set(again ?? 0, forKey: EVERY)
        let ahead = doneHere.filter { $0.seq.map { $0 > seq } ?? true }
        doneHere = ahead
        let done = { (task: String, o: Occurrence?) in ahead.contains { $0.task == task && $0.occurrence.covers(o) } }
        let list = try JSONDecoder().decode([Reminder].self, from: Data(json.utf8)).filter { !done($0.task, $0.occurrence) }
        var digests = try JSONDecoder().decode(Digests.self, from: Data(digest.utf8))
        digests.list = digests.list.map { d in
            var d = d
            d.tasks.removeAll { done($0.task, $0.occurrence) }
            return d
        }.filter { !$0.tasks.isEmpty }
        if !list.isEmpty || !digests.list.isEmpty, settings().authorizationStatus == .notDetermined {
            _ = wait { done in center.requestAuthorization(options: [.alert, .sound, .badge]) { allowed, _ in done(allowed) } }
        }
        // Past already when first handed over: it never showed here, so it doesn't come again either, as on
        // Android. Nor those come already, with another interval.
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        let before = Set(stored.map { id(task: $0.task, at: $0.at) })
        var kept = handled.filter { key, _ in list.contains { id(task: $0.task, at: $0.at) == key } }
        for r in list where r.at <= now && (restart || !before.contains(id(task: r.task, at: r.at))) { kept[id(task: r.task, at: r.at)] = now }
        handled = kept
        stored = list
        storedDigests = digests
        schedule()
        // Shown already: those no longer in the list go, and those of a time done since, or of none where
        // the reminder is of a time now that the task repeats. Those that say otherwise than they would now
        // (another language, a new title, the content hidden since), or offer 完成 for a reminder of none
        // of a repeating task's times, are shown again as they are now, in their place: without a sound,
        // as on Android. Taken back, one of a time past would not come again.
        let wanted = Dictionary(list.map { (id(task: $0.task, at: $0.at), $0) }) { first, _ in first }
        let shown = wait { center.getDeliveredNotifications(completionHandler: $0) }.filter { isReminder($0.request.content) }
        var gone: [String] = []
        for n in shown {
            let c = n.request.content
            guard let r = wanted[id(task: task(of: c), at: at(of: c))], occurrence(of: c) == r.occurrence else {
                gone.append(n.request.identifier)
                continue
            }
            if r.title != c.title || r.text != c.body || (c.categoryIdentifier == DONE && r.completable == false) {
                let again = content(r, at: Int64(Date().timeIntervalSince1970 * 1000))
                again.sound = nil
                again.interruptionLevel = .passive
                again.userInfo[AGAIN] = true
                let request = UNNotificationRequest(identifier: n.request.identifier, content: again, trigger: nil)
                if let error = wait({ center.add(request, withCompletionHandler: $0) }) { throw error }
            }
        }
        center.removeDeliveredNotifications(withIdentifiers: gone)
        // Hidden since one was shown, a digest may list titles still.
        if digests.hide {
            let listing = delivered(DIGEST).filter { !$0.request.content.body.isEmpty }
            center.removeDeliveredNotifications(withIdentifiers: listing.map(\.request.identifier))
        }
    }

    /// The digests last handed over, less the tasks done here since.
    private static var storedDigests: Digests {
        get { UserDefaults.standard.data(forKey: DIGESTS).map { try! JSONDecoder().decode(Digests.self, from: $0) } ?? Digests(hide: false, list: []) }
        set { UserDefaults.standard.set(try! JSONEncoder().encode(newValue), forKey: DIGESTS) }
    }

    /// Those shown of category `category`.
    private static func delivered(_ category: String) -> [UNNotification] {
        wait { center.getDeliveredNotifications(completionHandler: $0) }.filter { $0.request.content.categoryIdentifier == category }
    }

    /// Whether `task`'s time `occurrence`, any without one, is still to be done: neither done since from
    /// one of its reminders, nor done or deleted elsewhere since the last list.
    static func listed(task: String, occurrence: Occurrence?) -> Bool {
        dispatchPrecondition(condition: .onQueue(queue))
        return stored.contains { $0.task == task && occurrence.covers($0.occurrence) }
    }

    /// The list last handed over, less the times done since from a reminder.
    private static var stored: [Reminder] {
        get { UserDefaults.standard.string(forKey: LIST).map { try! JSONDecoder().decode([Reminder].self, from: Data($0.utf8)) } ?? [] }
        set { UserDefaults.standard.set(String(decoding: try! JSONEncoder().encode(newValue), as: UTF8.self), forKey: LIST) }
    }

    /// Has the system show the stored reminders and daily digests to come, the nearest `MOST`; a
    /// reminder put off, when it was put off to. That holds while the reminder is there at the same
    /// time, and until another of its task's comes first, as on Android: put off past the next, it would
    /// come twice.
    private static func schedule() {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        let list = stored
        let put = snoozed.filter { task, s in
            list.contains { $0.task == task && $0.at == s.at } && !list.contains { $0.task == task && $0.at > now && $0.at <= s.until }
        }
        snoozed = put
        center.removeAllPendingNotificationRequests()
        let digests = storedDigests
        let every = Int64(UserDefaults.standard.integer(forKey: EVERY)) * 60_000
        let seenAt = handled
        // A request only for what is to come: the system refuses a time past. Each comes again, unless handled
        // by then; and not past the task's next reminder, which takes its place.
        let reminders = list.flatMap { r in
            let at = put[r.task].flatMap { $0.at == r.at ? $0.until : nil } ?? r.at
            let next = list.filter { $0.task == r.task && $0.at > r.at }.map(\.at).min() ?? .max
            let done = seenAt[id(task: r.task, at: r.at)].flatMap { $0 >= at ? $0 : nil }
            let again = every == 0 || done != nil ? [] : (1...MOST_AGAIN).map { (n: $0, at: at + Int64($0) * every) }.filter { $0.at < next }
            return [(at, { request(r, at: at, now: now) })] + again.map { a in (a.at, { request(r, at: a.at, now: now, again: a.n) }) }
        }
        let due: [(Int64, () -> UNNotificationRequest)] = reminders + digests.list.map { d in (d.at, { request(d, hide: digests.hide, now: now) }) }
        for (_, request) in due.filter({ $0.0 > now }).sorted(by: { $0.0 < $1.0 }).prefix(MOST) { center.add(request()) }
    }

    /// Takes away every reminder and daily digest, those shown already too.
    static func clear() {
        dispatchPrecondition(condition: .onQueue(queue))
        UserDefaults.standard.removeObject(forKey: LIST)
        UserDefaults.standard.removeObject(forKey: DIGESTS)
        UserDefaults.standard.removeObject(forKey: SNOOZED)
        UserDefaults.standard.removeObject(forKey: HANDLED)
        UserDefaults.standard.removeObject(forKey: DONE_HERE)
        center.removeAllPendingNotificationRequests()
        let shown = wait { center.getDeliveredNotifications(completionHandler: $0) }.filter { isReminder($0.request.content) || $0.request.content.categoryIdentifier == DIGEST }
        center.removeDeliveredNotifications(withIdentifiers: shown.map(\.request.identifier))
    }

    /// `task` was marked done, its time `occurrence`, every time of it without one: shown or put off,
    /// those reminders go. A repeating task's next time's, which the page may have handed over by the
    /// time the server answered, stay.
    static func completed(task: String, occurrence: Occurrence?) {
        dispatchPrecondition(condition: .onQueue(queue))
        stored = stored.filter { $0.task != task || !occurrence.covers($0.occurrence) }
        var digests = storedDigests
        digests.list = digests.list.map { d in
            var d = d
            d.tasks.removeAll { $0.task == task && occurrence.covers($0.occurrence) }
            return d
        }.filter { !$0.tasks.isEmpty }
        storedDigests = digests
        schedule()
        let shown = wait { center.getDeliveredNotifications(completionHandler: $0) }
            .filter { isReminder($0.request.content) && Reminders.task(of: $0.request.content) == task && occurrence.covers(Reminders.occurrence(of: $0.request.content)) }
        center.removeDeliveredNotifications(withIdentifiers: shown.map(\.request.identifier))
    }

    /// Shows the reminder of `content` again `minutes` from now, on this phone only, as it is now: its
    /// content hidden since, say.
    static func snooze(content: UNNotificationContent, minutes: Int) {
        dispatchPrecondition(condition: .onQueue(queue))
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        snoozed[task(of: content)] = Snooze(at: at(of: content), until: now + Int64(minutes) * 60_000)
        seen(content, now: now)
    }

    /// The reminder of `content` opened: it no longer comes again.
    static func opened(content: UNNotificationContent) {
        dispatchPrecondition(condition: .onQueue(queue))
        seen(content, now: Int64(Date().timeIntervalSince1970 * 1000))
    }

    /// The reminder of `content` handled at `now`: what was to come again by then goes, scheduled or shown.
    private static func seen(_ content: UNNotificationContent, now: Int64) {
        let (task, at) = (Reminders.task(of: content), Reminders.at(of: content))
        handled[id(task: task, at: at)] = now
        schedule()
        let shown = wait { center.getDeliveredNotifications(completionHandler: $0) }
            .filter { isReminder($0.request.content) && Reminders.task(of: $0.request.content) == task && Reminders.at(of: $0.request.content) == at }
        center.removeDeliveredNotifications(withIdentifiers: shown.map(\.request.identifier))
    }

    /// Says a change made here was turned down: which, and why. Tapping it opens the app.
    static func refused(id: String, what: String, message: String) {
        let content = UNMutableNotificationContent()
        content.title = tr("failed_title", what)
        content.body = message
        center.add(UNNotificationRequest(identifier: id, content: content, trigger: nil))
    }

    static func settings() -> UNNotificationSettings { wait { center.getNotificationSettings(completionHandler: $0) } }

    /// Asks for notifications, unless already asked: whether they are allowed.
    static func allow() -> Bool {
        if settings().authorizationStatus == .notDetermined {
            return wait { done in center.requestAuthorization(options: [.alert, .sound, .badge]) { allowed, _ in done(allowed) } }
        }
        return settings().authorizationStatus == .authorized
    }

    /// `again`, the how manyth time it comes again, none the first: each of those is a notification of its own.
    private static func request(_ r: Reminder, at: Int64, now: Int64, again: Int? = nil) -> UNNotificationRequest {
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: Double(at - now) / 1000, repeats: false)
        let id = id(task: r.task, at: r.at)
        return UNNotificationRequest(identifier: again.map { "\(id) #\($0)" } ?? id, content: content(r, at: at), trigger: trigger)
    }

    /// What `r`'s notification says, shown at `at`.
    private static func content(_ r: Reminder, at: Int64) -> UNMutableNotificationContent {
        let content = UNMutableNotificationContent()
        content.title = r.title
        content.body = r.text
        content.sound = .default
        content.categoryIdentifier = completable(r, at: at) ? DONE : WAITING
        // A task's together.
        content.threadIdentifier = r.task
        // The reminder's own time, which one put off keeps.
        content.userInfo = ["task": r.task, "at": r.at]
        content.userInfo["occurrence"] = r.occurrence?.json
        return content
    }

    /// `d`, as `digestText` in apps/web/src/domain/reminders.ts says it; `hide`, without the titles.
    private static func request(_ d: Digest, hide: Bool, now: Int64) -> UNNotificationRequest {
        let content = UNMutableNotificationContent()
        content.title = tr("digest_title", d.tasks.count)
        content.body = hide ? "" : d.tasks.map(\.title).joined(separator: tr("list_separator"))
        content.sound = .default
        content.categoryIdentifier = DIGEST
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: Double(d.at - now) / 1000, repeats: false)
        return UNNotificationRequest(identifier: "\(DIGEST) \(d.at)", content: content, trigger: trigger)
    }

    /// A reminder's notification: one for each of a task's reminders, which the system can't have take
    /// another's place once shown.
    private static func id(task: String, at: Int64) -> String { "\(task) \(at)" }

    /// Whether `r`'s task can be marked done as it shows at `at`: it can be, waits for nothing, and has
    /// started by then, by this phone's clock. Decided as it is scheduled: the app may not run when it shows.
    private static func completable(_ r: Reminder, at: Int64) -> Bool {
        guard r.completable != false, r.waiting == 0 else { return false }
        guard let start = r.start else { return true }
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.dateFormat = "yyyy-MM-dd HH:mm"
        return Int64(format.date(from: "\(start) \(r.start_time ?? "00:00")")!.timeIntervalSince1970 * 1000) <= at
    }

    private static func isReminder(_ content: UNNotificationContent) -> Bool { [DONE, WAITING].contains(content.categoryIdentifier) }

    /// The time of the reminder `content` shows, which one put off keeps.
    static func at(of content: UNNotificationContent) -> Int64 { (content.userInfo["at"] as! NSNumber).int64Value }

    /// The time the reminder `content` shows is of; none of a task that does not repeat, nor shown by an
    /// earlier version.
    static func occurrence(of content: UNNotificationContent) -> Occurrence? {
        (content.userInfo["occurrence"] as? [String: Any]).map { Occurrence(due: $0["due"] as! String, completions: ($0["completions"] as! NSNumber).intValue) }
    }

    /// The task the reminder `content` shows is of.
    static func task(of content: UNNotificationContent) -> String { content.userInfo["task"] as! String }

    /// Waits for what the system answers `ask` with: off the main thread.
    private static func wait<T>(_ ask: (@escaping (T) -> Void) -> Void) -> T {
        var answer: T!
        let done = DispatchSemaphore(value: 0)
        ask {
            answer = $0
            done.signal()
        }
        done.wait()
        return answer
    }
}

/// What the user does with a notification: opens the task, marks it done, or puts it off; set as the
/// app starts, so that one done in the background, the app not running, is heard. UIKit takes `done`
/// on the main thread only: called on another, it ends the app.
final class NotificationActions: NSObject, UNUserNotificationCenterDelegate {
    static let shared = NotificationActions()

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler show: @escaping (UNNotificationPresentationOptions) -> Void) {
        // One shown again as it is now, in another language say, goes back into the list only.
        show(notification.request.content.userInfo[Reminders.AGAIN] == nil ? [.banner, .list, .sound] : [.list])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        let request = response.notification.request
        guard [Reminders.DONE, Reminders.WAITING].contains(request.content.categoryIdentifier) else {
            Opening.open(URL(string: "nexttodo://home")!)
            return done()
        }
        let task = Reminders.task(of: request.content)
        switch response.actionIdentifier {
        case "done":
            Local.queue.async {
                // In local mode the server answers: started, or started again where it was should the
                // system have taken its port while the app was suspended. Should it not, the change is
                // kept for later.
                if Local.on {
                    if Local.running { _ = Local.resume() } else { _ = try? Local.open() }
                }
                Changes.queue.async {
                    if case let .refused(message)? = Changes.complete(task: task, title: request.content.title, occurrence: Reminders.occurrence(of: request.content)) {
                        Reminders.queue.sync { Reminders.refused(id: Server.uuid7(), what: tr("completing", request.content.title), message: message) }
                    }
                    DispatchQueue.main.async(execute: done)
                }
            }
        case let action where action.hasPrefix("snooze-"):
            Reminders.queue.async {
                Reminders.snooze(content: request.content, minutes: Int(action.dropFirst("snooze-".count))!)
                DispatchQueue.main.async(execute: done)
            }
        case UNNotificationDefaultActionIdentifier:
            Opening.open(URL(string: "nexttodo://task/\(task)")!)
            Reminders.queue.async { Reminders.opened(content: request.content) }
            done()
        default:
            done()
        }
    }
}

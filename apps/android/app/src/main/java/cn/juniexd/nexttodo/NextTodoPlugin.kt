package cn.juniexd.nexttodo

import android.Manifest
import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.provider.Settings
import android.util.Base64
import android.widget.Toast
import androidx.activity.result.ActivityResult
import androidx.core.content.FileProvider
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import cn.juniexd.nexttodo.reminders.Card
import cn.juniexd.nexttodo.reminders.Reminders
import cn.juniexd.nexttodo.widget.Agenda
import cn.juniexd.nexttodo.widget.AgendaWidgetReceiver
import cn.juniexd.nexttodo.widget.Filter
import cn.juniexd.nexttodo.widget.Look
import cn.juniexd.nexttodo.widget.MonthWidgetReceiver
import cn.juniexd.nexttodo.widget.NextWidgetReceiver
import cn.juniexd.nexttodo.widget.TimelineWidgetReceiver
import cn.juniexd.nexttodo.widget.WeekWidgetReceiver
import cn.juniexd.nexttodo.widget.Widget
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.io.File
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

/** One APK download at a time, whichever activity asked for it: each one has a plugin of its own. */
private val installing = AtomicBoolean(false)

/** Whether the APKs earlier runs of the app downloaded have gone. This run's stay: an installer may
 * not have read them yet. */
private var cleared = false

/** In the cache, the attachments' files written to be opened or saved. */
private const val ATTACHMENTS = "attachments"

/** What the web app asks of Android beyond the stock plugins: see `apps/web/src/mobile.ts`. Its
 * permission `calendar` is checked and asked for with the plugin's own `checkPermissions` and
 * `requestPermissions`; `notifications`, which Android asks for only from 13 on, with
 * `reminderSettings` and `allowNotifications`. */
@CapacitorPlugin(
    name = "NextTodo",
    permissions = [
        Permission(alias = "calendar", strings = [Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR]),
        Permission(alias = "notifications", strings = [Manifest.permission.POST_NOTIFICATIONS]),
    ],
)
class NextTodoPlugin : Plugin() {
    /** Does `work`, which is to `what`, off the bridge's thread: resolves `call` with what it gives, or
     * rejects it with what to tell the user, and the kind of failure as its code (`forUser`, `kind`). */
    private fun work(call: PluginCall, what: Int, work: suspend () -> JSObject) {
        CoroutineScope(Dispatchers.IO).launch {
            try {
                call.resolve(work())
            } catch (e: Exception) {
                val speaking = Language.speaking(context)
                call.reject(forUser(speaking, speaking.getString(what), e), kind(e), e)
            }
        }
    }

    /** Hands over the reminders, as JSON in the shape `apps/web/src/mobile.ts` gives
     * (docs/android/reminders.md#提醒). The first time there are some, asks for notifications. */
    @PluginMethod
    fun setReminders(call: PluginCall) {
        val reminders = call.getString("reminders")!!
        val digest = call.getString("digest")!!
        // None from a build of the web app before it, which an older server has.
        val card = Reminders.update(context, reminders, digest, call.data.takeIf { it.has("seq") }?.getLong("seq"), call.getInt("again"))
        Handler(Looper.getMainLooper()).post { Card.show(context, card) }
        if ((reminders != "[]" || JSONObject(digest).getJSONArray("list").length() > 0) && mayAsk() && Reminders.ask(context)) requestPermissionForAlias("notifications", call, "asked") else call.resolve()
    }

    @PermissionCallback
    private fun asked(call: PluginCall) = call.resolve()

    /** Whether notifications can be asked for: only from Android 13 on, and only until allowed. */
    private fun mayAsk() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && getPermissionState("notifications") != PermissionState.GRANTED

    /** Signed out: no reminders, none put off, none shown. */
    @PluginMethod
    fun clearReminders(call: PluginCall) {
        Reminders.clear(context)
        Handler(Looper.getMainLooper()).post { Card.close() }
        call.resolve()
    }

    /** What reminders are allowed: `notify`, to show; `exact`, to come on time; and whether the reminder
     * card is `card` on and `overlay`, allowed to draw over other apps. */
    @PluginMethod
    fun reminderSettings(call: PluginCall) {
        call.resolve(
            JSObject()
                .put("notify", context.getSystemService(NotificationManager::class.java).areNotificationsEnabled())
                .put("exact", Reminders.exact(context))
                .put("card", Reminders.cardOn(context))
                .put("overlay", Settings.canDrawOverlays(context))
                .put("quiet", quiet()),
        )
    }

    /** Whether the channel reminders go through is turned down, by the user or by the system as the app came:
     * no banner, or neither sound nor vibration (docs/android/reminders.md#通知). */
    private fun quiet(): Boolean {
        val manager = context.getSystemService(NotificationManager::class.java)
        fun below(channel: String, importance: Int) =
            manager.getNotificationChannel(channel)!!.let { it.importance < importance || it.sound == null && !it.shouldVibrate() }
        return below(Channels.DUE, NotificationManager.IMPORTANCE_HIGH) || Reminders.cardOn(context) && below(Channels.DUE_QUIET, NotificationManager.IMPORTANCE_DEFAULT)
    }

    /** Asks for notifications, where Android asks; whether they are allowed. */
    @PluginMethod
    fun allowNotifications(call: PluginCall) {
        if (mayAsk()) requestPermissionForAlias("notifications", call, "answered") else answered(call)
    }

    @PermissionCallback
    private fun answered(call: PluginCall) {
        call.resolve(JSObject().put("notify", context.getSystemService(NotificationManager::class.java).areNotificationsEnabled()))
    }

    /** The system page that allows exact alarms, from Android 12 on: before, they are always allowed. */
    @PluginMethod
    fun openExactAlarmSettings(call: PluginCall) {
        context.startActivity(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:${context.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        call.resolve()
    }

    /** Where reminders' sound and vibration are chosen (docs/android/reminders.md#通知): the reminders' channel; the
     * app's page, listing them all, with the card on, which posts through a channel of its own too, or
     * with notifications off, when a channel's page hides its sound. */
    @PluginMethod
    fun openReminderSound(call: PluginCall) {
        val intent =
            if (Reminders.cardOn(context) || !context.getSystemService(NotificationManager::class.java).areNotificationsEnabled()) {
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
            } else {
                Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_CHANNEL_ID, Channels.DUE)
            }
        context.startActivity(intent.putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        call.resolve()
    }

    /** The page's colour and whether it is dark, once the page has told them. */
    private var page: Pair<Int, Boolean>? = null

    /** Shows the system bars as over the page (docs/android.md#结构). */
    @PluginMethod
    fun setSystemBars(call: PluginCall) {
        val look = Color.parseColor(call.getString("color")!!) to call.getBoolean("dark")!!
        activity.runOnUiThread {
            page = look
            paintBars()
            call.resolve()
        }
    }

    /** Their icons light over a dark page; and the window the page's colour, which shows where
     * Capacitor leaves room for the bars rather than the page going under them. */
    private fun paintBars() {
        val (color, dark) = page ?: return
        val window = activity.window
        window.decorView.setBackgroundColor(color)
        WindowCompat.getInsetsController(window, window.decorView).run {
            isAppearanceLightStatusBars = !dark
            isAppearanceLightNavigationBars = !dark
        }
    }

    // Capacitor's SystemBars puts the bars back as the system's on each change of configuration
    // (turning the phone, say): again once it has.
    override fun handleOnConfigurationChanged(newConfig: Configuration) {
        super.handleOnConfigurationChanged(newConfig)
        activity.window.decorView.post(::paintBars)
    }

    /** Turns the reminder card on or off. */
    @PluginMethod
    fun setCard(call: PluginCall) {
        Reminders.setCard(context, call.getBoolean("on")!!)
        call.resolve()
    }

    /** The system page that allows drawing over other apps, which the reminder card needs. */
    @PluginMethod
    fun openOverlaySettings(call: PluginCall) {
        context.startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${context.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        call.resolve()
    }

    /** Signing in as `user`, before the token is written: the changes made natively for anyone else go. */
    @PluginMethod
    fun signIn(call: PluginCall) {
        val user = call.getString("user")!!
        work(call, R.string.deleting_others_changes) {
            Changes.signIn(context, user)
            JSObject()
        }
    }

    /** The changes made natively for `user` and not sent yet, as JSON `[{id, ops}]`, which the app takes
     * in; anyone else's go (docs/android.md#原生发出的改动). */
    @PluginMethod
    fun takeChanges(call: PluginCall) {
        val user = call.getString("user")!!
        work(call, R.string.reading_changes) { JSObject().put("changes", Changes.takeOver(context, user)) }
    }

    /** Signed out: the changes made natively and not sent yet go. */
    @PluginMethod
    fun forgetChanges(call: PluginCall) = work(call, R.string.deleting_changes) {
        Changes.forget(context)
        JSObject()
    }

    /** The widgets on the home screen, in the order they were put there: `{widgets: [{id, kind, filter?,
     * inherits?}]}`, `kind` one of `next`, `agenda`, `week`, `timeline` and `month`, `filter` what it lists
     * as the app picked it, none for all, and `inherits` there as the version with one list for all of
     * them was left, to list what “接下来” did (docs/android/widgets.md#小组件的设置). */
    @PluginMethod
    fun widgets(call: PluginCall) {
        val kinds = listOf(
            "next" to NextWidgetReceiver::class.java,
            "agenda" to AgendaWidgetReceiver::class.java,
            "week" to WeekWidgetReceiver::class.java,
            "timeline" to TimelineWidgetReceiver::class.java,
            "month" to MonthWidgetReceiver::class.java,
        )
        val placed = kinds.flatMap { (kind, receiver) -> Widget.ids(context, receiver).map { it to kind } }.sortedBy { it.first }
        val widgets = JSONArray(
            placed.map { (id, kind) ->
                val prefs = Widget.of(context, id)
                JSONObject().put("id", id).put("kind", kind).putOpt("filter", Widget.chosen(prefs)).putOpt("inherits", Widget.inherits(prefs).takeIf { it })
            },
        )
        call.resolve(JSObject().put("widgets", widgets))
    }

    /** Has the widget `id` list what `filter`, the app's JSON of it, lets through, its fetches asking for
     * the `folders` and `tags` as the `next` tool takes them; none for all. */
    @PluginMethod
    fun setWidgetFilter(call: PluginCall) {
        val id = call.getInt("id")!!
        val chosen = call.getString("filter")
        val filter = Filter(call.getArray("folders")?.toString(), call.getArray("tags")?.toString())
        work(call, R.string.setting_widget_filter) {
            Widget.choose(context, id, chosen, filter)
            JSObject()
        }
    }

    /** Hands the widgets their lists, `lists`, as JSON `[{filter?, folders?, tags?, tasks?, agenda?}]`: one
     * for each `filter` the widgets list, as `setWidgetFilter` takes it, with the “接下来” widgets' `tasks`
     * in the shape of the `next` tool's, and the others' `agenda` of the `agenda` tool's; as of the change
     * `seq`, without which, as when signing out, they replace whatever the widgets have. At `nextStart`, as
     * the `next` tool's `next_start` gives it, the widgets fetch their lists themselves. */
    @PluginMethod
    fun updateWidgets(call: PluginCall) {
        val lists = JSONArray(call.getString("lists")!!)
        // Not `getLong`: that gives nothing for a number small enough to arrive as an Int.
        val seq = call.data.takeIf { it.has("seq") }?.getLong("seq")
        val nextStart = call.getString("nextStart")
        work(call, R.string.updating_widgets) {
            var kept = false
            for (list in (0 until lists.length()).map(lists::getJSONObject)) {
                val chosen = list.optString("filter").ifEmpty { null }
                val filter = Filter(list.optJSONArray("folders")?.toString(), list.optJSONArray("tags")?.toString())
                list.optJSONArray("tasks")?.let { kept = Widget.show(context, chosen, filter, it.toString(), seq) || kept }
                list.optJSONObject("agenda")?.let { kept = Agenda.show(context, chosen, filter, it.toString(), seq) || kept }
            }
            if (kept) Widget.refreshAt(context, nextStart)
            JSObject()
        }
    }

    /** Empties the widgets: signed out. */
    @PluginMethod
    fun clearWidgets(call: PluginCall) = work(call, R.string.updating_widgets) {
        Widget.forget(context)
        Agenda.forget(context)
        JSObject()
    }

    /** Hands the widgets what is written with each day: see `Agenda.label`. */
    @PluginMethod
    fun updateDays(call: PluginCall) {
        val days = call.getString("days")!!
        work(call, R.string.updating_days) {
            Agenda.label(context, days)
            JSObject()
        }
    }

    /** How the widgets look: see `Look`. */
    @PluginMethod
    fun widgetLook(call: PluginCall) {
        call.resolve(JSObject.fromJSONObject(Widget.look(context).json()))
    }

    /** The palettes of the theme colour, with the folders' colours, for the widgets, the notifications
     * and the reminder card: `colors`, as `Palettes.from` reads them. */
    @PluginMethod
    fun updateColors(call: PluginCall) {
        val colors = call.getString("colors")!!
        work(call, R.string.updating_colors) {
            Widget.setPalettes(context, colors)
            JSObject()
        }
    }

    /** Whether the widgets write due dates as the days left: `on`, the app's “倒数日”. */
    @PluginMethod
    fun updateCountdown(call: PluginCall) {
        val on = call.getBoolean("on")!!
        work(call, R.string.updating_countdown) {
            Widget.setCountdown(context, on)
            JSObject()
        }
    }

    /** The web app's language, `language` as its `Language` has it, which the widgets, the notifications
     * and the app's own screens speak too (docs/design/languages.md#用哪种). */
    @PluginMethod
    fun setLanguage(call: PluginCall) {
        val language = call.getString("language")!!
        work(call, R.string.setting_language) {
            Widget.setLanguage(context, language)
            Channels.create(context)
            JSObject()
        }
    }

    @PluginMethod
    fun setWidgetLook(call: PluginCall) = work(call, R.string.setting_look) {
        Widget.setLook(context, Look.from(call.data))
        JSObject()
    }

    /** Where the tasks with a deadline are written in the system calendar: `target`, `own` or the
     * id of one of the device's calendars, or nothing. See `DeviceCalendar`. */
    @PluginMethod
    fun calendar(call: PluginCall) = work(call, R.string.reading_calendar_settings) {
        JSObject().put(
            "target",
            when (val t = DeviceCalendar.target(context)) {
                null -> null
                DeviceCalendar.Target.Own -> "own"
                is DeviceCalendar.Target.Device -> t.id
            },
        )
    }

    @PluginMethod
    fun calendars(call: PluginCall) = work(call, R.string.reading_calendars) { JSObject().put("calendars", DeviceCalendar.calendars(context)) }

    @PluginMethod
    fun setCalendar(call: PluginCall) {
        val target = when (val t = call.data.opt("target")) {
            null -> null
            "own" -> DeviceCalendar.Target.Own
            else -> DeviceCalendar.Target.Device((t as Number).toLong())
        }
        work(call, R.string.setting_calendar) {
            DeviceCalendar.setTarget(context, target)
            JSObject()
        }
    }

    @PluginMethod
    fun updateCalendar(call: PluginCall) {
        val events = call.getString("events")!!
        work(call, R.string.updating_calendar) {
            DeviceCalendar.update(context, events)
            JSObject()
        }
    }

    @PluginMethod
    fun clearCalendar(call: PluginCall) = work(call, R.string.clearing_calendar) {
        DeviceCalendar.clear(context)
        JSObject()
    }

    @PluginMethod
    fun openAppSettings(call: PluginCall) {
        val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
        context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        call.resolve()
    }

    /** This APK's version, and its native version, which builds of the web app may need. */
    @PluginMethod
    fun appInfo(call: PluginCall) {
        call.resolve(JSObject().put("version", BuildConfig.VERSION_NAME).put("native", BuildConfig.NATIVE))
    }

    /** The app icon chosen, which shows once the user leaves the app, or else the one shown (`AppIcon`). */
    @PluginMethod
    fun appIcon(call: PluginCall) {
        call.resolve(JSObject().put("icon", AppIcon.chosen(context)))
    }

    @PluginMethod
    fun setAppIcon(call: PluginCall) {
        AppIcon.choose(context, call.getString("icon")!!)
        call.resolve()
    }

    /** The web app has started: the build being tried works. */
    @PluginMethod
    fun webReady(call: PluginCall) {
        WebUpdate.ready(context)
        call.resolve()
    }

    /** Shows the keyboard for the field the page has focused: a page cannot itself, but on a tap. As
     * soon as the window has the focus, should it not yet, coming to the front. */
    @PluginMethod
    fun showKeyboard(call: PluginCall) {
        activity.runOnUiThread {
            val page = bridge.webView
            page.requestFocus()
            WindowCompat.getInsetsController(activity.window, page).show(WindowInsetsCompat.Type.ime())
            call.resolve()
        }
    }

    /** What another app shared, when it opened the quick add card: `text` and `files`, each a `path`
     * in the cache, `name` and `type`; or, past `max` bytes and not of type `shrunk`, `name` and
     * `tooLarge`; or why it could not be read, `error`. Nothing else, or once taken
     * (docs/android.md#快速添加小窗). */
    @PluginMethod
    fun takeShared(call: PluginCall) = work(call, R.string.reading_shared) {
        (activity as? QuickAddActivity)?.takeShared(call.data.getLong("max"), call.getString("shrunk")) ?: JSObject()
    }

    /** Closes the quick add card, back to the app it was opened over, saying `toast` there if given. */
    @PluginMethod
    fun closeCard(call: PluginCall) {
        call.getString("toast")?.let { Toast.makeText(context, it, Toast.LENGTH_SHORT).show() }
        activity.finish()
        call.resolve()
    }

    /** Opens the app at `url`, `nexttodo://…` as the widgets do, and closes the quick add card. */
    @PluginMethod
    fun openApp(call: PluginCall) {
        activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(call.getString("url")!!), context, AppActivity::class.java))
        activity.finish()
        call.resolve()
    }

    /** Downloads the build of the web app on `server`, the one signed in to, for the next start: see
     * `WebUpdate`. */
    @PluginMethod
    fun updateWeb(call: PluginCall) {
        val server = call.getString("server")!!
        work(call, R.string.downloading_version) { JSObject().put("staged", WebUpdate.update(context, server)) }
    }

    /** Downloads the APK at `url` and hands it to the system installer. Without the permission to
     * install apps, opens the page that allows it instead and resolves `started: false`. One download
     * at a time: asked again meanwhile, it resolves at once. */
    @PluginMethod
    fun installApp(call: PluginCall) {
        if (!context.packageManager.canRequestPackageInstalls()) {
            val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
            context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            call.resolve(JSObject().put("started", false))
            return
        }
        val url = call.getString("url")!!
        if (!installing.compareAndSet(false, true)) return call.resolve(JSObject().put("started", true))
        work(call, R.string.downloading_version) {
            try {
                val dir = File(context.cacheDir, "update")
                if (!cleared) {
                    dir.deleteRecursively()
                    cleared = true
                }
                dir.mkdirs()
                // A file of its own, which nothing writes while the installer reads it.
                val apk = File.createTempFile("NextTodo-", ".apk", dir)
                apk.writeBytes(download(url))
                val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", apk)
                val intent = Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                context.startActivity(intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK))
                JSObject().put("started", true)
            } finally {
                installing.set(false)
            }
        }
    }

    /** Local mode (`Local`): the server's address, the session's token, the local user and the epoch,
     * as the app's start left them. Should the server not have started, it tries again, and rejects
     * with code `locked` while an earlier process of the app still has the data; with code `blocked`
     * while the system keeps the app from reaching it. */
    @PluginMethod
    fun openLocal(call: PluginCall) {
        CoroutineScope(Dispatchers.IO).launch {
            try {
                call.resolve(Local.open(context).also { Local.reach(context, it.getString("url")!!) })
            } catch (e: Local.StartFailed) {
                call.reject(e.message, if (e.locked) "locked" else null)
            } catch (e: Local.Blocked) {
                call.reject(e.message, "blocked")
            } catch (e: Exception) {
                val speaking = Language.speaking(context)
                call.reject(forUser(speaking, speaking.getString(R.string.opening_local), e), kind(e), e)
            }
        }
    }

    /** Starts local mode's server here, to enter it: the local user, whose data it has. */
    @PluginMethod
    fun startLocal(call: PluginCall) = work(call, R.string.starting_local) { JSObject().put("user", Local.start(context).getString("user")) }

    /** Enters local mode, or leaves it, from the next start: see `restart`. */
    @PluginMethod
    fun setLocalMode(call: PluginCall) = work(call, R.string.switching_local) {
        Local.set(context, call.getBoolean("on")!!)
        JSObject()
    }

    /** Ends the app's process and opens the app again. */
    @PluginMethod
    fun restart(call: PluginCall) {
        Restart.start(activity)
        call.resolve()
    }

    /** Scans a QR code that starts with `prefix`: `text`, or nothing when the user went back. */
    @PluginMethod
    fun scanQr(call: PluginCall) {
        startActivityForResult(call, Intent(context, ScanActivity::class.java).putExtra(ScanActivity.PREFIX, call.getString("prefix")), "scanned")
    }

    @ActivityCallback
    private fun scanned(call: PluginCall?, result: ActivityResult) {
        val text = result.data?.getStringExtra(ScanActivity.TEXT)
        call?.resolve(if (text == null) JSObject() else JSObject().put("text", text))
    }

    /** Asks where to save a backup, offering `name`, and writes it there: `saved`, the file's name, or
     * nothing when the user cancelled. Through a file in the cache, which the server writes. */
    @PluginMethod
    fun backupLocal(call: PluginCall) {
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType("application/x-tar")
            .putExtra(Intent.EXTRA_TITLE, call.getString("name"))
        startActivityForResult(call, intent, "backupTo")
    }

    /** Without `call`, lost should the app have been ended meanwhile, no one waits for the backup. */
    @ActivityCallback
    private fun backupTo(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val uri = result.data?.data ?: return call.resolve()
        work(call, R.string.backing_up) {
            val file = File.createTempFile("backup-", ".tar", context.cacheDir)
            try {
                Local.backup(context, file)
                context.contentResolver.openOutputStream(uri, "wt")!!.use { out -> file.inputStream().use { it.copyTo(out) } }
            } finally {
                file.delete()
            }
            JSObject().put("saved", name(uri))
        }
    }

    /** Asks for a backup, and prepares it to replace the data: `picked`, whether the user picked one.
     * Through a file in the cache, which the server reads. Works without the server, which may have
     * failed to start. */
    @PluginMethod
    fun prepareRestore(call: PluginCall) {
        startActivityForResult(call, Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), "restoreFrom")
    }

    @ActivityCallback
    private fun restoreFrom(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val uri = result.data?.data ?: return call.resolve(JSObject().put("picked", false))
        work(call, R.string.reading_backup) {
            val file = File.createTempFile("restore-", null, context.cacheDir)
            try {
                context.contentResolver.openInputStream(uri)!!.use { input -> file.outputStream().use { input.copyTo(it) } }
                Local.prepare(context, file)
            } finally {
                file.delete()
            }
            JSObject().put("picked", true)
        }
    }

    /** The user's go-ahead: the backup prepared replaces the data when the app starts next. */
    @PluginMethod
    fun commitRestore(call: PluginCall) = work(call, R.string.restoring) {
        Local.commit(context)
        JSObject()
    }

    /** The directory of attachment `id`'s file, to open or save: the id read as one, a single part of
     * the path whatever the page sends. */
    private fun directory(id: String) = File(context.cacheDir, "$ATTACHMENTS/${UUID.fromString(id)}")

    /** The file in it, under the name the attachment goes by. */
    private fun attachment(id: String, name: String) = File(directory(id), fileName(context, name))

    /** The attachments opened in the last run go as the page loads: the app's page, not the quick add
     * card's, which would take away a file just handed to another app. */
    override fun load() {
        if (activity !is QuickAddActivity) File(context.cacheDir, ATTACHMENTS).deleteRecursively()
    }

    /** Writes the `first` piece of an attachment's file, or the next, base64 `data`: the bridge takes
     * no whole file (docs/android.md#附件). Beside the file until the `last`, which puts it in place
     * whole: an app reading the file never gets part of it. */
    @PluginMethod
    fun writeAttachment(call: PluginCall) = work(call, R.string.reading_attachment) {
        val id = call.getString("id")!!
        val file = attachment(id, call.getString("name")!!)
        val part = File(directory(id).path + ".part")
        val data = Base64.decode(call.getString("data")!!, Base64.DEFAULT)
        if (call.getBoolean("first")!!) {
            file.parentFile!!.mkdirs()
            part.writeBytes(data)
        } else {
            part.appendBytes(data)
        }
        if (call.getBoolean("last")!! && !part.renameTo(file)) throw UserError(Language.speaking(context).getString(R.string.attachment_not_written))
        JSObject()
    }

    /** Hands the file written to an app for its `type`, allowed to read it. */
    @PluginMethod
    fun openAttachment(call: PluginCall) = work(call, R.string.opening_attachment) {
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", attachment(call.getString("id")!!, call.getString("name")!!))
        val intent = Intent(Intent.ACTION_VIEW).setDataAndType(uri, call.getString("type"))
        try {
            context.startActivity(intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: ActivityNotFoundException) {
            throw UserError(Language.speaking(context).getString(R.string.no_app_for_file))
        }
        JSObject()
    }

    /** Asks where to save the file written, offering its name, and copies it there: `saved`, the
     * file's name, or nothing when the user cancelled. */
    @PluginMethod
    fun saveAttachment(call: PluginCall) {
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(call.getString("type"))
            .putExtra(Intent.EXTRA_TITLE, fileName(context, call.getString("name")!!))
        startActivityForResult(call, intent, "saveTo")
    }

    @ActivityCallback
    private fun saveTo(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val uri = result.data?.data ?: return call.resolve()
        work(call, R.string.saving_attachment) {
            val file = attachment(call.getString("id")!!, call.getString("name")!!)
            context.contentResolver.openOutputStream(uri, "wt")!!.use { out -> file.inputStream().use { it.copyTo(out) } }
            JSObject().put("saved", name(uri))
        }
    }

    /** What the user sees a document called. */
    private fun name(uri: Uri): String =
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)!!.use {
            it.moveToFirst()
            it.getString(0)
        }
}

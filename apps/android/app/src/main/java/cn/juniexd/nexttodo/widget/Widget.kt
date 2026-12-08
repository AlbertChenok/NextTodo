package cn.juniexd.nexttodo.widget

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProviderInfo
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.os.Build
import android.widget.Toast
import androidx.collection.intSetOf
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpSize
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.updateAll
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import cn.juniexd.nexttodo.Due
import cn.juniexd.nexttodo.HttpError
import cn.juniexd.nexttodo.Language
import cn.juniexd.nexttodo.Local
import cn.juniexd.nexttodo.Occurrence
import cn.juniexd.nexttodo.Palettes
import cn.juniexd.nexttodo.Server
import cn.juniexd.nexttodo.reminders.Reminders
import java.io.IOException
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.temporal.ChronoUnit
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/** What a widget lists, which its fetches ask for (docs/android/widgets.md#小组件的设置): the paths of
 * the folders and the tags, as the `next` tool takes them, each a JSON array; none for all. */
data class Filter(val folders: String?, val tags: String?) {
    /** `args` asking for what it lets through. */
    fun on(args: JSONObject): JSONObject = args.apply {
        folders?.let { put("folders", JSONArray(it)) }
        tags?.let { put("tags", JSONArray(it)) }
    }

    fun write(edit: SharedPreferences.Editor): SharedPreferences.Editor = edit.putString(FOLDERS, folders).putString(TAGS, tags)

    /** The name of its one folder, with no tags: the widget's title then. */
    val folder: String? get() = folders?.let(::JSONArray)?.takeIf { tags == null && it.length() == 1 }?.getString(0)?.substringAfterLast('/')

    companion object {
        const val FOLDERS = "folders"
        const val TAGS = "tags"
        val ALL = Filter(null, null)
        fun read(prefs: SharedPreferences) = Filter(prefs.getString(FOLDERS, null), prefs.getString(TAGS, null))
    }
}

/** A task as the widget shows it, in the folder at `folder`. `dueBy` is the deadline of a task after it that it is to make, should
 * that come first (docs/design/dates.md#后续的截止); `lastDone` the last day a repeating one was done, and
 * `occurrence` the time shown; `step`, which step it is along its dependencies, such as `2/5`. */
data class Item(val id: String, val title: String, val folder: String, val due: Due?, val dueBy: Due?, val lastDone: LocalDate?, val occurrence: Occurrence?, val step: String?)

/** What the widget shows: the list with the tasks just ticked off in it, each `ticked` at its time
 * should it repeat, and how many `more` there are past it; or that the app is signed out. With the `look` the user chose. As of `now`, to the minute,
 * which what it says of the time goes by: a part of it, so that the widget is drawn again as the time
 * alone moves on. Its `title` the folder it lists, should it list one (`Filter.folder`). */
data class Shown(val signedIn: Boolean, val items: List<Item>, val more: Int, val ticked: Set<Pair<String, Occurrence?>>, val look: Look, val palettes: Palettes, val countdown: Boolean, val now: LocalDateTime, val speaking: Context, val title: String? = null)

/** How the widgets show the folder at `path`: `/学习/毕业论文` reads `学习 / 毕业论文`; the root, nothing. */
internal fun folderName(path: String) = path.removePrefix("/").replace("/", " / ")

/** How the launcher's list of widgets shows one laid out for its size: as it starts, 4×2 to 4×4. Drawn
 * at its least, it would leave out what it leaves out there, the month's titles say. */
internal fun previewAt(width: Dp, height: Dp) = SizeMode.Responsive(setOf(DpSize(width, height)))

/** The widgets' look, and the “接下来” widgets' lists, each kept in the widget's own preferences:
 * written by the app, or fetched from the server. */
object Widget {
    /** How all the widgets look. */
    fun prefs(context: Context) = context.getSharedPreferences("widget", Context.MODE_PRIVATE)

    /** A widget's own: what it lists, as the app picked it (`CHOSEN`) and as its fetches ask for it
     * (`Filter`), and its list, the “接下来” widget's as kept here, the others' as `Agenda` keeps theirs.
     * Deleted with the widget. */
    fun of(context: Context, id: Int): SharedPreferences = context.getSharedPreferences("widget-$id", Context.MODE_PRIVATE)

    /** The filter the app picked for the widget, as JSON, which it hands the lists of; none for all. */
    private const val CHOSEN = "chosen"

    fun chosen(prefs: SharedPreferences): String? = prefs.getString(CHOSEN, null)

    /** Kept by a widget on the home screen as the version with one list for all of them was left: it is
     * to list what “接下来” did, as the app picks it (`split`). */
    private const val INHERITS = "inherits"

    fun inherits(prefs: SharedPreferences) = prefs.getBoolean(INHERITS, false)

    private const val TASKS = "tasks"

    /** A list is as of a change on the server, by its sequence number, kept with it: one as of an
     * earlier change than the list kept is not written. The app's copy can be behind the server's,
     * just started or back from being frozen in the background, and its list older than the one the
     * widget fetched. A list as of no change, the empty one of signing out, replaces any, and any
     * replaces it. */
    private const val SEQ = "seq"

    /** The most tasks the widget lists, the rest only counted: the launcher is handed all of them at
     * once, some 14KB each, and takes no more than 1MB. */
    private const val MOST = 20

    /** How many tasks there are past the list kept: those the server did not give. */
    private const val MORE = "more"

    /** Until when what the widget last drawn says of the time holds, as `until` gave it then. */
    private const val UNTIL = "until"

    /** The palettes the app last handed over, as JSON. */
    private const val PALETTES = "palettes"

    /** Whether due dates are written as the days left, as the app last said. */
    private const val COUNTDOWN = "countdown"

    /** When what the widget says of the time, drawn with `items` at `now`, comes to be otherwise: at the
     * next midnight, for dates read as from today, or as a task falls due; never, when it says nothing
     * of the time. Worked out again later, it gives the same only while that still holds, also should
     * the clock have gone back or the time zone changed. */
    private fun until(items: List<Item>, now: LocalDateTime): LocalDateTime {
        if (items.none { it.due != null || it.dueBy != null || it.lastDone != null }) return LocalDateTime.MAX
        return (items.mapNotNull { (it.due ?: it.dueBy)?.deadline } + now.toLocalDate().plusDays(1).atStartOfDay()).filter { it.isAfter(now) }.min()
    }

    /** How the widgets look (docs/android/widgets.md#小组件的设置). */
    fun look(context: Context) = Look.read(prefs(context))

    suspend fun setLook(context: Context, look: Look) = restyle(context) {
        look.write(it.edit()).apply()
        true
    }

    /** The palettes of the app's theme colour, with its folders' colours: as it last handed them over, or emerald. */
    fun palettes(context: Context): Palettes = prefs(context).getString(PALETTES, null)?.let { Palettes.from(JSONObject(it)) } ?: Palettes.EMERALD

    /** Keeps `palettes`, as `Palettes.from` reads them, and draws the widgets again in them should they
     * have changed. */
    suspend fun setPalettes(context: Context, palettes: String) {
        // Read here, not to fail as the widgets are drawn.
        Palettes.from(JSONObject(palettes))
        restyle(context) { prefs -> (prefs.getString(PALETTES, null) != palettes).also { if (it) prefs.edit().putString(PALETTES, palettes).apply() } }
    }

    /** Whether the widgets write due dates as the days left: as the look's `due` says, by default the app's
     * “倒数日” (docs/ui.md#事项行). */
    fun countdown(context: Context) = when (look(context).due) {
        "date" -> false
        "countdown" -> true
        else -> prefs(context).getBoolean(COUNTDOWN, false)
    }

    /** Keeps `on` as `countdown`, and draws the widgets again should it have changed. */
    suspend fun setCountdown(context: Context, on: Boolean) =
        restyle(context) { prefs -> (prefs.getBoolean(COUNTDOWN, false) != on).also { if (it) prefs.edit().putBoolean(COUNTDOWN, on).apply() } }

    /** Keeps `language` as `Language`'s, and draws the widgets again should it have changed. */
    suspend fun setLanguage(context: Context, language: String) = restyle(context) { Language.set(context, language) }

    /** Runs `change` on the preferences in turn, and should it say so draws all the widgets again, and
     * their previews. */
    private suspend fun restyle(context: Context, change: (SharedPreferences) -> Boolean) {
        if (!writing.withLock { change(prefs(context)) }) return
        NextWidget().updateAll(context)
        AgendaWidget().updateAll(context)
        WeekWidget().updateAll(context)
        TimelineWidget().updateAll(context)
        MonthWidget().updateAll(context)
        setPreviews(context)
    }

    private val previews = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val previewing = Mutex()

    /** Has the launcher's list of widgets show each with example tasks in the look chosen now
     * (`Sample`), on Android 15 and later; before, it shows the app's icon. Apart from what asks for
     * it, and one at a time, so that the latest look is the one shown. The system takes only a few a
     * while, leaving the one set before: the next try sets them again. */
    fun setPreviews(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) return
        val app = context.applicationContext
        previews.launch {
            previewing.withLock {
                val manager = GlanceAppWidgetManager(app)
                for (receiver in listOf(NextWidgetReceiver::class, AgendaWidgetReceiver::class, WeekWidgetReceiver::class, TimelineWidgetReceiver::class, MonthWidgetReceiver::class)) {
                    manager.setWidgetPreviews(receiver, intSetOf(AppWidgetProviderInfo.WIDGET_CATEGORY_HOME_SCREEN))
                }
            }
        }
    }

    /** The “接下来” widgets on the home screen. */
    fun ids(context: Context) = ids(context, NextWidgetReceiver::class.java)

    /** The widgets of `receiver`'s on the home screen, in the order they were put there. */
    fun ids(context: Context, receiver: Class<*>) = AppWidgetManager.getInstance(context).getAppWidgetIds(ComponentName(context, receiver)).sorted()

    /** Changes to the widgets' preferences go one at a time, `Agenda`'s too, each checking, the session
     * too, on what the one before left. */
    internal val writing = Mutex()

    /** Runs `change` on each “接下来” widget's preferences in turn, and draws them again should it say so
     * of any; whether it did. */
    private suspend fun update(context: Context, change: (SharedPreferences) -> Boolean): Boolean {
        val draw = writing.withLock {
            val now = LocalDateTime.now()
            ids(context).map { of(context, it) }.map { prefs -> change(prefs).also { if (it) prefs.edit().putString(UNTIL, until(listed(prefs).first, now).toString()).apply() } }.any { it }
        }
        if (draw) NextWidget().updateAll(context)
        return draw
    }

    /** Keeps `tasks`, with `more` past them, as of the change `seq`, unless the list kept is as of a later
     * one; whether it did. */
    private fun keep(prefs: SharedPreferences, tasks: String, more: Int, seq: Long?): Boolean {
        if (seq != null && prefs.contains(SEQ) && seq < prefs.getLong(SEQ, 0)) return false
        val edit = prefs.edit().putString(TASKS, tasks).putInt(MORE, more)
        if (seq == null) edit.remove(SEQ) else edit.putLong(SEQ, seq)
        Done.keep(prefs, edit, seq)
        edit.apply()
        return true
    }

    /** Has the widget `id` list what `chosen` lets through, its fetches asking for `filter`: the list it
     * has is of what it listed before, and the next replaces it, the app's or the one fetched at once. */
    suspend fun choose(context: Context, id: Int, chosen: String?, filter: Filter) {
        writing.withLock { filter.write(of(context, id).edit().putString(CHOSEN, chosen).remove(SEQ).remove(INHERITS)).apply() }
        started(context)
        // Its title may change.
        NextWidget().updateAll(context)
        Agenda.redraw(context, anyway = true)
    }

    /** Shows `tasks`, the app's list of what `chosen` lets through, as JSON in the shape of the `next`
     * tool's `tasks`, as of the change `seq` its copy has, in each widget listing that, which asks for
     * `filter` from then on, the paths of its folders as they are now. The app's lists come in the order
     * of its sign-ins and sign-outs. Drawn again only when the tasks it lists change, it signs in or out,
     * or what it says of the time no longer holds: the app hands its lists over each time it starts, and
     * Glance draws on the main thread, which holds back the app's first frame. Whether any took it. */
    suspend fun show(context: Context, chosen: String?, filter: Filter, tasks: String, seq: Long?): Boolean {
        var taken = false
        update(context) { prefs ->
            if (chosen(prefs) != chosen) return@update false
            // The folder, a title, renamed.
            val retitled = Filter.read(prefs).folder != filter.folder
            filter.write(prefs.edit()).apply()
            val was = drawn(prefs)
            // A list older than the one kept is not taken, but what that one says of the time may be stale.
            val kept = keep(prefs, tasks, 0, seq)
            taken = taken || kept
            retitled || kept && drawn(prefs) != was || prefs.getString(UNTIL, null) != until(listed(prefs).first, LocalDateTime.now()).toString()
        }
        return taken
    }

    /** What the widget draws of the preferences, but for what it says of the time. */
    private fun drawn(prefs: SharedPreferences) = listed(prefs) to prefs.contains(SEQ)

    /** The tasks the widget lists, the first of those kept but for those done here, with the rows of
     * those being completed where they were, `back`; and how many more there are. */
    private fun listed(prefs: SharedPreferences, back: List<IndexedValue<Item>> = emptyList()): Pair<List<Item>, Int> {
        val items = items(prefs)
        val listed = items.take(MOST).toMutableList()
        val shown = { item: Item -> listed.any { it.id == item.id && it.occurrence == item.occurrence } }
        for ((i, item) in back.sortedBy { it.index }) {
            if (!shown(item)) listed.add(minOf(i, listed.size), item)
        }
        return listed to items.count { !shown(it) } + prefs.getInt(MORE, 0)
    }

    private fun items(prefs: SharedPreferences): List<Item> {
        val list = JSONArray(prefs.getString(TASKS, "[]"))
        val done = Done.of(prefs)
        return (0 until list.length()).map(list::getJSONObject).map { t ->
            val due = t.optJSONObject("due")?.let { Due.from(it) }
            val dueBy = t.optJSONObject("due_by")?.let { Due.from(it) }
            val lastDone = t.optJSONObject("completions")?.let { LocalDate.parse(it.getString("last")) }
            val step = t.optJSONArray("step")?.let { "${it.getInt(0)}/${it.getInt(1)}" }
            Item(t.getString("id"), t.getString("title"), t.getString("folder"), due, dueBy, lastDone, Occurrence.of(t), step)
        }.filter { !Done.hides(done, it.id, it.occurrence) }
    }

    /** A task ticked off and being completed, at its time `occurrence` should it repeat, in the session
     * `token`, with where it was in the list of each “接下来” widget it was in, by its id, and in each
     * of the others' lists of its day (`Agenda.place`). */
    private data class Ticked(val occurrence: Occurrence?, val rows: Map<Int, IndexedValue<Item>>, val entries: Map<Int, IndexedValue<Entry>>, val token: String)

    /** The tasks being completed: each stays where it was, shown done, until it goes, whatever lists
     * come meanwhile; in its own session only. Kept in memory, as the completing is: should the app be
     * stopped, both end. */
    private val ticked = MutableStateFlow<Map<String, Ticked>>(emptyMap())

    /** Each time a task is ticked off, or done being completed. */
    val ticking: Flow<*> = ticked

    /** The tasks being completed in this session, as the “一周” widget `id` lists them. */
    fun ticked(context: Context, id: Int): List<IndexedValue<Entry>> = Server.token(context).let { token -> ticked.value.values.filter { it.token == token }.mapNotNull { it.entries[id] } }

    /** What the widget `id` shows now. */
    fun shown(context: Context, id: Int): Shown {
        val token = Server.token(context)
        val ticked = ticked.value.filterValues { it.token == token }
        val prefs = of(context, id)
        val (items, more) = listed(prefs, ticked.values.mapNotNull { it.rows[id] })
        return Shown(token != null, items, more, ticked.map { (task, t) -> task to t.occurrence }.toSet(), look(context), palettes(context), countdown(context), LocalDateTime.now().truncatedTo(ChronoUnit.MINUTES), Language.speaking(context), Filter.read(prefs).folder)
    }

    /** Hides a task done in session `token` from the list, as `Done.hide` says, unless signed in again
     * since. */
    suspend fun hide(context: Context, task: String, occurrence: Occurrence?, token: String, seq: Long?) = update(context) { prefs ->
        val mine = Server.token(context) == token
        if (mine) Done.hide(prefs, task, occurrence, seq, prefs.getLong(SEQ, 0).takeIf { prefs.contains(SEQ) })
        mine
    }

    /** Shows a task again whose completion, of its time `occurrence`, the server turned down. */
    suspend fun unhide(context: Context, task: String, occurrence: Occurrence?) = update(context) { Done.unhide(it, task, occurrence) }

    /** What the widget `id` shows, each time its list, the look, the sign-in or the language changes: an
     * empty list stays empty when the app signs in or out. */
    fun changes(context: Context, id: Int): Flow<Shown> = callbackFlow {
        val watched = listOf(of(context, id), prefs(context), Server.prefs(context), Language.prefs(context))
        val listener = SharedPreferences.OnSharedPreferenceChangeListener { _, _ -> trySend(shown(context, id)) }
        watched.forEach { it.registerOnSharedPreferenceChangeListener(listener) }
        // Also sends what to show at once: it may have changed since read for the first composition,
        // before the listener was there.
        launch { ticked.collect { trySend(shown(context, id)) } }
        awaitClose { watched.forEach { it.unregisterOnSharedPreferenceChangeListener(listener) } }
    }

    /** Fetches the lists from the server when signed in, one for each filter the widgets ask for, and
     * with each the next start, which the other widgets go by too: it is of all the tasks, whatever the
     * filter; with none fetched, no “接下来” widget or each of their folders not found, it alone. An
     * answer for a session that has ended meanwhile is dropped. A folder listed that has been renamed or
     * deleted elsewhere leaves the list as it is until the app hands over the paths as they are now. */
    suspend fun refresh(context: Context) {
        val token = Server.token(context) ?: return
        // Set as each comes: one failing after leaves it.
        val startAt = { data: JSONObject -> refreshAt(context, data.optString("next_start").ifEmpty { null }) }
        try {
            var fetched = false
            for (picked in ids(context).map { Filter.read(of(context, it)) }.distinct()) {
                val (data, seq) = try {
                    Server.next(context, token, MOST, picked)
                } catch (e: HttpError) {
                    if (e.status == 404 && picked.folders != null) continue
                    throw e
                }
                fetched = true
                startAt(data)
                val tasks = data.getJSONArray("tasks")
                // Another filter chosen meanwhile, it is a list of the one before.
                update(context) {
                    Server.token(context) == token && Filter.read(it) == picked && keep(it, tasks.toString(), data.getInt("total") - tasks.length(), seq)
                }
            }
            if (!fetched && showsReady(context)) startAt(Server.next(context, token, 1, Filter.ALL).first)
        } catch (e: HttpError) {
            if (e.status == 401) return ended(context, token)
            throw e
        }
    }

    /** Shows `task` at its time `occurrence` done where it is in the lists, whatever lists come, while it
     * is being completed in session `token`. */
    suspend fun tick(context: Context, task: String, occurrence: Occurrence?, token: String) {
        val rows = ids(context).mapNotNull { id -> shown(context, id).items.withIndex().find { it.value.id == task && it.value.occurrence == occurrence }?.let { id to it } }
        val entries = Agenda.ids(context).mapNotNull { id -> Agenda.place(context, id, task, occurrence)?.let { id to it } }
        ticked.update { it + (task to Ticked(occurrence, rows.toMap(), entries.toMap(), token)) }
        NextWidget().updateAll(context)
        WeekWidget().updateAll(context)
    }

    suspend fun untick(context: Context, task: String, token: String) {
        // Signed in again, the same task may have been ticked off in the new session meanwhile.
        ticked.update { if (it[task]?.token == token) it - task else it }
        NextWidget().updateAll(context)
        WeekWidget().updateAll(context)
    }

    /** The server says the session `token` has ended: unless the app has signed in again since, sign
     * out, and the widgets ask to sign in again. */
    suspend fun ended(context: Context, token: String) {
        if (!writing.withLock { Server.ended(context, token) }) return
        forget(context)
        Agenda.forget(context)
    }

    /** Empties the lists: signed out, or they are of data that is there no more (docs/local.md#数据代号). */
    suspend fun forget(context: Context) {
        update(context) { keep(it, "[]", 0, null) }
        refreshAt(context, null)
    }

    /** The widgets `ids` are taken off the home screen. */
    fun removed(context: Context, ids: IntArray) = ids.forEach { context.deleteSharedPreferences("widget-$it") }

    /** Of the widgets `ids` the launcher has updated, those just put there have no list yet: theirs
     * at once, as soon as online. */
    fun updated(context: Context, ids: IntArray) {
        if (ids.any { of(context, it).all.isEmpty() }) started(context)
    }

    /** From the version with one list for all the widgets, “接下来”'s on this phone: each on the home
     * screen takes it, and what it was of, as `Agenda`'s take its data (docs/android/widgets.md#小组件的设置). */
    fun split(context: Context) {
        move(context, prefs(context), ids(context), listOf(TASKS, MORE, SEQ, UNTIL, Done.KEY, Filter.FOLDERS, Filter.TAGS))
        Agenda.split(context)
    }

    /** Moves what `keys` hold in `from` to the preferences of each of the widgets `ids`. */
    internal fun move(context: Context, from: SharedPreferences, ids: List<Int>, keys: List<String>) {
        val kept = from.all.filterKeys { it in keys }
        if (kept.isEmpty()) return
        for (id in ids) {
            val edit = of(context, id).edit().putBoolean(INHERITS, true)
            for ((key, value) in kept) {
                when (value) {
                    is String -> edit.putString(key, value)
                    is Int -> edit.putInt(key, value)
                    is Long -> edit.putLong(key, value)
                }
            }
            edit.commit()
        }
        from.edit().apply { kept.keys.forEach { remove(it) } }.commit()
    }

    suspend fun toast(context: Context, text: String) = withContext(Dispatchers.Main) {
        Toast.makeText(context, text, Toast.LENGTH_LONG).show()
    }

    /** When, in milliseconds, the clock here first reads `local`: now, should it have already; a time
     * skipped as summer time begins comes as it ends the skip; in the hour that leaving it repeats, the
     * one still to come. */
    fun firstReads(local: LocalDateTime): Long {
        val zone = ZoneId.systemDefault()
        val now = ZonedDateTime.now(zone)
        val change = zone.rules.getTransition(local)
        return when {
            !local.isAfter(now.toLocalDateTime()) -> now
            change == null -> local.atZone(zone)
            change.isGap -> change.instant.atZone(zone)
            else -> local.atZone(zone).let { if (it.isBefore(now)) it.withLaterOffsetAtOverlap() else it }
        }.toInstant().toEpochMilli()
    }

    /** Whether there is a “接下来” widget on the home screen to keep up to date. */
    fun placed(context: Context) = ids(context).isNotEmpty()

    /** Whether there is a widget on the home screen that shows which tasks can be done, “接下来”, “一周”,
     * “时间轴” or “月历”: that changes as tasks start (`refreshAt`). */
    fun showsReady(context: Context) =
        placed(context) || listOf(WeekWidgetReceiver::class.java, TimelineWidgetReceiver::class.java, MonthWidgetReceiver::class.java).any { placed(context, it) }

    /** Whether there is a widget of `receiver`'s on the home screen. */
    fun placed(context: Context, receiver: Class<*>) = ids(context, receiver).isNotEmpty()

    /** Refreshes come while online, but in local mode not syncing, whose server is in the app. */
    private fun online(context: Context) = Constraints.Builder().setRequiredNetworkType(Local.network(context)).build()

    /** Every 15 minutes, the shortest WorkManager allows, for both widgets. Updates the refreshes there
     * are to the mode now, keeping when they come. */
    fun schedule(context: Context) {
        val request = PeriodicWorkRequestBuilder<RefreshWorker>(15, TimeUnit.MINUTES).setConstraints(online(context)).build()
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(WORK, ExistingPeriodicWorkPolicy.UPDATE, request)
    }

    /** Fetches the list when the next task starts, `2026-11-16` or `2026-11-16 20:05` here, as the
     * `next` tool's `next_start` gives it: it comes into the list also with the app not running, and
     * that list sets the one after. An alarm, as reminders have, on time and in place of the one set
     * before; none without a start, or without a widget that shows which tasks can be done. Set with
     * each fetched from the server, and with each list the app hands over that is kept: its copy may be
     * behind. */
    fun refreshAt(context: Context, start: String?) {
        val alarms = context.getSystemService(AlarmManager::class.java)
        val alarm = PendingIntent.getBroadcast(
            context,
            0,
            Intent(context, NextWidgetReceiver::class.java).setAction(NextWidgetReceiver.STARTED),
            PendingIntent.FLAG_IMMUTABLE,
        )
        if (start == null || !showsReady(context)) {
            alarms.cancel(alarm)
            return
        }
        val (date, time) = start.split(' ').let { it[0] to it.getOrNull(1) }
        // As starts are told by the clock here.
        val at = firstReads(LocalDate.parse(date).atTime(time?.let(LocalTime::parse) ?: LocalTime.MIDNIGHT))
        when {
            Reminders.exact(context) -> alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarm)
            else -> alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarm)
        }
    }

    /** A task has started, by the alarm `refreshAt` set, or a widget is to list other tasks than its
     * list has: the lists now, as soon as online. */
    fun started(context: Context) {
        val request = OneTimeWorkRequestBuilder<RefreshWorker>().setConstraints(online(context)).build()
        WorkManager.getInstance(context).enqueueUniqueWork(START, ExistingWorkPolicy.REPLACE, request)
    }

    /** The last of a kind of widget is gone: the refreshes go with the last of all, the start's alarm
     * with the last that shows which can be done. */
    fun unschedule(context: Context) {
        if (!placed(context) && !Agenda.placed(context)) WorkManager.getInstance(context).cancelUniqueWork(WORK)
        if (!showsReady(context)) refreshAt(context, null)
    }

    /** In local mode syncing through a drive, reads in what other devices wrote there first, waiting up
     * to `waitMs` (docs/local/drive.md#运行): what the local server has is not new else. Whether it is
     * all read in, as it is when not syncing. */
    suspend fun pull(context: Context, waitMs: Long): Boolean =
        !Local.on(context) || withContext(Dispatchers.IO) { Local.pull(waitMs) }

    /** How long a tap on a refresh button waits for the drive, as syncing now in the app does. */
    const val TAPPED_PULL_MS = 15_000L

    private const val WORK = "widget-refresh"
    private const val START = "widget-start"
}

/** A NextTodo widget's: each keeps what it lists, and its list (`Widget.of`). */
abstract class WidgetReceiver : GlanceAppWidgetReceiver() {
    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        super.onUpdate(context, appWidgetManager, appWidgetIds)
        Widget.updated(context, appWidgetIds)
    }

    override fun onDeleted(context: Context, appWidgetIds: IntArray) {
        super.onDeleted(context, appWidgetIds)
        Widget.removed(context, appWidgetIds)
    }
}

class RefreshWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    // Held up, as by a connection dropped as the system lets the job run, or the server busy: again
    // soon, not in 15 minutes, with what was read in meanwhile. Only a few times: the backoff doubles,
    // and a drive or server out of reach for long would put the next refresh off for hours. Failing
    // otherwise, it waits for the next one.
    override suspend fun doWork(): Result {
        val soon = runAttemptCount < RETRIES
        return try {
            val synced = Widget.pull(applicationContext, PULL_WAIT_MS)
            // For the “一周” widget too, the list's next start.
            if (Widget.showsReady(applicationContext)) Widget.refresh(applicationContext)
            if (Agenda.placed(applicationContext)) Agenda.refresh(applicationContext)
            if (synced || !soon) Result.success() else Result.retry()
        } catch (e: Exception) {
            if (soon && (e is IOException || e is HttpError && e.passing)) Result.retry() else throw e
        }
    }

    private companion object {
        /** How long the list waits for what is new in the drive, fetched all the same then. Long, as
         * nobody waits on it: a sync started afresh takes a few requests of a second or two each
         * (Nutstore), and a list taken before it is done stays until the next refresh. */
        const val PULL_WAIT_MS = 60_000L

        const val RETRIES = 2
    }
}

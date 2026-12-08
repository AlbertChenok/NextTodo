package cn.juniexd.nexttodo.widget

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import androidx.glance.appwidget.updateAll
import cn.juniexd.nexttodo.Due
import cn.juniexd.nexttodo.HttpError
import cn.juniexd.nexttodo.Language
import cn.juniexd.nexttodo.Occurrence
import cn.juniexd.nexttodo.Palettes
import cn.juniexd.nexttodo.Server
import cn.juniexd.nexttodo.reminders.Reminders
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.temporal.ChronoUnit
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONObject

/** A task on a day of the agenda, in the folder at `folder`: due then, or `later`, a time a repeating one is due after the one
 * due now; `ready` to do, not waiting for others or its start; `occurrence` the time due now, should it
 * repeat, for completing it. `ended`, it was due then and is done or given up, or that time of it done.
 * Not `mine` in a shared folder, someone else's (docs/design/sharing.md); not `editable` there, only to view. */
data class Entry(
    val id: String,
    val title: String,
    val folder: String,
    val due: Due,
    val later: Boolean,
    val ready: Boolean,
    val occurrence: Occurrence?,
    val ended: Boolean = false,
    val mine: Boolean = true,
    val editable: Boolean = true,
) {
    /** Whether both are the time due now of a task, the same one. */
    fun same(other: Entry) = !later && !other.later && id == other.id && occurrence == other.occurrence
}

/** What is due on `date`; on none, what is overdue. */
data class Day(val date: LocalDate?, val entries: List<Entry>)

/** What the agenda widget shows: the days with something due, the first tasks of them and how many
 * `more` there are; or that the app is signed out. With the `look` the user chose. As of `now`, to
 * the minute, which the days and what is late go by: a part of it, so that the widget is drawn again
 * as the time alone moves on. */
data class Agendas(val signedIn: Boolean, val days: List<Day>, val more: Int, val look: Look, val palettes: Palettes, val countdown: Boolean, val now: LocalDateTime, val speaking: Context, val title: String? = null)

/** What the “一周” widget shows: its seven `days`, what is due on each of them, open and due before
 * today for the days before it, and what is overdue; the tasks being ticked off; what is written with
 * the days; as `Agendas`, its `title` too. Also what the “时间轴” and “月历” widgets show, the month
 * also what was due each day and has `ended`. */
data class Week(
    val signedIn: Boolean,
    val days: List<LocalDate>,
    val due: Map<LocalDate, List<Entry>>,
    val ended: Map<LocalDate, List<Entry>>,
    val overdue: List<Entry>,
    val ticked: List<Entry>,
    val labels: Map<LocalDate, DayLabel>,
    /** The day the calendars' weeks start on, as the app's settings have it. */
    val weekStart: DayOfWeek,
    val look: Look,
    val palettes: Palettes,
    val countdown: Boolean,
    val now: LocalDateTime,
    val speaking: Context,
    val title: String?,
)

/** How many days `day` is into its week, weeks starting on `start`. */
fun intoWeek(day: LocalDate, start: DayOfWeek) = Math.floorMod(day.dayOfWeek.value - start.value, 7).toLong()

/** What a calendar writes with a day (docs/design/repeat.md#节日和放假), as the app works it out: its festival or
 * solar term, a `note`, or else its lunar day; and whether it is a day off, `off`, or a made-up working
 * day, `work`, unless the app's settings leave those out. */
data class DayLabel(val text: String, val note: Boolean, val holiday: String?)

/** The agenda widgets' data, the `agenda` tool's with `done` for the days the “月历” widget may show
 * (`span`), kept in each widget's own preferences (`Widget.of`): written by the app, or fetched from the
 * server, as the “接下来” widgets' lists are (`Widget`). */
object Agenda {
    /** What is written with each day, the same for all the widgets (`label`). */
    private fun prefs(context: Context) = context.getSharedPreferences("agenda", Context.MODE_PRIVATE)

    /** How many days from today the agenda widget lists. */
    const val DAYS = 7

    /** The first day the data has, and how many: from the first of last month's six weeks to the last of
     * the month after next's, which the “月历” widget turns through (docs/android/widgets.md#月历), its
     * weeks from `start`. The app's data has as many (`apps/web/src/mobile.ts`). */
    fun span(today: LocalDate, start: DayOfWeek): Pair<LocalDate, Int> {
        val month = today.withDayOfMonth(1)
        val grid = { first: LocalDate -> first.minusDays(intoWeek(first, start)) }
        val from = grid(month.minusMonths(1))
        val last = grid(month.plusMonths(2)).plusDays(41)
        return from to ChronoUnit.DAYS.between(from, last).toInt() + 1
    }

    /** The most tasks it lists, the rest only counted: see `Widget`'s. */
    const val MOST = 30

    /** The data, as of the change `SEQ`, as `Widget` keeps its lists. */
    private const val DATA = "agenda"
    private const val SEQ = "seq"

    /** Until when what is drawn holds: the next deadline, which turns a time red, midnight, when the
     * days move on, or the next hour, which the time grid shows (`until`). */
    private const val UNTIL = "until"

    private const val EMPTY = """{"overdue":[],"days":[]}"""

    /** What is written with each day, as the app hands it over (`label`): kept apart from the data, which
     * the server's replaces, and on signing out. */
    private const val LABELS = "labels"

    /** The widgets of its data on the home screen, “日程”, “一周”, “时间轴” and “月历”. */
    fun ids(context: Context) =
        listOf(AgendaWidgetReceiver::class.java, WeekWidgetReceiver::class.java, TimelineWidgetReceiver::class.java, MonthWidgetReceiver::class.java).flatMap { Widget.ids(context, it) }

    fun placed(context: Context) = ids(context).isNotEmpty()

    /** Runs `change` on each widget's preferences in turn, and draws them again when it says so of any,
     * or when what one draws no longer holds: not on each list the app hands over as it starts, as Glance
     * draws on the main thread and would hold back the app's first frame. */
    private suspend fun update(context: Context, change: (SharedPreferences) -> Boolean) {
        val draw = Widget.writing.withLock {
            val now = LocalDateTime.now()
            val placed = ids(context).map { Widget.of(context, it) }
            val draws = placed.map { prefs ->
                val holds = prefs.getString(UNTIL, null)?.let(LocalDateTime::parse)?.isAfter(now) == true
                (change(prefs) || !holds).also { if (it) prefs.edit().putString(UNTIL, until(context, prefs, now).toString()).apply() }
            }
            redrawAt(context, placed.minOfOrNull { LocalDateTime.parse(it.getString(UNTIL, null)) } ?: now)
            draws.any { it }
        }
        if (draw) {
            AgendaWidget().updateAll(context)
            WeekWidget().updateAll(context)
            TimelineWidget().updateAll(context)
            MonthWidget().updateAll(context)
        }
    }

    /** Draws the widgets again at `at`, when what they show of the time comes to be otherwise, offline
     * too, which the refreshes are not; not waking the phone for it, none seeing them meanwhile. */
    private fun redrawAt(context: Context, at: LocalDateTime) {
        val alarms = context.getSystemService(AlarmManager::class.java)
        val alarm = PendingIntent.getBroadcast(
            context,
            0,
            Intent(context, AgendaWidgetReceiver::class.java).setAction(AgendaWidgetReceiver.REDRAW),
            PendingIntent.FLAG_IMMUTABLE,
        )
        if (!placed(context)) {
            alarms.cancel(alarm)
            return
        }
        // As deadlines are told by the clock here.
        val millis = Widget.firstReads(at)
        when {
            Reminders.exact(context) -> alarms.setExact(AlarmManager.RTC, millis, alarm)
            else -> alarms.setWindow(AlarmManager.RTC, millis, WINDOW_MS, alarm)
        }
    }

    /** How late the alarm may come without the permission for exact ones: the least the system allows. */
    private const val WINDOW_MS = 10 * 60_000L

    /** Draws the widgets again, `anyway` or should what they show of the time no longer hold. */
    suspend fun redraw(context: Context, anyway: Boolean = false) = update(context) { anyway }

    /** A widget of its data put on the home screen, or the last of a kind taken off, which may change
     * until when what is drawn holds: drawn again at once, offline too, and the alarm set for what is
     * drawn then; or it goes. */
    fun placedChanged(context: Context) {
        ids(context).forEach { Widget.of(context, it).edit().remove(UNTIL).apply() }
        redrawAt(context, LocalDateTime.now())
    }

    /** The next deadline, midnight, or with a “时间轴” widget, which shows the hour now, the next hour. */
    private fun until(context: Context, prefs: SharedPreferences, now: LocalDateTime): LocalDateTime {
        val (overdue, days) = kept(prefs)
        val deadlines = (overdue + days.flatMap { it.second }).map { it.due.deadline }
        val hour = now.truncatedTo(ChronoUnit.HOURS).plusHours(1).takeIf { Widget.placed(context, TimelineWidgetReceiver::class.java) }
        return (deadlines + listOfNotNull(hour) + now.toLocalDate().plusDays(1).atStartOfDay()).filter { it.isAfter(now) }.min()
    }

    /** Keeps `data` as of the change `seq`, unless what is kept is as of a later one; returns whether it
     * was kept, and whether that changed what the widget draws. */
    private fun keep(prefs: SharedPreferences, data: String, seq: Long?): Pair<Boolean, Boolean> {
        if (seq != null && prefs.contains(SEQ) && seq < prefs.getLong(SEQ, 0)) return false to false
        val was = drawn(prefs)
        val edit = prefs.edit().putString(DATA, data)
        if (seq == null) edit.remove(SEQ) else edit.putLong(SEQ, seq)
        Done.keep(prefs, edit, seq)
        edit.apply()
        return true to (drawn(prefs) != was)
    }

    /** What the widgets draw of the preferences, but for what they say of the time, as `Widget`'s. */
    private fun drawn(prefs: SharedPreferences) = Triple(kept(prefs), ended(prefs), prefs.contains(SEQ))

    /** Shows `data`, the app's of what `chosen` lets through, in the shape of the `agenda` tool's, as of
     * the change `seq` its copy has, in each widget listing that, as `Widget.show` does its list. Whether
     * any took it. */
    suspend fun show(context: Context, chosen: String?, filter: Filter, data: String, seq: Long?): Boolean {
        var taken = false
        update(context) { prefs ->
            if (Widget.chosen(prefs) != chosen) return@update false
            // The folder, a title, renamed.
            val retitled = Filter.read(prefs).folder != filter.folder
            filter.write(prefs.edit()).apply()
            val (kept, changed) = keep(prefs, data, seq)
            taken = taken || kept
            changed || retitled
        }
        return taken
    }

    /** Hides a task done in session `token` from what is due now, its later times staying, as
     * `Widget.hide` does from its list. */
    suspend fun hide(context: Context, task: String, occurrence: Occurrence?, token: String, seq: Long?) = update(context) { prefs ->
        val mine = Server.token(context) == token
        if (mine) Done.hide(prefs, task, occurrence, seq, prefs.getLong(SEQ, 0).takeIf { prefs.contains(SEQ) })
        mine
    }

    /** Shows a task again whose completion, of its time `occurrence`, the server turned down. */
    suspend fun unhide(context: Context, task: String, occurrence: Occurrence?) = update(context) { Done.unhide(it, task, occurrence) }

    /** Keeps what is written with each day, the app's `labels`: `{from, days: [{text, note?, holiday?}]}`,
     * a day each from `from` on. */
    suspend fun label(context: Context, labels: String) {
        val prefs = prefs(context)
        val changed = Widget.writing.withLock { (prefs.getString(LABELS, null) != labels).also { if (it) prefs.edit().putString(LABELS, labels).apply() } }
        if (changed) redraw(context, anyway = true)
    }

    /** The day weeks start on, given with what is written with each day: Monday until the app gives it. */
    private fun weekStart(prefs: SharedPreferences): DayOfWeek {
        val kept = prefs.getString(LABELS, null)?.let(::JSONObject)
        return if (kept?.optString("week_start") == "sunday") DayOfWeek.SUNDAY else DayOfWeek.MONDAY
    }

    /** What is kept of what is written with each day. */
    private fun labels(prefs: SharedPreferences): Map<LocalDate, DayLabel> {
        val kept = JSONObject(prefs.getString(LABELS, null) ?: return emptyMap())
        val from = LocalDate.parse(kept.getString("from"))
        val days = kept.getJSONArray("days")
        return (0 until days.length()).associate { i ->
            val d = days.getJSONObject(i)
            from.plusDays(i.toLong()) to DayLabel(d.getString("text"), d.optBoolean("note"), d.optString("holiday").ifEmpty { null })
        }
    }

    /** Empties it: signed out, or its data is there no more. Drawn again, empty as it may have been, to
     * say so. */
    suspend fun forget(context: Context) = update(context) { keep(it, EMPTY, null).first }

    /** Fetches the widgets' data from the server when signed in, as `Widget.refresh` does their lists. */
    suspend fun refresh(context: Context) {
        // What is drawn may no longer hold, whether or not the server answers.
        redraw(context)
        val token = Server.token(context) ?: return
        val (from, days) = span(LocalDate.now(), weekStart(prefs(context)))
        for (picked in ids(context).map { Filter.read(Widget.of(context, it)) }.distinct()) {
            val (data, seq) = try {
                Server.agenda(context, token, from, days, picked)
            } catch (e: HttpError) {
                if (e.status == 401) return Widget.ended(context, token)
                if (e.status == 404 && picked.folders != null) continue
                throw e
            }
            update(context) { Server.token(context) == token && Filter.read(it) == picked && keep(it, data.toString(), seq).second }
        }
    }

    /** From the version with one agenda for all the widgets: see `Widget.split`. */
    fun split(context: Context) = Widget.move(context, prefs(context), ids(context), listOf(DATA, SEQ, UNTIL, Done.KEY, Filter.FOLDERS, Filter.TAGS))

    /** What the widget `id` shows now. */
    fun shown(context: Context, id: Int): Agendas {
        val now = LocalDateTime.now().truncatedTo(ChronoUnit.MINUTES)
        val today = now.toLocalDate()
        val prefs = Widget.of(context, id)
        val (overdue, coming) = dated(kept(prefs), today)
        // The clock turned back, what is kept may go on past the days from today.
        val days = coming.filter { (date, _) -> date.isBefore(today.plusDays(DAYS.toLong())) }
        val all = listOf(Day(null, overdue)) + days.map { (date, entries) -> Day(date, entries) }
        // The first `MOST` tasks, and the days they are on.
        var left = MOST
        val listed = all.mapNotNull { day -> Day(day.date, day.entries.take(left)).also { left -= it.entries.size }.takeIf { it.entries.isNotEmpty() } }
        return Agendas(Server.token(context) != null, listed, all.sumOf { it.entries.size } - MOST + left, Widget.look(context), Widget.palettes(context), Widget.countdown(context), now, Language.speaking(context), Filter.read(prefs).folder)
    }

    /** What the “一周” widget `id` shows now. */
    fun week(context: Context, id: Int): Week {
        val prefs = Widget.of(context, id)
        val ticked = Widget.ticked(context, id)
        return week(context, kept(prefs, ticked.map { it.value }), ended(prefs), ticked, Filter.read(prefs).folder)
    }

    /** What a “一周” widget shows now of what is `stored` and has `ended`, with the tasks `ticked` off and
     * its `title`: from today, or from the start of this week as its look says; the days before today have
     * what was due then and is open still, which the overdue has. */
    fun week(context: Context, stored: Kept, ended: Map<LocalDate, List<Entry>>, ticked: List<IndexedValue<Entry>>, title: String?): Week {
        val now = LocalDateTime.now().truncatedTo(ChronoUnit.MINUTES)
        val today = now.toLocalDate()
        val look = Widget.look(context)
        val start = weekStart(prefs(context))
        val first = if (look.week == "week") today.minusDays(intoWeek(today, start)) else today
        val (before, coming) = dated(stored, today)
        // One being completed stays where it was, whatever lists come meanwhile, as in the “接下来” widget.
        val listed = stored.first + stored.second.flatMap { it.second }
        val (late, soon) = ticked.filter { (_, t) -> listed.none(t::same) }.sortedBy { it.index }.partition { it.value.due.date.isBefore(today) }
        val overdue = before.toMutableList()
        for ((i, t) in late) overdue.add(minOf(i, overdue.size), t)
        val due = coming.associate { (date, entries) -> date to entries.toMutableList() }.toMutableMap()
        for ((i, t) in soon) due.getOrPut(t.due.date) { mutableListOf() }.let { it.add(minOf(i, it.size), t) }
        return Week(Server.token(context) != null, (0L..6L).map(first::plusDays), due + overdue.groupBy { it.due.date }, ended, overdue, ticked.map { it.value }, labels(prefs(context)), start, look, Widget.palettes(context), Widget.countdown(context), now, Language.speaking(context), title)
    }

    /** Where `task`'s time `occurrence`, the one due now, is in the “一周” widget `id`'s lists: with what is
     * overdue, or due on its day. */
    fun place(context: Context, id: Int, task: String, occurrence: Occurrence?): IndexedValue<Entry>? {
        val week = week(context, id)
        return (listOf(week.overdue) + week.due.values).firstNotNullOfOrNull { list ->
            list.withIndex().find { it.value.id == task && !it.value.later && it.value.occurrence == occurrence }
        }
    }

    /** What is `kept`, as of `today`: what is overdue, with what was due on the days before and is open
     * still, but for the later times of repeating ones; and what is due each day from today. What the
     * list has as overdue but is not, the clock having been turned back, goes first on its day. */
    private fun dated(kept: Kept, today: LocalDate): Kept {
        val (overdue, ahead) = kept.first.partition { it.due.date.isBefore(today) }
        val (past, coming) = kept.second.partition { (date, _) -> date.isBefore(today) }
        val days = (ahead.groupBy { it.due.date }.toList() + coming).groupBy({ it.first }, { it.second }).mapValues { it.value.flatten() }.toSortedMap()
        return overdue + past.flatMap { (_, entries) -> entries.filter { !it.later } } to days.toList()
    }

    /** What is kept: the tasks overdue, and those due each day; but for those done here, unless
     * `ticked` off and being completed, which stay where they are meanwhile. */
    private fun kept(prefs: SharedPreferences, ticked: List<Entry> = emptyList()): Kept {
        val data = JSONObject(prefs.getString(DATA, EMPTY)!!)
        val done = Done.of(prefs)
        val entries = { list: JSONArray -> entries(objects(list)).filter { it.later || !Done.hides(done, it.id, it.occurrence) || ticked.any(it::same) } }
        return entries(data.getJSONArray("overdue")) to objects(data.getJSONArray("days")).map { LocalDate.parse(it.getString("date")) to entries(it.getJSONArray("tasks")) }
    }

    /** What was due each day and has ended, as kept. */
    private fun ended(prefs: SharedPreferences): Map<LocalDate, List<Entry>> {
        val days = objects(JSONObject(prefs.getString(DATA, EMPTY)!!).getJSONArray("days"))
        return days.mapNotNull { d -> d.optJSONArray("done")?.let { LocalDate.parse(d.getString("date")).let { date -> date to entries(objects(it), endedOn = date) } } }.toMap()
    }

    private fun objects(list: JSONArray) = (0 until list.length()).map(list::getJSONObject)

    /** Those `endedOn` a day are due on it, at their time due now: a repeating one's time done there
     * is listed as the task is now, which may have no time due any more. */
    private fun entries(list: List<JSONObject>, endedOn: LocalDate? = null) = list.map { t ->
        // Kept before there was a status, one is not to be ticked off until the app or the server writes the data again: it may
        // be waiting, and its time due now is not known.
        val ready = endedOn == null && t.optString("status") == "ready"
        val due = endedOn?.let { Due(it, t.optJSONObject("due")?.let(Due::from)?.time) } ?: Due.from(t.getJSONObject("due"))
        Entry(t.getString("id"), t.getString("title"), t.getString("folder"), due, t.optBoolean("later"), ready, Occurrence.of(t), endedOn != null, t.optBoolean("mine", true), t.optBoolean("editable", true))
    }

    /** What the widget `id` shows, each time its data, what is written with the days, the sign-in, the
     * look or the language changes. */
    fun changes(context: Context, id: Int): Flow<Agendas> = callbackFlow {
        val watched = listOf(Widget.of(context, id), prefs(context), Server.prefs(context), Widget.prefs(context), Language.prefs(context))
        val listener = SharedPreferences.OnSharedPreferenceChangeListener { _, _ -> trySend(shown(context, id)) }
        watched.forEach { it.registerOnSharedPreferenceChangeListener(listener) }
        // What to show at once too: it may have changed since read for the first composition.
        trySend(shown(context, id))
        awaitClose { watched.forEach { it.unregisterOnSharedPreferenceChangeListener(listener) } }
    }

    /** What the “一周” widget `id` shows, each time its data, what is written with the days, the sign-in,
     * the look or the language changes, or a task is ticked off. */
    fun weekChanges(context: Context, id: Int): Flow<Week> = callbackFlow {
        val watched = listOf(Widget.of(context, id), prefs(context), Server.prefs(context), Widget.prefs(context), Language.prefs(context))
        val listener = SharedPreferences.OnSharedPreferenceChangeListener { _, _ -> trySend(week(context, id)) }
        watched.forEach { it.registerOnSharedPreferenceChangeListener(listener) }
        // Also sends what to show at once, as `changes` does.
        launch { Widget.ticking.collect { trySend(week(context, id)) } }
        awaitClose { watched.forEach { it.unregisterOnSharedPreferenceChangeListener(listener) } }
    }
}

/** What is overdue, and what is due each day. */
typealias Kept = Pair<List<Entry>, List<Pair<LocalDate, List<Entry>>>>

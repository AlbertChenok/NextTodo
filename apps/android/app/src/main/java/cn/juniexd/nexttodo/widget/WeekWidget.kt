package cn.juniexd.nexttodo.widget

import android.content.Context
import android.content.Intent
import android.util.TypedValue
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.glance.ColorFilter
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.LocalContext
import androidx.glance.LocalSize
import androidx.glance.action.Action
import androidx.glance.action.ActionParameters
import androidx.glance.action.actionParametersOf
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.ActionCallback
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.lazy.LazyColumn
import androidx.glance.appwidget.lazy.itemsIndexed
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.state.updateAppWidgetState
import androidx.glance.background
import androidx.glance.currentState
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextDecoration
import androidx.glance.text.TextStyle
import cn.juniexd.nexttodo.QuickAddActivity
import cn.juniexd.nexttodo.R
import cn.juniexd.nexttodo.hhmm
import cn.juniexd.nexttodo.upperFirst
import cn.juniexd.nexttodo.weekdays
import java.time.LocalDate
import java.time.LocalDateTime

/** The home-screen week: seven days to pick one of, and what is due on it, to tick off. See
 * docs/android/widgets.md#一周. */
class WeekWidget : GlanceAppWidget() {
    override val sizeMode = SizeMode.Exact

    override val previewSizeMode = previewAt(300.dp, 250.dp)

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val widget = GlanceAppWidgetManager(context).getAppWidgetId(id)
        val changes = Agenda.weekChanges(context, widget)
        provideContent {
            val week by changes.collectAsState(Agenda.week(context, widget))
            val picked = currentState(PICKED)?.let(LocalDate::parse)
            CompositionLocalProvider(LocalColors provides Colors(week.look, week.palettes)) { WeekContent(week.speaking, week, picked) }
        }
    }

    override suspend fun providePreview(context: Context, widgetCategory: Int) = provideContent {
        val week = Sample.week(context)
        CompositionLocalProvider(LocalColors provides Colors(week.look, week.palettes)) { WeekContent(week.speaking, week, null) }
    }
}

/** The day picked, in the widget's own state. */
internal val PICKED = stringPreferencesKey("picked")

internal val DayKey = ActionParameters.Key<String>("day")

@Composable
private fun WeekContent(context: Context, week: Week, picked: LocalDate?) {
    val now = week.now
    val today = now.toLocalDate()
    // Past midnight, the day picked may be one of the seven no more.
    val day = picked?.takeIf { it in week.days } ?: today
    val look = week.look
    val calendar = open(context, "nexttodo://calendar")
    val add = actionStartActivity(Intent(context, QuickAddActivity::class.java).putExtra(QuickAddActivity.ON, day.toString()))
    Card {
        Header(context, look, week.title ?: context.getString(R.string.week_widget_name), calendar, actionRunCallback<AgendaRefreshAction>(), add)
        if (!week.signedIn) {
            Note(context.getString(R.string.open_to_sign_in), open(context, "nexttodo://home"))
            return@Card
        }
        Days(week, day, today, look.scale, { actionRunCallback<PickDayAction>(actionParametersOf(DayKey to it.toString())) })
        // Today's list starts with what is overdue, in a group of its own, as the agenda's does.
        val overdue = if (day == today) week.overdue else emptyList()
        val entries = overdue + week.due[day].orEmpty()
        if (entries.isEmpty()) {
            DayTitle(context, day, today, look.scale)
            Note(context.getString(if (day.isBefore(today)) R.string.nothing_open_on_day else R.string.nothing_due_on_day), calendar)
            return@Card
        }
        val shown = entries.take(Agenda.MOST)
        // The grey circle of what waits, or of a later time, tells no folder.
        val told = shown.all { it.folder == "/" || it.ready && !it.later } && LocalColors.current.byFolder(shown.map { it.folder })
        val compact = look.oneLine(LocalSize.current.height < COMPACT_BELOW || told)
        val late = shown.take(overdue.size)
        val due = shown.drop(overdue.size)
        // Under the list, all the rest of the widget, as in the “接下来” widget.
        Box(GlanceModifier.defaultWeight().fillMaxWidth()) {
            Box(GlanceModifier.fillMaxSize().clickable(calendar)) {}
            LazyColumn(GlanceModifier.fillMaxWidth()) {
                if (late.isNotEmpty()) item { DayTitle(context, null, today, look.scale) }
                itemsIndexed(late) { i, entry -> WeekEntry(context, entry, i == 0, week.ticked.any(entry::same), day, now, week.countdown, compact, look.scale) }
                if (due.isNotEmpty()) item { DayTitle(context, day, today, look.scale) }
                itemsIndexed(due) { i, entry -> WeekEntry(context, entry, i == 0, week.ticked.any(entry::same), day, now, week.countdown, compact, look.scale) }
                if (entries.size > Agenda.MOST) item { AgendaMore(context, entries.size - Agenda.MOST, look.scale) }
            }
        }
    }
}

/** The seven days, side by side, each doing what `pick` gives for it: what day of the week, `五`, `Fri`, or
 * `今`, `Today`; its number, filled in the day `picked`, should there be one; and, with `dots`, a dot for each of up to three tasks due
 * on it, red for one overdue. After a `gutter` as wide as the time grid's hours, should there be one,
 * which opens what its action does. */
@Composable
internal fun Days(week: Week, picked: LocalDate?, today: LocalDate, scale: Float, pick: (LocalDate) -> Action, dots: Boolean = true, gutter: Pair<Dp, Action>? = null) {
    val colors = LocalColors.current
    // Each day from edge to edge of its share of the width, the first and last to the widget's: no gap
    // (see `EDGE`).
    val box = (if (dots) 40.dp else 32.dp) * scale
    val weekdays = week.speaking.weekdays()
    Row(GlanceModifier.fillMaxWidth()) {
        gutter?.let { (width, action) ->
            // Laid out as a day with nothing in it, as tall: what fills the row's height takes all there is.
            Column(GlanceModifier.width(width).padding(vertical = 2.dp).clickable(action)) {
                Text("", style = TextStyle(fontSize = 12.sp * scale))
                Spacer(GlanceModifier.height(box))
            }
        }
        for (d in week.days) {
            val chosen = d == picked
            Column(
                GlanceModifier.defaultWeight().padding(horizontal = 2.dp, vertical = 2.dp).clickable(pick(d)),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text(
                    if (d == today) week.speaking.getString(R.string.today_in_week) else weekdays[d.dayOfWeek.value - 1],
                    style = TextStyle(color = colors.secondary, fontSize = 12.sp * scale),
                )
                Box(GlanceModifier.fillMaxWidth().height(box).padding(top = 2.dp), contentAlignment = Alignment.Center) {
                    if (chosen) Image(ImageProvider(R.drawable.widget_day), null, GlanceModifier.fillMaxSize(), colorFilter = ColorFilter.tint(colors.primary))
                    week.labels[d]?.holiday?.let { Box(GlanceModifier.fillMaxSize().padding(top = 2.dp, end = 2.dp), contentAlignment = Alignment.TopEnd) { HolidayMark(week.speaking, it, chosen, false, scale) } }
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Text(
                            "${d.dayOfMonth}",
                            style = TextStyle(
                                color = if (chosen) colors.onPrimary else if (d == today) colors.primary else colors.text,
                                fontSize = 15.sp * scale,
                                fontWeight = if (d == today) FontWeight.Bold else FontWeight.Normal,
                            ),
                        )
                        if (dots) Row(GlanceModifier.height(7.dp).padding(top = 3.dp)) {
                            week.due[d].orEmpty().take(3).forEachIndexed { i, entry ->
                                if (i > 0) Spacer(GlanceModifier.width(3.dp))
                                val ink = if (entry.mine) colors else colors.theirs
                                val dot = when {
                                    chosen -> colors.onPrimary
                                    !entry.later && entry.due.overdue(week.now) -> ink.overdue
                                    else -> ink.mark(entry.folder).first
                                }
                                Image(ImageProvider(R.drawable.ic_widget_dot), null, GlanceModifier.size(4.dp), colorFilter = ColorFilter.tint(dot))
                            }
                        }
                    }
                }
            }
        }
    }
}

/** 休 or 班, as `holiday` has it, in a circle as the app's (docs/ui/calendar.md#日历); `picked` and `faint`
 * as `Colors.holiday` has them. One view, as the letter alone was, its padding making it round: the month
 * has few to spare, and a fixed size or an image would take more. Square before Android 12, where
 * `cornerRadius` does nothing. */
@Composable
internal fun HolidayMark(context: Context, holiday: String, picked: Boolean, faint: Boolean, scale: Float) {
    val off = holiday == "off"
    val (ground, letter) = LocalColors.current.holiday(off, picked, faint)
    // The letter's size in dp, as the system's font size has it: the padding grows with it, and the
    // circle stays round.
    val metrics = LocalContext.current.resources.displayMetrics
    val em = (TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 8f * scale, metrics) / metrics.density).dp
    Text(
        context.getString(if (off) R.string.day_off_mark else R.string.workday_mark),
        GlanceModifier.background(ground).cornerRadius(em).padding(horizontal = em * 5 / 16, vertical = em / 16),
        style = TextStyle(color = letter, fontSize = 8.sp * scale, fontWeight = FontWeight.Bold),
    )
}

/** A task on the day picked, as the agenda's, with a circle: one to do ticks it off, as in the “接下来”
 * widget, `ticked` showing it done meanwhile, unless only to view; one waiting, or a later time, can't be,
 * and is open to see why, as the app's are. The rest of it, the line above it too, opens the task. */
@Composable
private fun WeekEntry(context: Context, entry: Entry, first: Boolean, ticked: Boolean, day: LocalDate, now: LocalDateTime, countdown: Boolean, compact: Boolean, scale: Float) {
    val colors = LocalColors.current.let { if (entry.mine) it else it.theirs }
    Box(GlanceModifier.fillMaxWidth(), contentAlignment = Alignment.CenterStart) {
        Column(GlanceModifier.fillMaxWidth().padding(horizontal = EDGE).clickable(open(context, "nexttodo://task/${entry.id}"))) {
            if (!first) Divider()
            val title = TextStyle(
                color = if (ticked) colors.done else colors.text,
                fontSize = 15.sp * scale,
                textDecoration = if (ticked) TextDecoration.LineThrough else null,
            )
            val faint = TextStyle(color = colors.secondary, fontSize = 12.sp * scale)
            // Overdue from a day before the one it is listed on, it says which; a later time is on its day.
            val time = if (!entry.later && entry.due.date.isBefore(day)) entry.due.label(context, now, countdown).upperFirst() else entry.due.time?.hhmm()
            // A later time is due when the one now is done: it is late only by that one, which is not its own.
            val timeStyle = TextStyle(color = if (!entry.later && entry.due.overdue(now)) colors.overdue else colors.secondary, fontSize = 12.sp * scale)
            val space = (if (compact) 6.dp else 8.dp) * scale
            Column(GlanceModifier.fillMaxWidth().padding(start = CIRCLE, top = space, bottom = space)) {
                Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text(entry.title, GlanceModifier.defaultWeight(), style = title, maxLines = 1)
                    if (entry.later) Text(context.getString(R.string.a_later_time), GlanceModifier.padding(start = 6.dp), style = faint, maxLines = 1)
                    if (time != null) Text(time, GlanceModifier.padding(start = 8.dp), style = timeStyle, maxLines = 1)
                }
                if (!compact && entry.folder != "/") Text(folderName(entry.folder), style = faint, maxLines = 1)
            }
        }
        val todo = entry.ready && !entry.later
        if (todo && entry.editable) {
            CompositionLocalProvider(LocalColors provides colors) { Tick(context, entry.id, entry.title, entry.folder, entry.occurrence, ticked) }
        } else {
            // Not to be tapped: a tap here opens the task, as on the rest of the line.
            val (circle, tint) = if (todo) R.drawable.ic_widget_check to colors.mark(entry.folder).first else R.drawable.ic_widget_dashed to colors.rail
            Box(GlanceModifier.width(EDGE + CIRCLE).height(CIRCLE).padding(start = EDGE), contentAlignment = Alignment.CenterStart) {
                Image(ImageProvider(circle), null, GlanceModifier.size(26.dp).padding(2.dp), colorFilter = ColorFilter.tint(tint))
            }
        }
    }
}

class PickDayAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        updateAppWidgetState(context, glanceId) { it[PICKED] = parameters[DayKey]!! }
        WeekWidget().update(context, glanceId)
    }
}

class WeekWidgetReceiver : WidgetReceiver() {
    override val glanceAppWidget = WeekWidget()

    override fun onEnabled(context: Context) {
        super.onEnabled(context)
        Widget.schedule(context)
        Agenda.placedChanged(context)
        // The list now, which has when the next task starts, for the alarm: there may have been none.
        Widget.started(context)
    }

    override fun onDisabled(context: Context) {
        super.onDisabled(context)
        Widget.unschedule(context)
        Agenda.placedChanged(context)
    }
}

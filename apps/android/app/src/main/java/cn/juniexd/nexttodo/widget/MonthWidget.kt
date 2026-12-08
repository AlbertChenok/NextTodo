package cn.juniexd.nexttodo.widget

import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.text.LineBreaker
import android.os.Build
import android.text.StaticLayout
import android.text.TextPaint
import android.util.TypedValue
import androidx.annotation.RequiresApi
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.glance.ColorFilter
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.ImageProvider
import androidx.glance.LocalContext
import androidx.glance.LocalSize
import androidx.glance.action.Action
import androidx.glance.action.ActionParameters
import androidx.glance.action.actionParametersOf
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.LocalAppWidgetOptions
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.action.ActionCallback
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.state.updateAppWidgetState
import androidx.glance.background
import androidx.glance.currentState
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.fillMaxHeight
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.width
import androidx.glance.text.FontWeight
import androidx.glance.text.TextDecoration
import androidx.glance.text.Text
import androidx.glance.text.TextAlign
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import cn.juniexd.nexttodo.QuickAddActivity
import cn.juniexd.nexttodo.R
import cn.juniexd.nexttodo.formatDate
import cn.juniexd.nexttodo.weekdays
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/** The home-screen month: the weeks of its days and the titles of what is due on them, done ones struck
 * through, from last month's to the month after next's. See docs/android/widgets.md#月历. */
class MonthWidget : GlanceAppWidget() {
    // One copy, as the time grid's: the launcher takes the whole widget at once, and this one has much in
    // it. Laid out by the height the options give (`height`).
    override val sizeMode = SizeMode.Single

    override val previewSizeMode = previewAt(300.dp, 330.dp)

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val widget = GlanceAppWidgetManager(context).getAppWidgetId(id)
        val changes = Agenda.weekChanges(context, widget)
        provideContent {
            val week by changes.collectAsState(Agenda.week(context, widget))
            // Turned to another month today, by the arrows in the title: past midnight, or with the title
            // turned off, it is this month again.
            val turned = currentState(TURNED_ON) == week.now.toLocalDate().toString()
            val by = if (week.look.title && turned) currentState(TURNED_BY) ?: 0 else 0
            val options = size()
            val size = DpSize(currentState(WIDTH)?.dp ?: options.width, currentState(HEIGHT)?.dp ?: options.height)
            CompositionLocalProvider(LocalColors provides Colors(week.look, week.palettes)) { MonthContent(week.speaking, week, by, size) }
        }
    }

    override suspend fun providePreview(context: Context, widgetCategory: Int) = provideContent {
        val week = Sample.week(context)
        CompositionLocalProvider(LocalColors provides Colors(week.look, week.palettes)) { MonthContent(week.speaking, week, 0, size()) }
    }
}

/** The day the month was turned on, in the widget's own state, and how many months from this one to. */
private val TURNED_ON = stringPreferencesKey("turned_on")
private val TURNED_BY = intPreferencesKey("turned_by")

/** The months the arrows turn through, from this one: last month to the month after next, all of which
 * the data has (`Agenda.span`). */
private val MONTHS = -1..2

private val ByKey = ActionParameters.Key<Int>("by")

/** Its size as `size` has it, in dp, as the launcher gave it on resizing it since: Glance keeps the options
 * it started drawing with, and draws one of one size (`SizeMode.Single`) again only as its state or what it
 * shows changes. */
private val WIDTH = intPreferencesKey("width")
private val HEIGHT = intPreferencesKey("height")

/** Below the weeks. */
private val BOTTOM = 4.dp

/** The header, lower than the other widgets' to leave the weeks the height: above and below its text, and all
 * of it (docs/android/widgets.md#月历). */
private val HEAD_TOP = 6.dp
private val HEAD_UNDER = 2.dp
private val HEAD = HEAD_TOP + 30.dp + HEAD_UNDER

@Composable
private fun MonthContent(context: Context, week: Week, by: Int, size: DpSize) {
    val now = week.now
    val today = now.toLocalDate()
    val look = week.look
    val scale = look.scale
    val first = today.withDayOfMonth(1).plusMonths(by.toLong())
    // The calendar on its day: today in this month, else the first.
    val calendar = open(context, "nexttodo://calendar/month/${if (by == 0) today else first}")
    val add = actionStartActivity(Intent(context, QuickAddActivity::class.java).putExtra(QuickAddActivity.ON, today.toString()))
    val refresh = actionRunCallback<AgendaRefreshAction>()
    Card {
        // Signing out, the list is emptied after the token is gone.
        val overdue = if (week.signedIn) week.overdue.size else 0
        if (look.title) MonthHeader(context, look, first, by, overdue, today, calendar, refresh, add) else Header(context, look, "", calendar, refresh, add)
        if (!week.signedIn) {
            Note(context.getString(R.string.open_to_sign_in), open(context, "nexttodo://home"))
            return@Card
        }
        // Heights in dp as the text in them grows, with the system's font size too.
        val grow = scale * LocalContext.current.resources.configuration.fontScale
        Row(GlanceModifier.fillMaxWidth().height(WEEKDAYS * grow).clickable(calendar), verticalAlignment = Alignment.CenterVertically) {
            val weekdays = context.weekdays()
            for (w in if (week.weekStart == DayOfWeek.SUNDAY) listOf(weekdays.last()) + weekdays.dropLast(1) else weekdays) {
                Text(w, GlanceModifier.defaultWeight(), style = TextStyle(color = LocalColors.current.secondary, fontSize = 11.sp * scale, textAlign = TextAlign.Center))
            }
        }
        val start = first.minusDays(intoWeek(first, week.weekStart))
        // Four to six, as the app's month.
        val weeks = (intoWeek(first, week.weekStart).toInt() + first.lengthOfMonth() + 6) / 7
        // Those due and those ended together, by the time they are due, those with one first.
        val listed = List(weeks * 7) { i ->
            val day = start.plusDays(i.toLong())
            (week.due[day].orEmpty() + week.ended[day].orEmpty()).sortedBy { it.due.time ?: LocalTime.MAX }
        }
        val row = (size.height - (if (look.title) HEAD else headerHeight(look, look.add)) - WEEKDAYS * grow - BOTTOM) / weeks
        // The paddings stay as they are as the text grows; the day's number does not.
        val room = row - textLine(context, 12f * scale, MEDIUM) - CELL_TOP - 1.dp
        // What a title has of a day's width, in pixels as Glance has them: the least of the seven, and each
        // side's margin and padding off it apart.
        val px = { dp: Dp -> (dp.value * context.resources.displayMetrics.density).toInt() }
        val titles = px(size.width) / 7 - 2 * px(DAY_MARGIN) - 2 * px(LABEL_PADDING)
        // A line as high as the fonts here make one, where labels are cut to it.
        val label = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) lineHeight(context, "国", titles, scale) else LINE * grow
        // As many lines as there is room for under a day's number, a view each, all the days' together in what the
        // weeks leave of `WEEK_VIEWS`; none, a dot each, as the app's month, should there be room for them.
        val spare = WEEK_VIEWS - weeks * (ROW_VIEWS + 7 * DAY_VIEWS)
        val lines = ((room / label).toInt().coerceIn(0, MOST_LINES) downTo 0).first { n -> listed.sumOf { minOf(it.size, n) } <= spare }
        val dots = room >= textLine(context, DOT_SIZE, Typeface.DEFAULT) + DOTS_TOP
        val line = GlanceModifier.background(ImageProvider(R.drawable.widget_hour), colorFilter = ColorFilter.tint(LocalColors.current.divider))
        Column(GlanceModifier.defaultWeight().fillMaxWidth().padding(bottom = BOTTOM)) {
            for (w in 0 until weeks) {
                Row(line.defaultWeight().fillMaxWidth()) {
                    for (d in 0..6) {
                        val day = start.plusDays(7L * w + d)
                        Cell(GlanceModifier.defaultWeight(), context, day, day.month == first.month, day == today, listed[7 * w + d], week.labels[day], lines, dots, titles, now, scale)
                    }
                }
            }
        }
    }
}

/** The weekdays' row. */
private val WEEKDAYS = 14.dp

/** A line under a day's number, a title, before Android 12. */
private val LINE = 16.dp

/** Above a day's number. */
private val CELL_TOP = 2.dp

/** Each side of a day, and of a title in it. */
private val DAY_MARGIN = 1.dp
private val LABEL_PADDING = 3.dp

/** The dots under a day's number, as large whatever the widget's text size, and above them. */
private const val DOT_SIZE = 5f
private val DOTS_TOP = 2.dp

/** The views of the weeks, as many as six of them took with three lines a day, the most the widget's 500 have
 * room for: a week's row, its line an image ground, and a day's besides its lines (see `Cell`). */
private const val ROW_VIEWS = 3
private const val DAY_VIEWS = 7
private const val WEEK_VIEWS = 6 * (ROW_VIEWS + 7 * (DAY_VIEWS + 3))

/** The lines of a day: a Glance column draws ten children at most, its number's row one of them. */
private const val MOST_LINES = 9

/** The widget's size on the home screen as Glance has its options, from when it started drawing it: upright,
 * their least width and largest height; before the launcher has given any, the least it may be. */
@Composable
private fun size(): DpSize {
    val options = LocalAppWidgetOptions.current
    val least = LocalSize.current
    return DpSize(
        options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH).takeIf { it > 0 }?.dp ?: least.width,
        options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT).takeIf { it > 0 }?.dp ?: least.height,
    )
}

/** `‹ 11月 ›`, which turn through the months and open the calendar on it, `今天` back to this month
 * from another, red `逾期 3` when anything is, which opens it on today, and the buttons; as `Header` is,
 * edge to edge. */
@Composable
private fun MonthHeader(context: Context, look: Look, first: LocalDate, by: Int, overdue: Int, today: LocalDate, calendar: Action, refresh: Action, add: Action) {
    val colors = LocalColors.current
    val scale = look.scale
    val text = GlanceModifier.fillMaxHeight().padding(top = HEAD_TOP, bottom = HEAD_UNDER)
    // The arrow that goes nowhere, faint, opens the calendar as the title does: no gap is left.
    val arrow = @Composable { label: String, step: Int, start: Boolean ->
        val turns = by + step in MONTHS
        Box(
            // The month as far from either: each arrow 18 wide beside it, the rest of its room outside.
            text.width(if (start) EDGE + 14.dp else 28.dp).padding(start = if (start) EDGE - 4.dp else 0.dp, end = if (start) 0.dp else 10.dp)
                .clickable(if (turns) actionRunCallback<TurnMonthAction>(actionParametersOf(ByKey to step)) else calendar),
            contentAlignment = Alignment.Center,
        ) {
            Text(label, style = TextStyle(color = if (turns) colors.text else colors.done, fontSize = 20.sp * scale))
        }
    }
    Row(GlanceModifier.fillMaxWidth().height(HEAD), verticalAlignment = Alignment.CenterVertically) {
        arrow("‹", -1, true)
        Box(text.clickable(calendar), contentAlignment = Alignment.CenterStart) {
            // No year, the months a few apart: four cells may be as narrow as 250dp.
            Text(context.formatDate("MMM", first), style = TextStyle(color = colors.text, fontSize = 17.sp * scale, fontWeight = FontWeight.Bold), maxLines = 1)
        }
        arrow("›", 1, false)
        if (by != 0) {
            Box(text.padding(start = 2.dp, end = 4.dp).clickable(actionRunCallback<ThisMonthAction>()), contentAlignment = Alignment.Center) {
                Text(context.getString(R.string.today), style = TextStyle(color = colors.primary, fontSize = 13.sp * scale, fontWeight = FontWeight.Medium), maxLines = 1)
            }
        }
        // The rest of the row, the arrows and the buttons keeping their room: `逾期 3`, `3 overdue`, cut short should
        // there be too little, or nothing, which opens the calendar as the title does.
        val late = overdue > 0
        Box(
            text.defaultWeight().padding(start = 4.dp, end = 4.dp).clickable(if (late) open(context, "nexttodo://calendar/month/$today") else calendar),
            contentAlignment = Alignment.CenterStart,
        ) {
            if (late) Text(context.resources.getQuantityString(R.plurals.overdue_count, overdue, overdue), style = TextStyle(color = colors.overdue, fontSize = 12.sp * scale, fontWeight = FontWeight.Medium), maxLines = 1)
        }
        Buttons(context, look, refresh, add, HEAD_TOP, HEAD_UNDER)
    }
}

/** A day: its number, what is written with it and 休 or 班; what is due on it in `lines` lines, titles
 * and how many more, or with none, `dots`. All of it opens the calendar on that day. Faint in another month; today
 * tinted. In few views: Glance gives the whole widget 500, a day takes up to seven and one a line, and a clickable or an
 * image ground takes two more each, a box around it and its ripple or the image; before Android 12, so
 * does a fixed size. */
@Composable
private fun Cell(modifier: GlanceModifier, context: Context, day: LocalDate, inMonth: Boolean, today: Boolean, entries: List<Entry>, label: DayLabel?, lines: Int, dots: Boolean, titles: Int, now: LocalDateTime, scale: Float) {
    val colors = LocalColors.current
    val cell = modifier.fillMaxHeight().padding(start = DAY_MARGIN, end = DAY_MARGIN, top = CELL_TOP).clickable(open(context, "nexttodo://calendar/month/$day"))
    Column(if (today) cell.background(colors.todayColumn) else cell) {
        Row(GlanceModifier.fillMaxWidth().padding(start = 2.dp, end = 2.dp), verticalAlignment = Alignment.CenterVertically) {
            if (today) {
                TodayMark(day.dayOfMonth, scale)
            } else {
                Text("${day.dayOfMonth}", style = TextStyle(color = if (inMonth) colors.text else colors.done, fontSize = 12.sp * scale, fontWeight = FontWeight.Medium))
            }
            if (label != null) {
                Text(
                    label.text,
                    GlanceModifier.defaultWeight().padding(start = 2.dp),
                    style = TextStyle(color = if (!inMonth) colors.done else if (label.note) colors.primary else colors.secondary, fontSize = 8.sp * scale),
                    maxLines = 1,
                )
                label.holiday?.let { HolidayMark(context, it, false, !inMonth, scale) }
            }
        }
        val states = entries.map { stateOf(it, now) }
        when {
            // As the app's month, only what has not ended.
            lines == 0 -> if (dots) Dots(entries.zip(states).filter { it.second != State.DONE })
            lines == 1 && entries.size > 1 -> Label(context.resources.getQuantityString(R.plurals.tasks, entries.size, entries.size), states.min(), null, entries.none { it.mine }, titles, scale)
            else -> {
                // The last line says how many more there are.
                val shown = if (entries.size <= lines) entries.size else lines - 1
                for (i in 0 until shown) Label(entries[i].title, states[i], entries[i].folder, !entries[i].mine, titles, scale)
                if (shown < entries.size) {
                    Text("+${entries.size - shown}", GlanceModifier.padding(start = 3.dp, top = 1.dp), style = TextStyle(color = colors.secondary, fontSize = 9.sp * scale), maxLines = 1)
                }
            }
        }
    }
}

/** Today's number in a disc of the primary colour, as the app's month: one view, as `HolidayMark` is,
 * rounded from Android 12 on, and no higher than the other days' numbers. Two digits nearly fill one as
 * wide: the narrowest widget has room for no more beside 休 or 班. */
@Composable
private fun TodayMark(number: Int, scale: Float) {
    val metrics = LocalContext.current.resources.displayMetrics
    val em = (TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 12f * scale, metrics) / metrics.density).dp
    val colors = LocalColors.current
    Text(
        "$number",
        GlanceModifier.background(colors.primary).cornerRadius(em).padding(horizontal = if (number < 10) em * 3 / 8 else em / 8),
        style = TextStyle(color = colors.onPrimary, fontSize = 12.sp * scale, fontWeight = FontWeight.Bold),
    )
}

/** A title on a day, a line, on the ground of its `state` as the time grid's blocks, of a task in the
 * folder at `path` or of several, `theirs` as there; that of a later time,
 * a ring there, on a faint one here: a ground of an image takes two views more. None between two: a view
 * each, the rounded corners part them. */
@Composable
private fun Label(title: String, state: State, path: String?, theirs: Boolean, width: Int, scale: Float) {
    val colors = LocalColors.current.let { if (theirs) it.theirs else it }
    val (_, ground, text) = blockOf(state, path, theirs)
    val label = GlanceModifier.fillMaxWidth().background(if (state == State.LATER) colors.divider else ground).cornerRadius(4.dp).padding(horizontal = LABEL_PADDING, vertical = 1.dp)
    // Cut where it ends, as the app's: from Android 12 the line after it is out of its height. Glance's `Text`
    // ends what doesn't fit with “…”, as it does before, where a fixed height takes two views more than the
    // month has to spare.
    val cut = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
    Text(
        title,
        if (cut) label.height(lineHeight(LocalContext.current, title, width, scale)) else label,
        style = TextStyle(
            color = text,
            fontSize = 10.sp * scale,
            fontWeight = FontWeight.Medium,
            textDecoration = if (state == State.DONE) TextDecoration.LineThrough else TextDecoration.None,
        ),
        maxLines = if (cut) 2 else 1,
    )
}

private val MEDIUM = Typeface.create("sans-serif-medium", Typeface.NORMAL)

/** How high a line of `sp` large text in `face` is, with the system's font size: as a `TextView` with its font
 * padding has it. */
private fun textLine(context: Context, sp: Float, face: Typeface): Dp {
    val metrics = context.resources.displayMetrics
    val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
        textSize = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, sp, metrics)
        typeface = face
    }
    return (paint.fontMetricsInt.let { it.bottom - it.top } / metrics.density).dp
}

/** How high a label of `title` is, its first line `width` pixels wide and the padding, in the size it is drawn at,
 * with the system's font size and the fonts it falls back to, as a `TextView` lays it out: not the whole
 * title on a line, a higher font of a later line would have some of that show. */
@RequiresApi(Build.VERSION_CODES.S)
private fun lineHeight(context: Context, title: String, width: Int, scale: Float): Dp {
    val metrics = context.resources.displayMetrics
    val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
        textSize = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 10f * scale, metrics)
        typeface = MEDIUM
    }
    val layout = StaticLayout.Builder.obtain(title, 0, title.length, paint, width)
        .setBreakStrategy(LineBreaker.BREAK_STRATEGY_HIGH_QUALITY)
        .setUseLineSpacingFromFallbacks(true)
        .build()
    return (layout.getLineBottom(0) / metrics.density).dp + 2.dp
}

/** A dot for each of the first three of `entries`, in their states, as the app's month: those overdue
 * first, in the error colour, the rest in their folders'. Those of a colour side by side are a text. */
@Composable
private fun Dots(entries: List<Pair<Entry, State>>) {
    val colors = LocalColors.current
    val runs = mutableListOf<Pair<ColorProvider, Int>>()
    for ((entry, state) in entries.take(3).sortedBy { it.second != State.OVERDUE }) {
        val ink = if (entry.mine) colors else colors.theirs
        val c = if (state == State.OVERDUE) ink.overdue else ink.mark(entry.folder).first
        if (runs.lastOrNull()?.first == c) runs[runs.lastIndex] = c to runs.last().second + 1 else runs += c to 1
    }
    Row(GlanceModifier.fillMaxWidth().padding(top = DOTS_TOP), horizontalAlignment = Alignment.CenterHorizontally) {
        runs.forEachIndexed { i, (c, n) -> Text((if (i > 0) "\u2009" else "") + List(n) { "●" }.joinToString("\u2009"), style = TextStyle(color = c, fontSize = DOT_SIZE.sp)) }
    }
}

class TurnMonthAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        updateAppWidgetState(context, glanceId) {
            val today = LocalDate.now().toString()
            val by = ((if (it[TURNED_ON] == today) it[TURNED_BY] ?: 0 else 0) + parameters[ByKey]!!).coerceIn(MONTHS)
            if (by == 0) {
                it.remove(TURNED_ON)
                it.remove(TURNED_BY)
            } else {
                it[TURNED_ON] = today
                it[TURNED_BY] = by
            }
        }
        MonthWidget().update(context, glanceId)
    }
}

/** Back to this month from whichever the widget was turned to, whenever that was. */
class ThisMonthAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        updateAppWidgetState(context, glanceId) {
            it.remove(TURNED_ON)
            it.remove(TURNED_BY)
        }
        MonthWidget().update(context, glanceId)
    }
}

class MonthWidgetReceiver : WidgetReceiver() {
    override val glanceAppWidget = MonthWidget()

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

    /** Resized, it is drawn again for its size (`WIDTH`, `HEIGHT`), while the broadcast lasts: not through Glance's
     * handling of it, which holds the broadcast only for its own, nothing for one of one size. */
    override fun onReceive(context: Context, intent: Intent) {
        val options = intent.getBundleExtra(AppWidgetManager.EXTRA_APPWIDGET_OPTIONS)
        val appWidgetId = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
        if (intent.action != AppWidgetManager.ACTION_APPWIDGET_OPTIONS_CHANGED || options == null || appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            return super.onReceive(context, intent)
        }
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                val id = GlanceAppWidgetManager(context).getGlanceIdBy(appWidgetId)
                updateAppWidgetState(context, id) {
                    it[WIDTH] = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH)
                    it[HEIGHT] = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT)
                }
                glanceAppWidget.update(context, id)
            } finally {
                pending.finish()
            }
        }
    }
}

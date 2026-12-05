package cn.juniexd.nexttodo.widget

import android.content.Context
import android.content.SharedPreferences
import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.ColorFilter
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.LocalSize
import androidx.glance.action.Action
import androidx.glance.action.clickable
import androidx.glance.color.ColorProvider
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Row
import androidx.glance.layout.fillMaxHeight
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.width
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import cn.juniexd.nexttodo.Palette
import cn.juniexd.nexttodo.Palettes
import cn.juniexd.nexttodo.hexColor
import cn.juniexd.nexttodo.R
import org.json.JSONObject

/** How the widgets look, as chosen in the app's settings, the same for all of them
 * (docs/android/widgets.md#小组件的设置). A colour is `white`, `black` or `#rrggbb`. */
data class Look(
    /** `system`, or a colour. */
    val background: String = "system",
    /** The background's, 0–100. */
    val opacity: Int = 100,
    /** `auto`, or a colour. */
    val text: String = "auto",
    /** What the header has. */
    val title: Boolean = true,
    val refresh: Boolean = true,
    val add: Boolean = true,
    /** `small`, `standard` or `large`. */
    val size: String = "standard",
    /** The “一周” widget's days: `today` and the six after, or this `week`, from the day weeks start on. */
    val week: String = "today",
    /** Whether tasks have a second line with their folder: `auto` as the widget's height and the folders'
     * colours have it, always (`show`) or never (`hide`). */
    val folders: String = "auto",
    /** Due dates as the app's “倒数日” has them (`follow`), or always as a `date` or the days left (`countdown`). */
    val due: String = "follow",
) {
    /** How much larger or smaller than standard the text is. */
    val scale get() = SCALES.getValue(size)

    /** Whether tasks take one line each, `auto` being what the widget would have of itself. */
    fun oneLine(auto: Boolean) = when (folders) {
        "show" -> false
        "hide" -> true
        else -> auto
    }

    fun json(): JSONObject = JSONObject()
        .put("background", background)
        .put("opacity", opacity)
        .put("text", text)
        .put("title", title)
        .put("refresh", refresh)
        .put("add", add)
        .put("size", size)
        .put("week", week)
        .put("folders", folders)
        .put("due", due)

    /** Kept in `edit`, a key each. */
    fun write(edit: SharedPreferences.Editor): SharedPreferences.Editor = edit
        .putString(BACKGROUND, background)
        .putInt(OPACITY, opacity)
        .putString(TEXT, text)
        .putBoolean(TITLE, title)
        .putBoolean(REFRESH, refresh)
        .putBoolean(ADD, add)
        .putString(SIZE, size)
        .putString(WEEK, week)
        .putString(FOLDERS, folders)
        .putString(DUE, due)

    companion object {
        private val SCALES = mapOf("small" to 0.88f, "standard" to 1f, "large" to 1.15f)
        private const val BACKGROUND = "background"
        private const val OPACITY = "opacity"
        private const val TEXT = "text_color"
        private const val TITLE = "show_title"
        private const val REFRESH = "show_refresh"
        private const val ADD = "show_add"
        /** The key the text size has had since before the rest. */
        private const val SIZE = "text_size"
        private const val WEEK = "week"
        /** Not `folders`, the key the widgets' folder filter has (`Filter`). */
        private const val FOLDERS = "show_folders"
        private const val DUE = "due_as"

        /** As the app gives it. */
        fun from(o: JSONObject) = Look(
            o.getString("background").also { if (it != "system") color(it) },
            o.getInt("opacity").also { require(it in 0..100) { "opacity $it is not within 0–100" } },
            o.getString("text").also { if (it != "auto") color(it) },
            o.getBoolean("title"),
            o.getBoolean("refresh"),
            o.getBoolean("add"),
            o.getString("size").also { require(it in SCALES) { "size $it is none of small, standard and large" } },
            o.getString("week").also { require(it == "today" || it == "week") { "week $it is neither today nor week" } },
            o.getString("folders").also { require(it in listOf("auto", "show", "hide")) { "folders $it is none of auto, show and hide" } },
            o.getString("due").also { require(it in listOf("follow", "date", "countdown")) { "due $it is none of follow, date and countdown" } },
        )

        /** As kept in `prefs`; as at first where nothing is. */
        fun read(prefs: SharedPreferences): Look {
            val d = Look()
            return Look(
                prefs.getString(BACKGROUND, d.background)!!,
                prefs.getInt(OPACITY, d.opacity),
                prefs.getString(TEXT, d.text)!!,
                prefs.getBoolean(TITLE, d.title),
                prefs.getBoolean(REFRESH, d.refresh),
                prefs.getBoolean(ADD, d.add),
                prefs.getString(SIZE, d.size)!!,
                // `monday` before weeks could start on Sunday.
                prefs.getString(WEEK, d.week)!!.let { if (it == "monday") "week" else it },
                prefs.getString(FOLDERS, d.folders)!!,
                prefs.getString(DUE, d.due)!!,
            )
        }
    }
}

/** `white`, `black` or `#rrggbb`. */
private fun color(s: String): Color = when (s) {
    "white" -> Color.White
    "black" -> Color.Black
    else -> hexColor(s)
}

/** The colours the widgets are drawn in, of `palettes` as `look` has them. The text and the marks, those
 * of the palette that go on a light background or on a dark one; one's own text colour, fainter for what
 * is less to the fore. `faded`, each halfway to the background's: those of `theirs`. */
internal class Colors(private val look: Look, private val palettes: Palettes, private val faded: Boolean = false) {
    /** The background, by day and by night. */
    private val ground = if (look.background == "system") palettes.light.surface to palettes.dark.surface else color(look.background).let { it to it }

    /** The palette the text and the marks are of, by day and by night. */
    private val tones: Pair<Palette, Palette> = when {
        look.text != "auto" -> palettes.onto(!light(color(look.text))).let { it to it }
        // Mostly the wallpaper shows through, light or dark no one knows: as the system is.
        look.background == "system" || look.opacity < 50 -> palettes.light to palettes.dark
        else -> palettes.onto(light(ground.first)).let { it to it }
    }

    private val own = look.text.takeIf { it != "auto" }?.let(::color)

    /** Whether tasks in the folders at `paths` are in their folders' colours, which then tell where they
     * are: each has one, but those in the top level, which have no folder to tell. */
    fun byFolder(paths: List<String>) = palettes.light.folders.isNotEmpty() && paths.all { it == "/" || it in palettes.light.folders }

    private fun Palette.tint(path: String?) = path?.let(folders::get)

    private fun pair(day: Color, night: Color) =
        if (faded) ColorProvider(day = half(day, ground.first), night = half(night, ground.second)) else ColorProvider(day = day, night = night)

    private fun of(c: Palette.() -> Color) = pair(tones.first.c(), tones.second.c())

    private fun fixed(c: Color) = pair(c, c)

    /** Those of what is someone else's to do (docs/android/widgets.md), fainter, as in the app: a block
     * and the text on it alike, which stays solid, no line behind showing through. */
    val theirs by lazy { Colors(look, palettes, faded = true) }

    /** One's own text colour, `alpha` of it, or else the palette's `c`. */
    private fun faint(alpha: Float, c: Palette.() -> Color) = own?.let { fixed(it.copy(alpha = alpha)) } ?: of(c)

    /** The background, by day and by night, and how opaque it is. */
    val background = ColorProvider(day = ground.first, night = ground.second)
    val opacity = look.opacity / 100f
    val text = own?.let(::fixed) ?: of { onSurface }
    val secondary = faint(SECONDARY) { onSurfaceVariant }

    /** `secondary` for an image, which takes a tint's colour but not its alpha: that apart. */
    val icon = own?.let(::fixed) ?: of { onSurfaceVariant }
    val iconAlpha = if (own == null) 1f else SECONDARY
    val done = faint(0.5f) { outline }

    /** The circle of a task that can't be ticked off here, as the app's waiting ones. */
    val rail = faint(0.4f) { rail }
    val divider = faint(0.15f) { divider }
    val primary = of { primary }
    val onPrimary = of { onPrimary }

    /** The circle and the dot of a task in the folder at `path`, and the mark on them filled: its folder's
     * colours, should tasks have them, or else the primary ones. */
    fun mark(path: String) = of { tint(path)?.mark ?: primary } to of { tint(path)?.onMark ?: onPrimary }
    val overdue = of { error }
    val today = of { warn }

    /** The circle of 休 (`off`) or 班 and the letter in it, as the app's: on the picked day, of the
     * primary colour, 休 the other way round; on another month's day, the circle half as opaque. The letter
     * stays as it is, of about the background's colour: half as opaque over the circle, it would hardly
     * show. */
    fun holiday(off: Boolean, picked: Boolean, faint: Boolean) = run {
        val a = if (faint) 0.5f else 1f
        when {
            off && picked -> of { onPrimary } to of { primary }
            off -> of { primary.copy(alpha = a) } to of { onPrimary }
            else -> of { warn.copy(alpha = a) } to of { onWarn }
        }
    }

    /** The time grid's blocks, by state, as the app's: the ground of one to do and the text on it, as the
     * folder at `path` has them should tasks have its colours; of one overdue (in `overdue`), and of one
     * waiting; a later time is in the primary colour or its folder's, `rail` around it. Several in one
     * block, `path` none, are as the theme has them. */
    fun ready(path: String?) = of { tint(path)?.block ?: primaryContainer } to of { tint(path)?.onBlock ?: onPrimaryContainer }
    fun later(path: String?) = of { tint(path)?.later ?: primary }
    val late = of { errorContainer }
    val waiting = of { surfaceHighest }
    val onWaiting = of { onSurfaceVariant }

    /** Today's column of the time grid. */
    val todayColumn = of { primary.copy(alpha = 0.06f) }

    private companion object {
        /** How much of one's own text colour what is less to the fore has. */
        const val SECONDARY = 0.7f

        /** Whether dark text reads better on `c` than light: it is nearer white than black by contrast. */
        fun light(c: Color) = c.luminance() > 0.179f

        /** `c` on `ground`, and then halfway to it: as the app's half transparent wash of the background. */
        fun half(c: Color, ground: Color) = c.compositeOver(ground).let { Color((it.red + ground.red) / 2, (it.green + ground.green) / 2, (it.blue + ground.blue) / 2) }
    }
}

/** The colours to draw in, as provided where a widget's content is. */
internal val LocalColors = staticCompositionLocalOf { Colors(Look(), Palettes.EMERALD) }

/** The header as `look` has it: the title, which `onTitle` opens, the refresh button, and the add
 * button where the widget has `add`. Lower with the buttons alone, which keep to the right; the space
 * before them still opens what the title does, as the widget leaves no gap (see `EDGE`). With nothing
 * in it, only the space above the list, which does too: the list's own padding would take a tap there
 * and do nothing. */
@Composable
internal fun Header(context: Context, look: Look, title: String, onTitle: Action, refresh: Action, add: Action?) {
    val height = headerHeight(look, add != null && look.add)
    if (height == TOP) {
        Box(GlanceModifier.fillMaxWidth().height(TOP).clickable(onTitle)) {}
        return
    }
    val top = if (look.title) TOP else LOW_TOP
    Row(GlanceModifier.fillMaxWidth().height(height), verticalAlignment = Alignment.CenterVertically) {
        Box(
            GlanceModifier.defaultWeight().fillMaxHeight().padding(start = EDGE, top = top, bottom = if (look.title) UNDER_HEADER else 0.dp).clickable(onTitle),
            contentAlignment = Alignment.CenterStart,
        ) {
            if (look.title) Text(title, style = TextStyle(color = LocalColors.current.text, fontSize = 17.sp * look.scale, fontWeight = FontWeight.Bold))
        }
        val bottom = if (look.title) UNDER_HEADER else 0.dp
        Buttons(context, look, refresh, add, top, bottom)
    }
}

/** How high `Header` is, `adding` should it have the add button: only the room above the list, `TOP`,
 * with nothing in it or in a widget too small for it. */
@Composable
internal fun headerHeight(look: Look, adding: Boolean): Dp = when {
    LocalSize.current.height < NO_HEADER_BELOW || LocalSize.current.width < TINY_BELOW || (!look.title && !look.refresh && !adding) -> TOP
    look.title -> TOP + 32.dp + UNDER_HEADER
    else -> LOW_TOP + 32.dp
}

/** The header's refresh button and add button, should `look` have them and the widget `add`; at its
 * end, `top` and `bottom` its own. */
@Composable
internal fun Buttons(context: Context, look: Look, refresh: Action, add: Action?, top: Dp, bottom: Dp) {
    val adding = add != null && look.add
    if (look.refresh) Icon(R.drawable.ic_widget_refresh, context.getString(R.string.refresh), refresh, top, bottom, if (adding) 4.dp else EDGE)
    if (adding) Icon(R.drawable.ic_add, context.getString(R.string.add_task), add!!, top, bottom, EDGE)
}

/** A button of the header, 22dp across, tapped anywhere in the header's height, `top` and `bottom`
 * the header's own, and `end` beyond it. */
@Composable
private fun Icon(drawable: Int, label: String, onClick: Action, top: Dp, bottom: Dp, end: Dp) {
    val colors = LocalColors.current
    Image(
        ImageProvider(drawable),
        label,
        alpha = colors.iconAlpha,
        modifier = GlanceModifier.width(32.dp + end).fillMaxHeight().padding(start = 5.dp, top = top + 5.dp, end = 5.dp + end, bottom = bottom + 5.dp).clickable(onClick),
        colorFilter = ColorFilter.tint(colors.icon),
    )
}

/** How far the buttons keep from the top in a header without the title. */
private val LOW_TOP = 4.dp

/** Lower than this, about a cell, there is no header, whatever the settings say: no room for it; nor
 * in a widget `TINY_BELOW` wide. */
private val NO_HEADER_BELOW = 110.dp

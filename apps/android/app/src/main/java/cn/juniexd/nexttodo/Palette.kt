package cn.juniexd.nexttodo

import androidx.compose.ui.graphics.Color
import org.json.JSONObject

/** The colours of docs/ui.md that the native parts use, on a light background or a dark one: the
 * widgets, the reminder card and the notifications. `folders`, those of the tasks in each folder by
 * path, should they have them (docs/ui.md#事项的颜色). */
data class Palette(
    val primary: Color,
    val onPrimary: Color,
    val primaryContainer: Color,
    val onPrimaryContainer: Color,
    val secondaryContainer: Color,
    val onSecondaryContainer: Color,
    val surface: Color,
    val group: Color,
    val surfaceContainer: Color,
    val surfaceHigh: Color,
    val surfaceHighest: Color,
    val onSurface: Color,
    val onSurfaceVariant: Color,
    val outline: Color,
    val rail: Color,
    /** The picked item of a segmented control. */
    val segOn: Color,
    val error: Color,
    val errorContainer: Color,
    val warn: Color,
    val onWarn: Color,
    /** Fainter than outline-variant: the widget can't draw the app's half-pixel lines. */
    val divider: Color,
    val folders: Map<String, Tint> = emptyMap(),
) {
    companion object {
        /** Emerald's, the theme colour at first. */
        val light = Palette(
            primary = Color(0xFF1B6B51),
            onPrimary = Color(0xFFFFFFFF),
            primaryContainer = Color(0xFFA6F2D1),
            onPrimaryContainer = Color(0xFF002116),
            secondaryContainer = Color(0xFFCEE9DB),
            onSecondaryContainer = Color(0xFF082016),
            surface = Color(0xFFF5FBF6),
            group = Color(0xFFFFFFFF),
            surfaceContainer = Color(0xFFE9EFEA),
            surfaceHigh = Color(0xFFE4EAE5),
            surfaceHighest = Color(0xFFDEE4DF),
            onSurface = Color(0xFF171D1A),
            onSurfaceVariant = Color(0xFF404944),
            outline = Color(0xFF707973),
            rail = Color(0xFFBFC9C2),
            segOn = Color(0xFFFFFFFF),
            error = Color(0xFFBA1A1A),
            errorContainer = Color(0xFFFFDAD6),
            warn = Color(0xFF8A5100),
            onWarn = Color(0xFFFFFFFF),
            divider = Color(0xFFDDE4DF),
        )

        val dark = Palette(
            primary = Color(0xFF8BD6B6),
            onPrimary = Color(0xFF003827),
            primaryContainer = Color(0xFF00513B),
            onPrimaryContainer = Color(0xFFA6F2D1),
            secondaryContainer = Color(0xFF334B40),
            onSecondaryContainer = Color(0xFFCEE9DB),
            surface = Color(0xFF0F1512),
            group = Color(0xFF1B211E),
            surfaceContainer = Color(0xFF222825),
            surfaceHigh = Color(0xFF2A302D),
            surfaceHighest = Color(0xFF343A37),
            onSurface = Color(0xFFDEE4DF),
            onSurfaceVariant = Color(0xFFBFC9C2),
            outline = Color(0xFF89938D),
            rail = Color(0xFF56605A),
            segOn = Color(0xFF3A413D),
            error = Color(0xFFFFB4AB),
            errorContainer = Color(0xFF93000A),
            warn = Color(0xFFFFB870),
            onWarn = Color(0xFF4A2800),
            divider = Color(0xFF2A302D),
        )

        fun from(o: JSONObject, folders: Map<String, Tint>) = Palette(
            o.color("primary"), o.color("onPrimary"), o.color("primaryContainer"), o.color("onPrimaryContainer"),
            o.color("secondaryContainer"), o.color("onSecondaryContainer"), o.color("surface"), o.color("group"),
            o.color("surfaceContainer"), o.color("surfaceHigh"), o.color("surfaceHighest"), o.color("onSurface"),
            o.color("onSurfaceVariant"), o.color("outline"), o.color("rail"), o.color("segOn"), o.color("error"),
            o.color("errorContainer"), o.color("warn"), o.color("onWarn"), o.color("divider"), folders,
        )
    }
}

/** A folder's colours for its tasks, on a light background or a dark one: the circle and the dot, the
 * mark on them filled; the ground of a block ready to do and the text on it, and the text of a later time. */
data class Tint(val mark: Color, val onMark: Color, val block: Color, val onBlock: Color, val later: Color)

/** The palettes of the app's theme colour, as the app last handed them over (`Widget.setPalettes`). */
data class Palettes(val light: Palette, val dark: Palette) {
    /** The palette for a light background, or a dark one. */
    fun onto(light: Boolean) = if (light) this.light else dark

    companion object {
        val EMERALD = Palettes(Palette.light, Palette.dark)

        /** As the app gives them: `{light, dark, folders: {<path>: {mark: {on, light, dark}, block:
         * {light, onLight, textLight, dark, onDark, textDark}}}}`, a colour `#rrggbb`. */
        fun from(o: JSONObject): Palettes {
            val folders = o.getJSONObject("folders").let { f -> f.keys().asSequence().associateWith(f::getJSONObject) }
            val tints = { dark: Boolean ->
                folders.mapValues { (_, c) ->
                    val mark = c.getJSONObject("mark")
                    val block = c.getJSONObject("block")
                    if (dark) {
                        Tint(mark.color("dark"), mark.color("on"), block.color("dark"), block.color("onDark"), block.color("textDark"))
                    } else {
                        Tint(mark.color("light"), mark.color("on"), block.color("light"), block.color("onLight"), block.color("textLight"))
                    }
                }
            }
            return Palettes(Palette.from(o.getJSONObject("light"), tints(false)), Palette.from(o.getJSONObject("dark"), tints(true)))
        }
    }
}

/** `#rrggbb`. */
internal fun hexColor(s: String) = Color(android.graphics.Color.parseColor(s.also { require(Regex("#[0-9a-fA-F]{6}").matches(it)) { "colour $it is not #rrggbb" } }))

private fun JSONObject.color(key: String) = hexColor(getString(key))

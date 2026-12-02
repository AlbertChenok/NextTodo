package cn.juniexd.nexttodo.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalContext
import cn.juniexd.nexttodo.Palette
import cn.juniexd.nexttodo.widget.Widget

/** The palette in use, for colours Material 3 has no role for. */
val LocalPalette = staticCompositionLocalOf { Palette.light }

/** The app's colours in Material 3's roles, of its theme colour as it last handed it to the widgets, light
 * or dark as the system is, the native parts can't read whether the app is; `dark` on a dark screen. */
@Composable
fun NextTodoTheme(dark: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    val context = LocalContext.current
    val p = remember(context) { Widget.palettes(context) }.onto(!dark)
    val colors = if (dark) {
        darkColorScheme(
            primary = p.primary, onPrimary = p.onPrimary, secondaryContainer = p.secondaryContainer, onSecondaryContainer = p.onSecondaryContainer,
            surface = p.surface, onSurface = p.onSurface, onSurfaceVariant = p.onSurfaceVariant, surfaceContainer = p.surfaceContainer,
            surfaceContainerHigh = p.surfaceHigh, outline = p.outline, error = p.error,
        )
    } else {
        lightColorScheme(
            primary = p.primary, onPrimary = p.onPrimary, secondaryContainer = p.secondaryContainer, onSecondaryContainer = p.onSecondaryContainer,
            surface = p.surface, onSurface = p.onSurface, onSurfaceVariant = p.onSurfaceVariant, surfaceContainer = p.surfaceContainer,
            surfaceContainerHigh = p.surfaceHigh, outline = p.outline, error = p.error,
        )
    }
    CompositionLocalProvider(LocalPalette provides p) { MaterialTheme(colorScheme = colors, content = content) }
}

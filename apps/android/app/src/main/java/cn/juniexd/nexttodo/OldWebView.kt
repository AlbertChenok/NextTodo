package cn.juniexd.nexttodo

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.webkit.WebSettings
import android.webkit.WebView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import cn.juniexd.nexttodo.ui.NextTodoTheme

/** The system's WebView when it is older than the web app's build target, Chromium 99 (docs/web.md#浏览器):
 * the page would be blank, so the app says what to update instead (docs/android.md). The version is the
 * Chromium in its user agent: vendors number their WebView packages their own way. */
object OldWebView {
    private const val LEAST = 99

    /** Its Chromium version, when below the target. None without a WebView, for Capacitor to tell. */
    fun version(context: Context): Int? {
        WebView.getCurrentWebViewPackage() ?: return null
        return Regex("""Chrome/(\d+)""").find(WebSettings.getDefaultUserAgent(context))?.groupValues?.get(1)?.toInt()?.takeIf { it < LEAST }
    }

    /** In place of the page: what to update, and the app store's page of the WebView in use. */
    fun show(activity: ComponentActivity, version: Int) {
        val words = Language.speaking(activity)
        val webView = WebView.getCurrentWebViewPackage()
        val name = webView?.applicationInfo?.loadLabel(activity.packageManager)?.toString() ?: "Android System WebView"
        val update = {
            val store = Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=${webView?.packageName ?: "com.google.android.webview"}"))
            try {
                activity.startActivity(store)
            } catch (e: ActivityNotFoundException) {
                Toast.makeText(activity, words.getString(R.string.old_webview_no_store), Toast.LENGTH_LONG).show()
            }
        }
        activity.setContent {
            // Before the bridge's handler, which would only take the hidden WebView back.
            BackHandler(onBack = activity::finish)
            NextTodoTheme {
                Screen(
                    words.getString(R.string.old_webview_title),
                    words.getString(R.string.old_webview_text, name),
                    words.getString(R.string.old_webview_version, version, LEAST),
                    words.getString(R.string.old_webview_update),
                    update,
                )
            }
        }
    }
}

@Composable
private fun Screen(title: String, text: String, version: String, button: String, update: () -> Unit) {
    // In the middle, or scrolled when it doesn't fit: a phone held sideways, large text.
    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.surface) {
        Box(Modifier.fillMaxSize().systemBarsPadding(), contentAlignment = Alignment.Center) {
            Column(Modifier.verticalScroll(rememberScrollState()).padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                // The launcher's icon: its middle two thirds, as launchers show it.
                Box(Modifier.size(64.dp).clip(RoundedCornerShape(16.dp)), contentAlignment = Alignment.Center) {
                    Image(painterResource(R.drawable.ic_launcher_background), null, Modifier.requiredSize(96.dp))
                    Image(painterResource(R.drawable.ic_launcher_foreground), null, Modifier.requiredSize(96.dp))
                }
                Spacer(Modifier.height(24.dp))
                Text(title, style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center)
                Spacer(Modifier.height(12.dp))
                Text(
                    text,
                    Modifier.widthIn(max = 360.dp),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center,
                )
                Spacer(Modifier.height(8.dp))
                Text(version, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.outline, textAlign = TextAlign.Center)
                Spacer(Modifier.height(28.dp))
                Button(onClick = update) { Text(button) }
            }
        }
    }
}

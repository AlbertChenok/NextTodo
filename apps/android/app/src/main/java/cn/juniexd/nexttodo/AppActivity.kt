package cn.juniexd.nexttodo

import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import cn.juniexd.nexttodo.reminders.Reminders
import cn.juniexd.nexttodo.widget.Widget
import com.getcapacitor.Bridge
import com.getcapacitor.BridgeActivity
import kotlin.concurrent.thread

/** The app's page: the web app, in Capacitor's bridge. The home screen opens it through the launcher entry
 * of the icon chosen (docs/android.md#app-图标). */
class AppActivity : BridgeActivity() {
    private val handler = Handler(Looper.getMainLooper())

    /** The build tried has not reported ready: back to the one before, now. Reopening the app may
     * only bring this activity back, so the next start may be far off. */
    private val giveUp = Runnable {
        WebUpdate.giveUp(this) { dir ->
            if (dir != null) bridge.setServerBasePath(dir.path) else bridge.setServerAssetPath(Bridge.DEFAULT_WEB_ASSET_DIR)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(NextTodoPlugin::class.java)
        // An old WebView can't run any build: the one downloaded waits to be tried until it is updated.
        val old = OldWebView.version(this)
        if (old == null) WebUpdate.start(this)
        super.onCreate(savedInstanceState)
        Widget.setPreviews(this)
        // Without a WebView, Capacitor shows its error page and makes no bridge: nothing to give up.
        if (bridge == null) return
        old?.let { return OldWebView.show(this, it) }
        if (WebUpdate.trying(this)) handler.postDelayed(giveUp, READY_MS)
        opened(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        opened(intent)
    }

    /** A task opened, from its reminder or elsewhere, has been seen to: its reminder no longer comes again. */
    private fun opened(intent: Intent?) {
        val link = intent?.data ?: return
        if (link.scheme == "nexttodo" && link.host == "task") link.lastPathSegment?.let { Reminders.opened(this, it) }
    }

    /** Back from what it opened, a translucent page too, which only paused it. */
    override fun onResume() {
        super.onResume()
        covered = false
        // Syncing through a drive, what other devices did comes now, not within half a minute.
        if (Local.on(this)) thread { Local.pull(0) }
    }

    /** Whether what this page opened covers it in its task, the scanner or a file picker say, which closing the
     * task would close too. */
    @Volatile private var covered = false

    // Every start comes this way, the Activity Result API's too, from the plugins' thread for some: marked
    // before, as the page started may stop this one before the call returns; one that fails covers nothing.
    @Suppress("OVERRIDE_DEPRECATION")
    override fun startActivityForResult(intent: Intent, requestCode: Int, options: Bundle?) {
        covered = true
        try {
            super.startActivityForResult(intent, requestCode, options)
        } catch (e: RuntimeException) {
            covered = false
            throw e
        }
    }

    /** Left: the icon chosen meanwhile shows, which closes this task should it have come by the entry turned off.
     * Covered by what it opened, it waits until it is left from here. */
    override fun onStop() {
        super.onStop()
        if (!covered) AppIcon.show(this)
    }

    override fun onDestroy() {
        handler.removeCallbacks(giveUp)
        super.onDestroy()
    }

    private companion object {
        /** How long a build tried has to show its first page. */
        const val READY_MS = 30_000L
    }
}

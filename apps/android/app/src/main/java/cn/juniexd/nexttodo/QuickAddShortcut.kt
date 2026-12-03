package cn.juniexd.nexttodo

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat

/** Gives a home screen or a tool that makes shortcuts the old way (`CREATE_SHORTCUT`) one to the quick
 * add card, as the app icon's long press has. */
class QuickAddShortcut : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val shortcut = ShortcutInfoCompat.Builder(this, "quick_add_pinned")
            .setShortLabel(getString(R.string.quick_add))
            .setIcon(IconCompat.createWithResource(this, R.drawable.ic_shortcut_add))
            .setIntent(Intent(Intent.ACTION_VIEW).setClass(this, QuickAddActivity::class.java))
            .build()
        setResult(RESULT_OK, ShortcutManagerCompat.createShortcutResultIntent(this, shortcut))
        finish()
    }
}

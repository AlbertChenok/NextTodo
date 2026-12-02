package cn.juniexd.nexttodo

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager

/** The app icon, "<accent>-<base>" (docs/android.md#app-图标): one launcher entry for each, one enabled at a
 * time. One chosen shows once the user leaves the app, as turning off the entry it was opened from closes its
 * task. */
object AppIcon {
    private const val CHOSEN = "chosen"

    private fun prefs(context: Context) = context.getSharedPreferences("app_icon", Context.MODE_PRIVATE)

    /** The icon chosen to show next, or else the one shown. */
    fun chosen(context: Context) = prefs(context).getString(CHOSEN, null) ?: iconOf(entries(context, 0).first())

    fun choose(context: Context, icon: String) {
        require(entries(context, PackageManager.MATCH_DISABLED_COMPONENTS).any { iconOf(it) == icon }) { "no app icon $icon" }
        prefs(context).edit().putString(CHOSEN, icon).commit()
    }

    /** Shows the icon chosen, should there be one: its entry enabled first, then the others off, the app left
     * running. Any others left on, as by being stopped halfway, go off too. */
    fun show(context: Context) {
        val icon = prefs(context).getString(CHOSEN, null) ?: return
        val chosen = entries(context, PackageManager.MATCH_DISABLED_COMPONENTS).single { iconOf(it) == icon }
        val on = entries(context, 0)
        val pm = context.packageManager
        if (chosen !in on) pm.setComponentEnabledSetting(chosen, PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP)
        for (entry in on - chosen) pm.setComponentEnabledSetting(entry, PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP)
        prefs(context).edit().remove(CHOSEN).commit()
    }

    /** The app's launcher entries; with `flags` 0, the one enabled. */
    private fun entries(context: Context, flags: Int): List<ComponentName> {
        val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setPackage(context.packageName)
        @Suppress("DEPRECATION") // From Android 13 the flags may also come as a long.
        return context.packageManager.queryIntentActivities(launcher, flags).map { ComponentName(context.packageName, it.activityInfo.name) }
    }

    /** The icon `entry` shows: the default under the name the launcher entry has always had, the others as
     * `.icon.<accent>_<base>`. */
    private fun iconOf(entry: ComponentName) =
        if (entry.className.endsWith(".MainActivity")) "emerald-dark" else entry.className.substringAfterLast('.').replace('_', '-')
}

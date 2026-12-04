package cn.juniexd.nexttodo

import android.content.Context
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.temporal.ChronoUnit
import org.json.JSONObject

/** A due date with an optional time, read the way the web app reads it (`apps/web/src/domain/dates.ts`). */
data class Due(val date: LocalDate, val time: LocalTime?) {
    /** A date alone is due at the end of that day. */
    val deadline: LocalDateTime get() = time?.let(date::atTime) ?: date.plusDays(1).atStartOfDay()

    fun overdue(now: LocalDateTime) = !deadline.isAfter(now)

    fun today(now: LocalDateTime) = date == now.toLocalDate()

    /** `今天 18:00`, `明天`, `周五`, `11月20日 18:00`, `2027年3月15日`, in `context`'s language, as within a
     * sentence (`upperFirst` standing alone); with `countdown` (“倒数日”, docs/ui.md#事项行), past tomorrow
     * and before yesterday `还有 20 天`, `逾期 3 天`, as `dueLabel` in the web app. */
    fun label(context: Context, now: LocalDateTime, countdown: Boolean = false): String {
        val at = time?.let { " ${it.hhmm()}" } ?: ""
        val today = now.toLocalDate()
        val days = ChronoUnit.DAYS.between(today, date)
        val leftThisWeek = 8 - today.dayOfWeek.value
        val daysText = { n: Long -> context.resources.getQuantityString(R.plurals.days, n.toInt(), n) }
        return when {
            days == 0L -> context.getString(R.string.due_today, at)
            days == -1L -> context.getString(R.string.due_yesterday, at)
            days == 1L -> context.getString(R.string.due_tomorrow, at)
            countdown -> if (days > 0) context.getString(R.string.left, daysText(days)) else context.getString(R.string.overdue_by, daysText(-days))
            days in 2 until leftThisWeek -> context.formatDate("EEE", date) + at
            else -> context.dateOf(date, today) + at
        }
    }

    companion object {
        /** From the web app's `Due`, as JSON. */
        fun from(d: JSONObject) = Due(LocalDate.parse(d.getString("date")), d.optString("time").takeIf { it.isNotEmpty() }?.let(LocalTime::parse))
    }
}

/** A time of a repeating task, as `Occurrence` in `apps/web/src/api/types`: the one due on `due` after
 * it was done `completions` times (docs/api.md#改动). */
data class Occurrence(val due: String, val completions: Int) {
    fun json(): JSONObject = JSONObject().put("due", due).put("completions", completions)

    companion object {
        fun from(o: JSONObject?) = o?.let { Occurrence(it.getString("due"), it.getInt("completions")) }

        /** The time `task`, as JSON in the shape of `Task`, is due now, should it repeat. */
        fun of(task: JSONObject) = task.optJSONObject("due")?.takeIf { it.optJSONObject("repeat") != null }
            ?.let { Occurrence(it.getString("date"), task.optJSONObject("completions")?.getInt("count") ?: 0) }
    }
}

/** Whether a time marked `this`, every time of the task without one, is time `o`. */
fun Occurrence?.covers(o: Occurrence?) = this == null || this == o

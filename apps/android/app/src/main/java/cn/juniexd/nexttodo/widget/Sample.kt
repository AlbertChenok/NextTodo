package cn.juniexd.nexttodo.widget

import android.content.Context
import cn.juniexd.nexttodo.Due
import cn.juniexd.nexttodo.Language
import cn.juniexd.nexttodo.R
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.temporal.ChronoUnit

/** What the launcher's list of widgets shows them with (docs/android/widgets.md): example tasks, in the
 * look the user chose. Not the user's own, which the system keeps showing there after they sign out. */
object Sample {
    /** When each is due, from today, and at what time; the titles and folders are the `sample_` strings'. */
    private val DUE = listOf(0L to LocalTime.of(18, 0), 0L to null, 1L to LocalTime.of(14, 0), 2L to null, 4L to LocalTime.of(19, 30))

    private fun now() = LocalDateTime.now().truncatedTo(ChronoUnit.MINUTES)

    private fun entries(speaking: Context, today: LocalDate): List<Entry> {
        val titles = speaking.resources.getStringArray(R.array.sample_titles)
        val folders = speaking.resources.getStringArray(R.array.sample_folders)
        return DUE.mapIndexed { i, (inDays, time) -> Entry("sample-$i", titles[i], folders[i], Due(today.plusDays(inDays), time), later = false, ready = true, occurrence = null) }
    }

    fun shown(context: Context): Shown {
        val now = now()
        val speaking = Language.speaking(context)
        val items = entries(speaking, now.toLocalDate()).map { Item(it.id, it.title, it.folder, it.due, null, null, null, null) }
        return Shown(true, items, 0, emptySet(), Widget.look(context), Widget.palettes(context), Widget.countdown(context), now, speaking)
    }

    fun agendas(context: Context): Agendas {
        val now = now()
        val speaking = Language.speaking(context)
        val days = entries(speaking, now.toLocalDate()).groupBy { it.due.date }.map { (date, entries) -> Day(date, entries) }
        return Agendas(true, days, 0, Widget.look(context), Widget.palettes(context), Widget.countdown(context), now, speaking)
    }

    /** The week as the user's look has it, with what is written with its days. */
    fun week(context: Context): Week {
        val week = Agenda.week(context, emptyList<Entry>() to emptyList(), emptyMap(), emptyList(), null)
        return week.copy(signedIn = true, due = entries(week.speaking, week.now.toLocalDate()).groupBy { it.due.date }, ended = emptyMap(), overdue = emptyList(), ticked = emptyList())
    }
}

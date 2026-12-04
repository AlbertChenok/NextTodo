package cn.juniexd.nexttodo

import android.content.Context
import android.content.res.Configuration
import android.text.format.DateFormat
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.time.temporal.TemporalAccessor
import java.util.Locale

/** The language the app speaks: the web app's, which it hands over as it starts
 * (docs/design/languages.md#用哪种). Till it first has, the system's, as the web app picks it: should the
 * app have words for it, else English. */
object Language {
    /** Where it is kept: what shows words watches it. */
    fun prefs(context: Context) = context.getSharedPreferences("language", Context.MODE_PRIVATE)

    /** Its code, as the web app's `Language` has it: `zh`, `en`. */
    fun of(context: Context): String = prefs(context).getString(LANGUAGE, null) ?: system(context)

    /** `context` speaking it: its words in it, and its dates as `formatDate` writes them. */
    fun speaking(context: Context): Context = inLocale(context, Locale.forLanguageTag(of(context)))

    /** Keeps `language`, as the web app's `Language` has it; whether it changed. */
    fun set(context: Context, language: String): Boolean =
        (prefs(context).getString(LANGUAGE, null) != language).also { if (it) prefs(context).edit().putString(LANGUAGE, language).apply() }

    private fun system(context: Context): String {
        val language = Locale.getDefault().language
        return if (inLocale(context, Locale.forLanguageTag(language)).getString(R.string.language) == language) language else "en"
    }

    private fun inLocale(context: Context, locale: Locale): Context =
        context.createConfigurationContext(Configuration(context.resources.configuration).apply { setLocale(locale) })

    private const val LANGUAGE = "language"
}

/** `date` as `skeleton` asks (`MMMd`, `EEE`), the way this context's language writes it: from CLDR, as
 * the web app's `Intl` (docs/design/languages.md#写法). */
fun Context.formatDate(skeleton: String, date: TemporalAccessor): String {
    val locale = resources.configuration.locales[0]
    return DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, skeleton), locale).format(date)
}

/** `11月20日`, `Nov 20`; with the year when it is not `today`'s: `2027年3月15日`, `Mar 15, 2027`. */
fun Context.dateOf(date: LocalDate, today: LocalDate) = formatDate(if (date.year == today.year) "MMMd" else "yMMMd", date)

/** The days of a week from Monday, named as short as still tells them apart: the narrow names in Chinese,
 * `五`; in English, where two are `T`, the short ones, `Fri`. */
fun Context.weekdays(): List<String> {
    val narrow = DayOfWeek.entries.map { formatDate("EEEEE", it) }
    return if (narrow.toSet().size == 7) narrow else DayOfWeek.entries.map { formatDate("EEE", it) }
}

/** `18:05`, in every language, with these digits whatever the system's are: as the web app's `isoTime`. */
fun LocalTime.hhmm() = "%02d:%02d".format(Locale.ROOT, hour, minute)

/** `this` with its first letter in capitals, for a label standing alone: English writes today, tomorrow
 * and the like in lowercase within a sentence. */
fun String.upperFirst() = replaceFirstChar { it.uppercaseChar() }

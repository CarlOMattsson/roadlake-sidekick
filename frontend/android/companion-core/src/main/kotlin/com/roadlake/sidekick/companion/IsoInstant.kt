package com.roadlake.sidekick.companion

import java.text.SimpleDateFormat
import java.util.GregorianCalendar
import java.util.Locale
import java.util.TimeZone

/** An ISO 8601 instant ("2026-11-08T14:30:00Z", with fraction and offset allowed) as epoch millis. Plain java.util: minSdk 24. */
object IsoInstant {
    private val PATTERN =
        Regex("""(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})""")

    fun parse(text: String): Long? {
        val match = PATTERN.matchEntire(text) ?: return null
        val (year, month, day, hour, minute, second, zone) = match.destructured
        val calendar = GregorianCalendar(TimeZone.getTimeZone("UTC"), Locale.ROOT)
        calendar.isLenient = false
        return try {
            calendar.clear()
            calendar.set(year.toInt(), month.toInt() - 1, day.toInt(), hour.toInt(), minute.toInt(), second.toInt())
            calendar.timeInMillis - offsetMillis(zone)
        } catch (_: IllegalArgumentException) {
            null
        }
    }

    private fun offsetMillis(zone: String): Long {
        if (zone == "Z") return 0
        val sign = if (zone[0] == '-') -1 else 1
        val digits = zone.substring(1).replace(":", "")
        return sign * (digits.substring(0, 2).toLong() * 60 + digits.substring(2, 4).toLong()) * 60_000
    }

    /** [millis] as UTC ("2026-11-08T14:30:00Z"), to the second. */
    fun format(millis: Long): String = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.ROOT)
        .apply { timeZone = TimeZone.getTimeZone("UTC") }
        .format(millis)

    /** "HH:mm" of [millis] on the wall clock of [zone]. */
    fun clock(millis: Long, zone: TimeZone): String = SimpleDateFormat("HH:mm", Locale.ROOT).apply { timeZone = zone }.format(millis)
}

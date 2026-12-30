package com.roadlake.sidekick.health

import com.roadlake.sidekick.companion.OwnerDay
import java.util.Calendar
import java.util.GregorianCalendar
import java.util.Locale
import java.util.TimeZone

/**
 * Calendar days as `yyyy-MM-dd`, and the instants they begin at in a zone. Plain java.util, since the app runs on
 * Android 7. A day with a change to or from summer time is 23 or 25 hours long, and travel does not move a day: the
 * zone is the owner's, not the phone's.
 */
internal object Days {
    private val UTC: TimeZone = TimeZone.getTimeZone("UTC")
    private const val DAY_MILLIS = 86_400_000L

    fun of(millis: Long, zone: TimeZone): String = OwnerDay.after(millis, zone, 0)

    fun plus(day: String, days: Int): String = OwnerDay.after(at(day, UTC, hour = 12), UTC, days)

    /** The instant of [hour]:[minute] on [day] in [zone]. */
    fun at(day: String, zone: TimeZone, hour: Int = 0, minute: Int = 0): Long {
        val calendar = GregorianCalendar(zone, Locale.ROOT)
        calendar.clear()
        calendar.set(day.substring(0, 4).toInt(), day.substring(5, 7).toInt() - 1, day.substring(8, 10).toInt())
        calendar.set(Calendar.HOUR_OF_DAY, hour)
        calendar.set(Calendar.MINUTE, minute)
        return calendar.timeInMillis
    }

    /** Days since 1970-01-01, for "every other day". */
    fun number(day: String): Long = Math.floorDiv(at(day, UTC), DAY_MILLIS)

    /** [from] to [to], both included; empty when [from] is later. */
    fun between(from: String, to: String): List<String> = generateSequence(from) { plus(it, 1) }.takeWhile { it <= to }.toList()
}

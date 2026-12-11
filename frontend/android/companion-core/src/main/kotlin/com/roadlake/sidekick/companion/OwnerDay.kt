package com.roadlake.sidekick.companion

import java.util.Calendar
import java.util.GregorianCalendar
import java.util.Locale
import java.util.TimeZone

/** Calendar days of the owner ([OwnerZone]), as the server writes them (`2026-12-11`). `java.time` needs API 26; the phone app runs on 24. */
object OwnerDay {
    /** The day [days] after the one [millis] falls on in [zone]. Counted in calendar days, so a 23 or 25 hour day changes nothing. */
    fun after(millis: Long, zone: TimeZone, days: Int): String {
        val calendar = GregorianCalendar(zone, Locale.ROOT)
        calendar.timeInMillis = millis
        calendar.add(Calendar.DAY_OF_MONTH, days)
        return String.format(
            Locale.ROOT,
            "%04d-%02d-%02d",
            calendar.get(Calendar.YEAR),
            calendar.get(Calendar.MONTH) + 1,
            calendar.get(Calendar.DAY_OF_MONTH),
        )
    }
}

package com.roadlake.sidekick.attention

import java.util.Calendar
import java.util.GregorianCalendar
import java.util.Locale
import java.util.TimeZone

private const val MINUTES_PER_DAY = 24 * 60

/** The two times of day at which a digest may be posted, as minutes after midnight in the owner's zone. */
data class DigestTimes(val first: Int = 12 * 60, val second: Int = 17 * 60 + 30) {
    init {
        require(first in 0 until MINUTES_PER_DAY && second in 0 until MINUTES_PER_DAY && first < second) { "times" }
    }
}

/** One of those times on one date. [ordinal] tells them apart by date and not by instant, which a clock change moves. */
internal class Slot(val ordinal: Long, val at: Long)

/** The last time that has come. */
internal fun latestSlot(times: DigestTimes, now: Long, zone: TimeZone): Slot = slots(times, now, zone).last { it.at <= now }

/** The first time still to come. */
internal fun nextSlot(times: DigestTimes, now: Long, zone: TimeZone): Slot = slots(times, now, zone).first { it.at > now }

/** A time that a change to summer time skips falls an hour later; one that comes twice counts once. */
private fun slots(times: DigestTimes, now: Long, zone: TimeZone): List<Slot> = (-2..2).flatMap { offset ->
    val day = GregorianCalendar(zone, Locale.ROOT).apply {
        timeInMillis = now
        add(Calendar.DAY_OF_MONTH, offset)
    }
    val date = GregorianCalendar(TimeZone.getTimeZone("UTC"), Locale.ROOT).apply {
        clear()
        set(day.get(Calendar.YEAR), day.get(Calendar.MONTH), day.get(Calendar.DAY_OF_MONTH))
    }.timeInMillis / (MINUTES_PER_DAY * MINUTE_MILLIS)
    listOf(times.first, times.second).mapIndexed { index, minutes ->
        val at = (day.clone() as GregorianCalendar).apply {
            set(Calendar.HOUR_OF_DAY, minutes / 60)
            set(Calendar.MINUTE, minutes % 60)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }
        Slot(date * 2 + index, at.timeInMillis)
    }
}

private const val MINUTE_MILLIS = 60_000L

/**
 * One collected notification as the phone's own screen shows it; the text is in memory only. [waiting] is true until a
 * digest has been posted with it. [id] opens the source app through [Attention.appOf].
 */
class DigestItem(
    val id: String,
    val postedAt: Long,
    val title: String?,
    val lines: List<String>,
    val waiting: Boolean,
    val onScreen: Boolean,
    /** The owner saved a task from this text. */
    val taskMade: Boolean = false,
    /** A keyed fingerprint of the title and the lines as read, for [Attention.noteTaskMade]. Never logged or stored. */
    val revision: String = "",
)

/** What was collected from one app and channel, newest first. */
class DigestGroup(val packageName: String, val channelId: String?, val channelName: String?, val items: List<DigestItem>)

enum class HistoryState {
    OFF,
    ON,

    /** On, but the store cannot be read now. */
    UNAVAILABLE,
}

/** The state of the history and the digest. Times are epoch millis, 0 for never. */
class DigestStatus(
    val supported: Boolean,
    val accessGranted: Boolean,
    /** Whether the listener is there, as the counting knows it. */
    val listener: Status,
    val history: HistoryState,
    val lastEventAt: Long,
    val lastDigestAt: Long,
    /** Collected and not yet in a posted digest. */
    val waiting: Int,
    /** Today's time without coverage. */
    val gaps: List<Gap>,
    /** The owner paused all rules: nothing is collected for a digest. */
    val rulesPaused: Boolean,
    /** The rules could never be read again and are gone, and the history was turned off; until the owner has seen it. */
    val rulesLost: Boolean,
    /** A bound was reached: something was not stored. */
    val full: Boolean,
    val storeProblem: Boolean,
    val times: DigestTimes,
)

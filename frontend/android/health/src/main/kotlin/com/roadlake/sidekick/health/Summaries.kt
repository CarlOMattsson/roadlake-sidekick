package com.roadlake.sidekick.health

import com.roadlake.sidekick.companion.IsoInstant
import java.util.TimeZone
import kotlin.math.roundToLong

private const val MINUTE_MILLIS = 60_000L
private const val HOUR_MILLIS = 60 * MINUTE_MILLIS

/** [rows] that can be stored, and the days [present] at the source: those, and the days with a value that cannot be. */
internal class Read(val rows: List<HealthDay>, val present: Set<String>)

/**
 * The daily summaries of [days] (ascending) from [records], read at [now]. A day with nothing recorded has no summary,
 * never a zero.
 *
 * Several sources are not counted twice: steps, distance and movement minutes are Health Connect's own sums, which keep
 * the app the owner has put first where records overlap. Sleep, resting heart rate and HRV take one app's records.
 */
internal class Summaries(private val records: HealthRecords, private val zone: TimeZone, private val now: Long) {
    private val today = Days.of(now, zone)

    suspend fun read(category: HealthCategory, days: List<String>, granted: Set<String>): Read {
        val found = summaries(category, days, granted)
        return Read(found.filter { category.takes(it) }, found.map { it.day }.toSet())
    }

    private suspend fun summaries(category: HealthCategory, days: List<String>, granted: Set<String>): List<HealthDay> {
        if (days.isEmpty()) return emptyList()
        val first = Days.at(days.first(), zone)
        return when (category) {
            HealthCategory.SLEEP -> sleep(days, records.sleep(Range(first - LOOK_BACK_MILLIS, now)))

            HealthCategory.STEPS -> sums(category, days, Metric.STEPS, HealthBasis.TOTAL) { it }

            HealthCategory.DISTANCE -> sums(category, days, Metric.DISTANCE_METRES, HealthBasis.TOTAL) { it }

            HealthCategory.ACTIVE_MINUTES -> activeMinutes(days, granted)

            HealthCategory.EXERCISE -> exercise(days, records.workouts(Range(first - LOOK_BACK_MILLIS, now)))

            HealthCategory.RESTING_HEART_RATE -> {
                val samples = records.restingHeartRate(Range(first, now))
                days.mapNotNull { day ->
                    val mine = mainApp(samples.filter { it.at >= Days.at(day, zone) && it.at < Days.at(Days.plus(day, 1), zone) })
                    mine?.let { row(category, day, mine.map { it.value }.average().roundToLong(), HealthBasis.RECORDED, mine[0].app) }
                }
            }

            HealthCategory.HRV -> {
                val samples = records.heartRateVariability(Range(Days.at(Days.plus(days.first(), -1), zone, NIGHT_FROM_HOUR), now))
                days.mapNotNull { day ->
                    val from = Days.at(Days.plus(day, -1), zone, NIGHT_FROM_HOUR)
                    val to = Days.at(day, zone, NIGHT_TO_HOUR)
                    val mine = mainApp(samples.filter { it.at >= from && it.at < to })
                    mine?.let { row(category, day, median(mine.map { it.value }).roundToLong(), HealthBasis.RMSSD, mine[0].app) }
                }
            }
        }
    }

    private fun row(category: HealthCategory, day: String, value: Long, basis: HealthBasis, source: String) =
        HealthDay(day, value, basis, source, complete = !(category.movement && day == today), readAt = IsoInstant.format(now))

    /** The part of [day] that has passed; null when none of it has. */
    private fun passed(day: String): Range? {
        val from = Days.at(day, zone)
        val to = minOf(Days.at(Days.plus(day, 1), zone), now)
        return if (to > from) Range(from, to) else null
    }

    /** Health Connect's sum and the app it is named after: the only one, or the one with the largest sum of its own. */
    private suspend fun sum(metric: Metric, range: Range): Pair<Double, String>? {
        val total = records.total(metric, range) ?: return null
        val apps = total.apps.sorted()
        // A sum from no named app cannot be stored, but the day is not one without records.
        val app = apps.singleOrNull() ?: apps.maxByOrNull { records.total(metric, range, it)?.value ?: 0.0 }.orEmpty()
        return total.value to app
    }

    private suspend fun sums(
        category: HealthCategory,
        days: List<String>,
        metric: Metric,
        basis: HealthBasis,
        unit: (Double) -> Double,
    ): List<HealthDay> = days.mapNotNull { day ->
        val (value, app) = passed(day)?.let { sum(metric, it) } ?: return@mapNotNull null
        row(category, day, unit(value).roundToLong(), basis, app)
    }

    /** Activity intensity where a day has it, else the length of the recorded exercise; the basis says which. */
    private suspend fun activeMinutes(days: List<String>, granted: Set<String>): List<HealthDay> {
        val intensity = records.intensitySupported() && HealthPermissions.INTENSITY in granted
        val exercise = HealthPermissions.EXERCISE in granted
        return days.mapNotNull { day ->
            val range = passed(day) ?: return@mapNotNull null
            var basis = HealthBasis.ACTIVITY_INTENSITY
            var found = if (intensity) sum(Metric.INTENSITY_MILLIS, range) else null
            if (found == null && exercise) {
                basis = HealthBasis.EXERCISE_SESSIONS
                found = sum(Metric.EXERCISE_MILLIS, range)
            }
            val (millis, app) = found ?: return@mapNotNull null
            row(HealthCategory.ACTIVE_MINUTES, day, minutes(millis), basis, app)
        }
    }

    /**
     * Minutes are Health Connect's sum for the day. Sessions that overlap, as two apps recording one walk do, are one
     * session. A session over midnight is in both days.
     */
    private suspend fun exercise(days: List<String>, workouts: List<Workout>): List<HealthDay> = days.mapNotNull { day ->
        val range = passed(day) ?: return@mapNotNull null
        val sessions = clusters(workouts.filter { it.start < range.to && it.end > range.from }, { it.start }, { it.end })
        if (sessions.isEmpty()) return@mapNotNull null
        val (millis, app) = sum(Metric.EXERCISE_MILLIS, range) ?: (0.0 to "")
        val kinds = sessions.map { same -> same.sortedWith(compareBy<Workout> { it.start - it.end }.thenBy { it.app })[0].kind }
        row(HealthCategory.EXERCISE, day, minutes(millis), HealthBasis.SESSIONS, app)
            .copy(sessions = minOf(sessions.size, MAX_SESSIONS), kinds = kinds.distinct().sorted())
    }

    /** One app's sleep: its sessions with less than [WAKE_MILLIS] between them, the wakes left out of [length]. */
    private class Night(val app: String, val start: Long, val end: Long, val length: Long, val stages: List<SleepStage>)

    private fun nights(sessions: List<SleepSession>): List<Night> =
        sessions.filter { it.end > it.start }.groupBy { it.app }.flatMap { (app, mine) ->
            clusters(mine, { it.start }, { it.end + WAKE_MILLIS }).map { parts ->
                val stages = parts.flatMap { part ->
                    part.stages.map { SleepStage(maxOf(it.start, part.start), minOf(it.end, part.end), it.asleep) }
                }
                Night(app, parts.minOf { it.start }, parts.maxOf { it.end }, time(parts.map { it.start to it.end }), stages)
            }
        }

    /**
     * The main sleep of the night that ends on each day. A short sleep that does not touch the night (00 to 06) is a nap
     * and is left out. Sleeps of two apps that overlap are one night, and one app's stands for it.
     */
    private fun sleep(days: List<String>, sessions: List<SleepSession>): List<HealthDay> {
        val nights = nights(sessions)
        return days.mapNotNull { day ->
            val from = Days.at(day, zone)
            val to = Days.at(Days.plus(day, 1), zone)
            val night = Days.at(day, zone, NIGHT_ENDS_HOUR)
            val candidates = nights.filter { it.end >= from && it.end < to && (it.length >= NAP_BELOW_MILLIS || it.start < night) }
            val main = clusters(candidates, { it.start }, { it.end })
                .maxByOrNull { cluster -> cluster.maxOf { it.end } - cluster.minOf { it.start } } ?: return@mapNotNull null
            val longest = main.maxOf { it.length }
            val ordered = main.sortedBy { it.app }
            // Stages say more than a longer sleep without them, unless they cover less than half as much.
            val staged = ordered.filter { it.length * 2 >= longest }
                .mapNotNull { one -> asleep(one)?.let { one to it } }
                .maxByOrNull { it.second }
            val chosen = staged?.first ?: ordered.maxByOrNull { it.length } ?: return@mapNotNull null
            val basis = if (staged == null) HealthBasis.SESSION else HealthBasis.TIME_ASLEEP
            row(HealthCategory.SLEEP, day, minutes((staged?.second ?: chosen.length).toDouble()), basis, chosen.app)
        }
    }

    /** The time asleep, or null when the stages do not say enough: they must cover four fifths of the sleep. */
    private fun asleep(night: Night): Long? {
        val known = night.stages.filter { it.asleep != null && it.end > it.start }
        if (time(known.map { it.start to it.end }) * 5 < night.length * 4) return null
        return time(known.filter { it.asleep == true }.map { it.start to it.end }).takeIf { it > 0 }
    }

    /** The time the intervals cover, counting an overlap once. */
    private fun time(intervals: List<Pair<Long, Long>>): Long = clusters(intervals, { it.first }, { it.second })
        .sumOf { cluster -> cluster.maxOf { it.second } - cluster.minOf { it.first } }

    private companion object {
        /** A session that ends on a day may have begun this long before it. */
        const val LOOK_BACK_MILLIS = 36 * HOUR_MILLIS
        const val MAX_SESSIONS = 50
        const val NAP_BELOW_MILLIS = 3 * HOUR_MILLIS
        const val NIGHT_ENDS_HOUR = 6

        /** A wake shorter than this does not end a night that one app recorded as two sessions. */
        const val WAKE_MILLIS = HOUR_MILLIS

        /** HRV of a night: from 18 the evening before to noon. */
        const val NIGHT_FROM_HOUR = 18
        const val NIGHT_TO_HOUR = 12

        fun minutes(millis: Double): Long = (millis / MINUTE_MILLIS).roundToLong()

        /** The records of the app that has most of them (the first by name of equals), or null when there are none. */
        fun mainApp(samples: List<Sample>): List<Sample>? = samples.groupBy { it.app }.entries
            .sortedWith(compareByDescending<Map.Entry<String, List<Sample>>> { it.value.size }.thenBy { it.key })
            .firstOrNull()?.value

        fun median(values: List<Double>): Double {
            val sorted = values.sorted()
            val middle = sorted.size / 2
            return if (sorted.size % 2 == 1) sorted[middle] else (sorted[middle - 1] + sorted[middle]) / 2
        }

        /** Groups of intervals that overlap one another. */
        fun <T> clusters(items: List<T>, start: (T) -> Long, end: (T) -> Long): List<List<T>> {
            val groups = ArrayList<MutableList<T>>()
            var until = Long.MIN_VALUE
            for (item in items.sortedBy(start)) {
                if (start(item) >= until) groups.add(mutableListOf(item)) else groups.last().add(item)
                until = maxOf(until, end(item))
            }
            return groups
        }
    }
}

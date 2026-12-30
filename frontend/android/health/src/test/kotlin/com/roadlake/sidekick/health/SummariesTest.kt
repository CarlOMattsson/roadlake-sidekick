package com.roadlake.sidekick.health

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SummariesTest {
    private val records = FakeRecords()
    private val day = "2026-03-10"

    private fun read(category: HealthCategory, vararg days: String, now: Long = at("2026-03-12", 12), intensity: Boolean = true) =
        runBlocking {
            records.intensity = intensity
            Summaries(records, STOCKHOLM, now).read(category, days.toList().ifEmpty { listOf(day) }, records.granted).rows
        }

    private fun sleep(from: Long, to: Long, app: String = WATCH, stages: List<SleepStage> = emptyList()) =
        records.sleeps.add(SleepSession(from, to, app, stages))

    @Test
    fun `sleep belongs to the day of waking and a nap is left out`() {
        sleep(at("2026-03-09", 23), at(day, 6, 30))
        sleep(at(day, 14), at(day, 15, 30))
        val rows = read(HealthCategory.SLEEP, "2026-03-09", day)
        assertEquals(listOf(day), rows.map { it.day })
        assertEquals(450L, rows[0].value)
        assertEquals(HealthBasis.SESSION, rows[0].basis)
        assertTrue(rows[0].complete)
    }

    @Test
    fun `a night recorded in two parts with a short wake is one night`() {
        sleep(at("2026-03-09", 22), at("2026-03-09", 23, 30))
        sleep(at(day, 0), at(day, 3))
        sleep(at(day, 3, 30), at(day, 7))
        sleep(at(day, 9), at(day, 9, 30))
        val row = read(HealthCategory.SLEEP).single()
        assertEquals(90L + 180L + 210L, row.value)
        assertEquals(HealthBasis.SESSION, row.basis)
    }

    @Test
    fun `a session with stages gives the time asleep`() {
        val from = at("2026-03-09", 23)
        val to = at(day, 7)
        val awake = at(day, 3)
        sleep(
            from,
            to,
            stages = listOf(
                SleepStage(from, awake, true),
                SleepStage(awake, awake + 3_600_000, false),
                SleepStage(awake + 3_600_000, to, true),
            ),
        )
        val row = read(HealthCategory.SLEEP).single()
        assertEquals(420L, row.value)
        assertEquals(HealthBasis.TIME_ASLEEP, row.basis)
    }

    @Test
    fun `two apps recording one night give one night from one app`() {
        sleep(at("2026-03-09", 22, 30), at(day, 6, 30), PHONE)
        val from = at("2026-03-09", 23)
        val to = at(day, 6)
        sleep(from, to, WATCH, listOf(SleepStage(from, to, true)))
        val row = read(HealthCategory.SLEEP).single()
        assertEquals(420L, row.value)
        assertEquals(WATCH, row.source)
    }

    @Test
    fun `a night over the change to summer time counts the hours that passed`() {
        sleep(at("2026-03-28", 23), at("2026-03-29", 7))
        assertEquals(420L, read(HealthCategory.SLEEP, "2026-03-29", now = at("2026-03-30", 12)).single().value)
        sleep(at("2026-10-24", 23), at("2026-10-25", 7))
        assertEquals(540L, read(HealthCategory.SLEEP, "2026-10-25", now = at("2026-10-26", 12)).single().value)
    }

    @Test
    fun `a day without records is absent, not zero, and today's movement is not finished`() {
        records.day(Metric.STEPS, day, 4200.0, PHONE to 4200.0)
        records.day(Metric.STEPS, "2026-03-11", 0.0, PHONE to 0.0)
        records.day(Metric.STEPS, "2026-03-12", 900.0, PHONE to 900.0)
        val rows = read(HealthCategory.STEPS, day, "2026-03-11", "2026-03-12")
        assertEquals(listOf(day, "2026-03-12"), rows.map { it.day })
        assertEquals(listOf(true, false), rows.map { it.complete })
    }

    @Test
    fun `steps from two apps are Health Connect's sum, named after the app with the most`() {
        records.day(Metric.STEPS, day, 9000.0, PHONE to 5000.0, WATCH to 8800.0)
        val row = read(HealthCategory.STEPS).single()
        assertEquals(9000L, row.value)
        assertEquals(WATCH, row.source)
        assertEquals(HealthBasis.TOTAL, row.basis)
    }

    @Test
    fun `active minutes come from activity intensity, else from exercise`() {
        records.day(Metric.INTENSITY_MILLIS, day, 40 * 60_000.0, WATCH to 1.0)
        records.day(Metric.EXERCISE_MILLIS, day, 25 * 60_000.0, WATCH to 1.0)
        records.day(Metric.EXERCISE_MILLIS, "2026-03-11", 30 * 60_000.0, WATCH to 1.0)
        val rows = read(HealthCategory.ACTIVE_MINUTES, day, "2026-03-11")
        assertEquals(listOf(40L, 30L), rows.map { it.value })
        assertEquals(listOf(HealthBasis.ACTIVITY_INTENSITY, HealthBasis.EXERCISE_SESSIONS), rows.map { it.basis })
        assertEquals(25L, read(HealthCategory.ACTIVE_MINUTES, intensity = false).single().value)
    }

    @Test
    fun `overlapping workouts are one session and one over midnight is in both days`() {
        records.workouts.add(Workout(at(day, 18), at(day, 19), WATCH, ExerciseKind.WALK))
        records.workouts.add(Workout(at(day, 18, 10), at(day, 18, 50), PHONE, ExerciseKind.OTHER))
        records.workouts.add(Workout(at(day, 23, 30), at("2026-03-11", 0, 30), WATCH, ExerciseKind.RUN))
        records.day(Metric.EXERCISE_MILLIS, day, 90 * 60_000.0, WATCH to 1.0)
        records.day(Metric.EXERCISE_MILLIS, "2026-03-11", 30 * 60_000.0, WATCH to 1.0)
        val rows = read(HealthCategory.EXERCISE, day, "2026-03-11")
        assertEquals(listOf(2, 1), rows.map { it.sessions })
        assertEquals(listOf(ExerciseKind.WALK, ExerciseKind.RUN), rows[0].kinds)
        assertEquals(listOf(90L, 30L), rows.map { it.value })
    }

    @Test
    fun `resting heart rate is one app's mean and HRV one app's median of the night`() {
        records.heart.add(Sample(at(day, 4), 52.0, WATCH))
        records.heart.add(Sample(at(day, 5), 56.0, WATCH))
        records.heart.add(Sample(at(day, 6), 70.0, PHONE))
        records.variability.add(Sample(at("2026-03-09", 17), 200.0, WATCH))
        records.variability.add(Sample(at("2026-03-09", 23), 30.0, WATCH))
        records.variability.add(Sample(at(day, 2), 40.0, WATCH))
        records.variability.add(Sample(at(day, 4), 90.0, WATCH))
        assertEquals(54L, read(HealthCategory.RESTING_HEART_RATE).single().value)
        assertEquals(40L, read(HealthCategory.HRV).single().value)
    }

    @Test
    fun `a value outside what a day can hold, or without an app's name, is left out`() {
        records.day(Metric.STEPS, day, 500_000.0, PHONE to 1.0)
        records.day(Metric.DISTANCE_METRES, day, 1200.0, "" to 1.0)
        records.heart.add(Sample(at(day, 4), 5.0, WATCH))
        assertTrue(read(HealthCategory.STEPS).isEmpty())
        assertTrue(read(HealthCategory.DISTANCE).isEmpty())
        assertTrue(read(HealthCategory.RESTING_HEART_RATE).isEmpty())
    }
}

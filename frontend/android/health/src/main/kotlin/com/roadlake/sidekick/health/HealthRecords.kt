package com.roadlake.sidekick.health

/** Health Connect on this phone. */
enum class HealthAvailability(val wire: String) {
    AVAILABLE("available"),
    MISSING("missing"),
    NEEDS_UPDATE("needs_update"),
    OLD_ANDROID("old_android"),
}

/** Epoch millis, from inclusive to exclusive. */
internal class Range(val from: Long, val to: Long)

/** The sums Health Connect adds up itself, by the owner's priority among the apps, so that two sources count once. */
internal enum class Metric { STEPS, DISTANCE_METRES, INTENSITY_MILLIS, EXERCISE_MILLIS }

/** A sum and the apps whose records are in it. */
internal class Total(val value: Double, val apps: Set<String>)

/** [asleep] is null for a stage that says neither. */
internal class SleepStage(val start: Long, val end: Long, val asleep: Boolean?)

internal class SleepSession(val start: Long, val end: Long, val app: String, val stages: List<SleepStage> = emptyList())

internal class Workout(val start: Long, val end: Long, val app: String, val kind: ExerciseKind)

internal class Sample(val at: Long, val value: Double, val app: String)

/**
 * The narrow window on Health Connect. What it returns stays in this module and in memory: no record ids, titles, notes
 * or routes are taken at all. Every read may throw; what it throws is not logged.
 */
internal interface HealthRecords {
    fun availability(): HealthAvailability

    /** Whether this phone has activity intensity. */
    fun intensitySupported(): Boolean

    /** Android's permissions the app holds now; the owner can take one back at any time. */
    suspend fun granted(): Set<String>

    /** Null when nothing is recorded. [app] limits the sum to one app's records. */
    suspend fun total(metric: Metric, range: Range, app: String? = null): Total?

    suspend fun sleep(range: Range): List<SleepSession>

    suspend fun workouts(range: Range): List<Workout>

    suspend fun restingHeartRate(range: Range): List<Sample>

    suspend fun heartRateVariability(range: Range): List<Sample>
}

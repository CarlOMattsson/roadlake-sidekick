package com.roadlake.sidekick.health

/** What a value means, a closed set. */
enum class HealthBasis(val wire: String) {
    /** Sleep: the determined time asleep, or the length of the recorded session. */
    TIME_ASLEEP("time_asleep"),
    SESSION("session"),

    /** Steps and distance. */
    TOTAL("total"),

    /** Active minutes: activity intensity, or the length of the recorded exercise. */
    ACTIVITY_INTENSITY("activity_intensity"),
    EXERCISE_SESSIONS("exercise_sessions"),

    /** Exercise: the total minutes of the sessions. */
    SESSIONS("sessions"),

    /** Resting heart rate. */
    RECORDED("recorded"),

    /** Heart rate variability. */
    RMSSD("rmssd"),
}

/** The kinds of exercise that are told apart, in the order they are listed. */
enum class ExerciseKind(val wire: String) {
    WALK("walk"),
    RUN("run"),
    CYCLE("cycle"),
    STRENGTH("strength"),
    SWIM("swim"),
    OTHER("other"),
}

/**
 * One category's summary of one day: all that leaves the reader (ADR-018 section 2). [day] is `yyyy-MM-dd` in the
 * owner's zone, for sleep the day of waking. [value] is minutes, steps, metres, beats per minute or milliseconds.
 * There is no time of day, stage, record id, route, title or note, and no row for a day without a value.
 */
data class HealthDay(
    val day: String,
    val value: Long,
    val basis: HealthBasis,
    /** The package of the app the value comes from. */
    val source: String,
    /** False for movement on a day that was not over when it was read. */
    val complete: Boolean,
    /** When the phone read it, ISO 8601. */
    val readAt: String,
    val sessions: Int? = null,
    val kinds: List<ExerciseKind>? = null,
) {
    // A data class prints its fields; a value must not reach a log or a crash report through a message.
    override fun toString(): String = "HealthDay"
}

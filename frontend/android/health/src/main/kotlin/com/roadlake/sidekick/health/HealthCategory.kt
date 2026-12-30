package com.roadlake.sidekick.health

/** The categories the phone reads, a closed set (ADR-018 section 1), by their names towards the server and the page. */
enum class HealthCategory(val wire: String, private val values: LongRange) {
    SLEEP("sleep", 1L..1440),
    STEPS("steps", 1L..200_000),
    DISTANCE("distance", 1L..1_000_000),
    ACTIVE_MINUTES("active_minutes", 1L..1440),
    EXERCISE("exercise", 1L..1440),
    RESTING_HEART_RATE("resting_heart_rate", 20L..250),
    HRV("hrv", 1L..500),
    ;

    /**
     * Whether [row] can be stored: a value within what a day can hold (never zero) from a named app. A day that cannot
     * is absent, and does not make the server refuse the other days sent with it.
     */
    fun takes(row: HealthDay): Boolean = row.value in values && row.source.length <= MAX_SOURCE && SOURCE.matches(row.source)

    /** Movement during the day: the figure for today is not finished. */
    val movement: Boolean get() = this == STEPS || this == DISTANCE || this == ACTIVE_MINUTES || this == EXERCISE

    /** Android's permissions this category reads with; [intensity] says whether the phone has activity intensity. */
    fun permissions(intensity: Boolean): Set<String> = when (this) {
        SLEEP -> setOf(HealthPermissions.SLEEP)

        STEPS -> setOf(HealthPermissions.STEPS)

        DISTANCE -> setOf(HealthPermissions.DISTANCE)

        ACTIVE_MINUTES -> if (intensity) {
            setOf(
                HealthPermissions.INTENSITY,
                HealthPermissions.EXERCISE,
            )
        } else {
            setOf(HealthPermissions.EXERCISE)
        }

        EXERCISE -> setOf(HealthPermissions.EXERCISE)

        RESTING_HEART_RATE -> setOf(HealthPermissions.RESTING_HEART_RATE)

        HRV -> setOf(HealthPermissions.HRV)
    }

    /** The permission a value of [basis] was read with. */
    internal fun needs(basis: HealthBasis): String =
        if (basis == HealthBasis.ACTIVITY_INTENSITY) HealthPermissions.INTENSITY else permissions(intensity = false).single()

    /** Whether [granted] is enough to read. Active minutes can do with either of its two permissions. */
    fun isAllowed(granted: Set<String>, intensity: Boolean): Boolean = permissions(intensity).any { it in granted }

    companion object {
        /** The storage consent of the check-ins, which has nothing to read on the phone. */
        const val CHECK_INS = "check_ins"

        fun of(wire: String?): HealthCategory? = entries.firstOrNull { it.wire == wire }

        /** Letting Claude read a group; the server keeps these, the phone only passes them on. */
        private val CLAUDE = setOf("claude_measured", "claude_own_answers")

        /** Whether [wire] names something the owner can agree to store. */
        fun storable(wire: String?): Boolean = wire == CHECK_INS || of(wire) != null

        /** Whether [wire] names a consent. */
        fun purpose(wire: String?): Boolean = storable(wire) || wire in CLAUDE

        private const val MAX_SOURCE = 150
        private val SOURCE = Regex("[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z0-9_]+)+")
    }
}

/** The names of Android's read permissions, the same as in the manifest. */
internal object HealthPermissions {
    private const val PREFIX = "android.permission.health."
    const val SLEEP = PREFIX + "READ_SLEEP"
    const val STEPS = PREFIX + "READ_STEPS"
    const val DISTANCE = PREFIX + "READ_DISTANCE"
    const val EXERCISE = PREFIX + "READ_EXERCISE"
    const val INTENSITY = PREFIX + "READ_ACTIVITY_INTENSITY"
    const val RESTING_HEART_RATE = PREFIX + "READ_RESTING_HEART_RATE"
    const val HRV = PREFIX + "READ_HEART_RATE_VARIABILITY"
}

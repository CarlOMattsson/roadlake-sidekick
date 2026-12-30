package com.roadlake.sidekick.attention

import android.annotation.SuppressLint
import android.content.SharedPreferences

/** What the history and the digest keep apart from the sealed files: the consent, times and numbers, never a text. */
internal interface HistorySettings {
    /** The owner's consent to keeping text; off until turned on. */
    val on: Boolean

    /** False when it could not be written: then it may not hold after a restart. */
    fun turn(on: Boolean): Boolean

    /** The rules were lost, and their protection with them; until the owner has seen it. */
    val rulesLost: Boolean

    /**
     * Takes the consent back, asks for the deletion of what was kept and notes why, all or nothing. It takes no lock, since
     * the rules can be found lost from under any. False when it could not be written.
     */
    fun loseRules(): Boolean

    fun rulesLostSeen(): Boolean

    /** A deletion was asked for and is not proven done. */
    var eraseDue: Boolean

    /** Nothing posted before this is stored. */
    var since: Long

    /** Access was off: [since] starts again at the next connection. */
    var accessLost: Boolean
    val times: DigestTimes

    /** False when they could not be written: then the earlier ones hold. */
    fun choose(times: DigestTimes): Boolean

    /** No digest time before this one is due. */
    var slotsFrom: Long

    /** The latest digest time that has been dealt with ([Slot.ordinal]). */
    var doneSlot: Long
    var snoozedUntil: Long
    var lastDigestAt: Long
    var lastEventAt: Long
}

/** commit() where it must hold if the process dies right after; apply() for the note of the last event. */
@SuppressLint("ApplySharedPref")
internal class PreferencesHistorySettings(private val preferences: SharedPreferences) : HistorySettings {
    override val on: Boolean get() = preferences.getBoolean("history_on", false)

    override fun turn(on: Boolean): Boolean = preferences.edit().putBoolean("history_on", on).commit()

    override val rulesLost: Boolean get() = preferences.getBoolean("rules_lost", false)

    override fun loseRules(): Boolean = preferences.edit()
        .putBoolean("history_on", false)
        .putBoolean("history_erase_due", true)
        .putBoolean("rules_lost", true)
        .commit()

    override fun rulesLostSeen(): Boolean = preferences.edit().putBoolean("rules_lost", false).commit()

    override var eraseDue: Boolean
        get() = preferences.getBoolean("history_erase_due", false)
        set(value) {
            preferences.edit().putBoolean("history_erase_due", value).commit()
        }

    override var since: Long
        get() = preferences.getLong("history_since", 0)
        set(value) = put("history_since", value)

    override var accessLost: Boolean
        get() = preferences.getBoolean("history_access_lost", false)
        set(value) {
            preferences.edit().putBoolean("history_access_lost", value).commit()
        }

    override val times: DigestTimes
        get() {
            val defaults = DigestTimes()
            return runCatching {
                DigestTimes(preferences.getInt("digest_first", defaults.first), preferences.getInt("digest_second", defaults.second))
            }.getOrDefault(defaults)
        }

    override fun choose(times: DigestTimes): Boolean {
        val before = this.times
        if (put(times)) return true
        // commit() leaves what it could not write in memory.
        put(before)
        return false
    }

    private fun put(times: DigestTimes): Boolean =
        preferences.edit().putInt("digest_first", times.first).putInt("digest_second", times.second).commit()

    override var slotsFrom: Long
        get() = preferences.getLong("digest_slots_from", 0)
        set(value) = put("digest_slots_from", value)

    override var doneSlot: Long
        get() = preferences.getLong("digest_done_slot", 0)
        set(value) = put("digest_done_slot", value)

    override var snoozedUntil: Long
        get() = preferences.getLong("digest_snoozed_until", 0)
        set(value) = put("digest_snoozed_until", value)

    override var lastDigestAt: Long
        get() = preferences.getLong("digest_last_at", 0)
        set(value) = put("digest_last_at", value)

    override var lastEventAt: Long
        get() = preferences.getLong("last_event_at", 0)
        set(value) = preferences.edit().putLong("last_event_at", value).apply()

    private fun put(name: String, value: Long) {
        preferences.edit().putLong(name, value).commit()
    }
}

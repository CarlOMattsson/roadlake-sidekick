package com.roadlake.sidekick.attention

import java.util.TimeZone
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import kotlin.math.abs

private const val DAY_MILLIS = 86_400_000L

/** The local day of a moment, as days since 1970. */
internal fun epochDay(millis: Long, zone: TimeZone): Long = Math.floorDiv(millis + zone.getOffset(millis), DAY_MILLIS)

/**
 * The counting rules over a [LedgerState]: one notification is received once, an update or the snapshot after a reconnect
 * adds nothing, a new sound or vibration is one more interruption, and a protected notification is one number without an
 * app, of which nothing else is kept. A conversation and a group summary are counted under their app, without the
 * channel: an app may name one after a person. It acts on nothing outside itself.
 */
internal class Ledger(val state: LedgerState, private val protection: Protection, private val zone: () -> TimeZone) {
    private val mac = Mac.getInstance(HMAC).apply { init(SecretKeySpec(state.salt.toByteArray(Charsets.UTF_8), HMAC)) }

    /** Protected notifications on screen. In memory only: nothing about them is stored. */
    private val protectedKeys = LinkedHashSet<String>()

    /** When each group last sounded, so that a child and its summary sounding together count once. */
    private val groupAlerts = LinkedHashMap<String, Long>()

    /** Connected in this process: only then are events counted. */
    var live = false
        private set

    /** [resumedAt]: when the owner last started the counting again; 0 when it was never stopped. */
    fun connected(snapshot: List<Observed>, now: Long, resumedAt: Long) {
        // A snapshot while live holds nothing but what the events report too, so it is counted as they are. What arrived
        // while the owner had stopped the counting, or while access was off, is not counted, also not afterwards.
        var countFrom = maxOf(state.since ?: now, resumedAt)
        var alertsFrom = resumedAt
        if (state.since == null) {
            state.since = now
        } else if (!live) {
            countFrom = now
            val open = state.openGap ?: if (state.connected) Gap(state.aliveAt, null, GapReason.RESTART) else null
            if (open != null) {
                if (open.reason == GapReason.ACCESS_OFF) {
                    alertsFrom = now
                } else {
                    countFrom = maxOf(open.from, resumedAt)
                }
                close(open, now)
            }
        }
        live = true
        state.connected = true
        state.openGap = null
        state.aliveAt = now
        // Summaries last: a sound that a group made once is then counted under the channel of its message.
        snapshot.sortedBy { it.groupSummary }.forEach { observe(it, countFrom, alertsFrom) }
        val present = snapshot.mapTo(HashSet()) { hash(it.key) }
        state.active.keys.retainAll(present)
        protectedKeys.retainAll(present)
    }

    fun posted(notification: Observed, now: Long) {
        if (!live) return
        state.aliveAt = now
        observe(notification, state.since ?: now)
    }

    /** True when something was counted: Android sends rankings often, and most of them change nothing. */
    fun ranked(alerts: Map<String, Long>, now: Long): Boolean {
        if (!live) return false
        state.aliveAt = now
        var changed = false
        for ((key, alertedAt) in alerts) {
            val hashed = hash(key)
            if (hashed in protectedKeys) continue
            val active = state.active[hashed] ?: continue
            if (alert(active, alertedAt)) changed = true
        }
        return changed
    }

    /** True when a counted notification left the screen. */
    fun removed(key: String, clicked: Boolean, now: Long): Boolean {
        if (!live) return false
        state.aliveAt = now
        val hashed = hash(key)
        // Counted before it became protected: the tap is on the protected one, of which nothing is kept.
        val protected = protectedKeys.remove(hashed)
        val active = state.active.remove(hashed) ?: return false
        if (clicked && !protected && !active.summary) tally(now, active.source)?.let { it.opened++ }
        return true
    }

    fun disconnected(reason: GapReason, now: Long) {
        if (!state.connected) return
        state.connected = false
        // Not live: connected in the file only, so nothing has been seen since its last sign of life.
        state.openGap = Gap(if (live) now else state.aliveAt, null, reason)
        live = false
    }

    /** Stop collecting: the time from here (or from the last sign of life) is not covered. */
    fun paused(now: Long) {
        if (state.since == null) return
        val from = state.openGap?.from ?: if (live) now else state.aliveAt
        state.openGap = Gap(from, null, GapReason.PAUSED)
        state.connected = false
        live = false
    }

    /** Access drawn back without a word from Android: coverage ended at the last sign of life. */
    fun accessOff() {
        val open = state.openGap
        if (state.connected) {
            state.openGap = Gap(state.aliveAt, null, GapReason.ACCESS_OFF)
            state.connected = false
            live = false
        } else if (open != null && open.reason != GapReason.ACCESS_OFF) {
            state.openGap = open.copy(reason = GapReason.ACCESS_OFF)
        }
    }

    fun alive(now: Long) {
        if (live) state.aliveAt = now
    }

    fun hash(value: String): String = mac.doFinal(value.toByteArray(Charsets.UTF_8))
        .take(HASH_BYTES)
        .joinToString("") { "%02x".format(it) }

    private fun close(open: Gap, now: Long) {
        if (now - open.from < MIN_GAP) return
        state.gaps.add(open.copy(to = now))
        while (state.gaps.size > Bounds.GAPS) state.gaps.removeAt(0)
    }

    /**
     * [countFrom]: a notification posted before this moment was there already and is not counted as received.
     * [alertsFrom]: a sound or vibration before this moment is remembered and not counted.
     */
    private fun observe(notification: Observed, countFrom: Long, alertsFrom: Long = 0) {
        if (notification.otherProfile || notification.packageName.startsWith(OWN_PACKAGE)) return
        if (state.since == null) return
        val key = hash(notification.key)
        val check = protection.check(notification)
        if (check is Check.Protected) {
            val fresh = protectedKeys.add(key)
            trim(protectedKeys.iterator(), protectedKeys.size - Bounds.ACTIVE)
            if (fresh && key !in state.active && notification.postedAt >= countFrom) day(notification.postedAt).protected++
            return
        }
        protectedKeys.remove(key)
        var active = state.active[key]
        val source = sourceFor(notification, (check as Check.Clear).text) ?: return
        if (active == null) {
            val group = notification.groupKey?.let { hash(it) }
            active = Active(source, 0, group, notification.groupSummary)
            state.active[key] = active
            trim(state.active.keys.iterator(), state.active.size - Bounds.ACTIVE)
            if (notification.postedAt >= countFrom && !notification.groupSummary) {
                tally(notification.postedAt, source)?.let { it.received++ }
            }
        }
        if (notification.alertedAt < alertsFrom) {
            active.alertedAt = maxOf(active.alertedAt, notification.alertedAt)
        } else {
            alert(active, notification.alertedAt)
        }
    }

    /** True when this is an alert not seen before. */
    private fun alert(active: Active, alertedAt: Long): Boolean {
        val since = state.since ?: return false
        if (alertedAt <= active.alertedAt || alertedAt < since) return false
        active.alertedAt = alertedAt
        active.group?.let { group ->
            val previous = groupAlerts.put(group, alertedAt)
            trim(groupAlerts.keys.iterator(), groupAlerts.size - Bounds.ACTIVE)
            if (previous != null && abs(alertedAt - previous) < SAME_ALERT) return true
        }
        tally(alertedAt, active.source)?.let { it.interruptions++ }
        return true
    }

    /**
     * True when the notification's channel is personal, which is then remembered: a later notification there may have
     * none of the signs. Never asked about a protected notification.
     */
    private fun notePersonal(notification: Observed, text: NotificationText): Boolean {
        val app = notification.packageName
        val channels = listOfNotNull(notification.channelId, notification.parentChannelId, notification.postedChannelId).distinct()
        val personal = notification.conversation || notification.messagingStyle || notification.shortcut ||
            notification.parentChannelId != null || notification.category == CATEGORY_MESSAGE ||
            ChannelNames.personal(channels, notification.channelName, text.names) ||
            channels.any { channelMark(app, it) in state.personal }
        if (personal) channels.forEach { markPersonal(app, it) }
        return personal
    }

    /** The source a notification is counted under, or null when the store is full. */
    private fun sourceFor(notification: Observed, text: NotificationText): SourceKey? {
        val personal = notePersonal(notification, text)
        // A group summary has none of the signs of the messages it sums up, and those may be protected: never a channel.
        // Past the bound a personal channel cannot be remembered, so no further channel is kept either.
        val keep = !personal && !notification.groupSummary && state.personal.size < Bounds.PERSONAL_CHANNELS
        val key = SourceKey(notification.packageName, notification.channelId?.takeIf { keep }?.take(MAX_CHANNEL_ID))
        val info = state.sources[key] ?: run {
            if (state.sources.size >= Bounds.SOURCES) {
                state.full = true
                return null
            }
            SourceInfo().also { state.sources[key] = it }
        }
        if (key.channelId != null) notification.channelName?.let { info.channelName = it.take(MAX_CHANNEL_NAME) }
        info.conversation = info.conversation || personal
        info.timeBound = info.timeBound || notification.category in TIME_BOUND
        return key
    }

    private fun channelMark(packageName: String, channelId: String): String = hash("channel|$packageName|${channelId.take(MAX_CHANNEL_ID)}")

    /** Remembers the channel as personal and takes away what was kept under its name or id. */
    private fun markPersonal(packageName: String, channelId: String) {
        if (state.personal.size < Bounds.PERSONAL_CHANNELS) state.personal.add(channelMark(packageName, channelId))
        state.fold(SourceKey(packageName, channelId.take(MAX_CHANNEL_ID)), conversation = true)
    }

    private fun day(millis: Long): Day = state.days.getOrPut(epochDay(millis, zone())) { Day() }

    /** The counters of one source on one day, or null when the store is full. */
    private fun tally(millis: Long, source: SourceKey): Tally? {
        val rows = day(millis).rows
        rows[source]?.let { return it }
        if (state.days.values.sumOf { it.rows.size } >= Bounds.ROWS) {
            state.full = true
            return null
        }
        return Tally().also { rows[source] = it }
    }

    private fun <T> trim(oldest: MutableIterator<T>, excess: Int) {
        repeat(excess) {
            oldest.next()
            oldest.remove()
        }
    }

    private companion object {
        const val HMAC = "HmacSHA256"
        const val HASH_BYTES = 16
        const val OWN_PACKAGE = "com.roadlake.sidekick"
        const val CATEGORY_MESSAGE = "msg"
        const val MIN_GAP = 60_000L
        const val SAME_ALERT = 2_000L
        const val MAX_CHANNEL_ID = 200
        const val MAX_CHANNEL_NAME = 80
        val TIME_BOUND = setOf("event", "reminder")
    }
}

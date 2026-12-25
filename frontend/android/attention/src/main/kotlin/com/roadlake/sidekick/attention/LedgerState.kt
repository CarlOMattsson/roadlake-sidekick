package com.roadlake.sidekick.attention

import java.util.TreeMap

internal data class SourceKey(val packageName: String, val channelId: String?)

internal class SourceInfo(var channelName: String? = null, var conversation: Boolean = false, var timeBound: Boolean = false)

internal class Tally(var received: Int = 0, var interruptions: Int = 0, var opened: Int = 0)

internal class Day(var protected: Int = 0, val rows: MutableMap<SourceKey, Tally> = LinkedHashMap())

/** A notification that is on screen and has been counted: what keeps an update or a snapshot from counting it again. */
internal class Active(var source: SourceKey, var alertedAt: Long, val group: String?, val summary: Boolean)

/**
 * Everything that is kept, and only this: counts by day, app and channel, never a text, a title or a sender, and no name or
 * id of a channel known to be personal.
 */
internal class LedgerState(
    /** The local key under which Android's notification keys are hashed. */
    val salt: String,
) {
    /** When collecting began, or null before the first connection. */
    var since: Long? = null

    /** The last moment the listener is known to have been there. */
    var aliveAt: Long = 0
    var connected: Boolean = false
    var openGap: Gap? = null
    val gaps: MutableList<Gap> = ArrayList()
    val sources: MutableMap<SourceKey, SourceInfo> = LinkedHashMap()
    val days: TreeMap<Long, Day> = TreeMap()
    val active: LinkedHashMap<String, Active> = LinkedHashMap()

    /** The channels known to be personal, hashed under [salt]; see [Bounds.PERSONAL_CHANNELS]. */
    val personal: LinkedHashSet<String> = LinkedHashSet()

    /** A bound was reached: something was not counted. */
    var full: Boolean = false

    /** A name that is no longer kept was taken away when the counts were read: they are to be written. In memory only. */
    var cleaned: Boolean = false

    /**
     * For counts written before personal channels were marked: which of their channels named a person cannot be told
     * afterwards, so none of them is kept.
     */
    fun dropChannels() {
        val channels = sources.keys.filter { it.channelId != null }
        channels.forEach { fold(it, conversation = false) }
        cleaned = channels.isNotEmpty()
    }

    /** Moves what is kept under one channel to its app: no count is lost and none counted twice. */
    fun fold(channel: SourceKey, conversation: Boolean) {
        val info = sources.remove(channel) ?: return
        val app = SourceKey(channel.packageName, null)
        val kept = sources.getOrPut(app) { SourceInfo() }
        kept.conversation = kept.conversation || info.conversation || conversation
        kept.timeBound = kept.timeBound || info.timeBound
        for (day in days.values) {
            val moved = day.rows.remove(channel) ?: continue
            val row = day.rows.getOrPut(app) { Tally() }
            row.received += moved.received
            row.interruptions += moved.interruptions
            row.opened += moved.opened
        }
        active.values.filter { it.source == channel }.forEach { it.source = app }
    }
}

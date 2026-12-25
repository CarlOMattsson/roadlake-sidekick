package com.roadlake.sidekick.today

import org.json.JSONObject
import java.io.IOException

/** The kept texts that hold what the server may not have: drafts and writes without an answer. */
private val COUNTED_TEXTS = listOf("journal-drafts", "plan-drafts", "uncertain-writes")

/**
 * What one queue holds, by kind and count: [waiting] is still to be sent, [failed] is not sent unless the owner says so.
 * [lostTaps] are ticks and moves of a Task that left the queue without the server taking them (refused, or too old), since
 * the owner last said they had seen them. [damaged]: a queue could once not be read and was moved aside, so what lay in it
 * is not known.
 */
class OutboxTally(val waiting: Map<OutboxKind, Int>, val failed: Map<OutboxKind, Int>, val lostTaps: Int, val damaged: Boolean)

/**
 * Everything the phone's queues hold that the server has not taken ([TodayRepository.leftOnPhone]): kinds and counts, never
 * what the owner wrote. An entry leaves [waiting] only when the server has answered it, so an empty one with no [failed],
 * no [lostTaps] and nothing [damaged] means that the server took every write that was queued, or the owner removed it.
 */
class LeftOnPhone(val waiting: Map<OutboxKind, Int>, val failed: Map<OutboxKind, Int>, val lostTaps: Int, val damaged: Boolean) {
    /**
     * The same, [damaged] also when one of the page's kept texts can no longer be read: what it held is not known. Throws
     * [IOException] when a text cannot be read now.
     */
    @Throws(IOException::class)
    fun withTexts(texts: KeptTexts): LeftOnPhone {
        val unreadable = texts.unreadable(COUNTED_TEXTS)
        return LeftOnPhone(waiting, failed, lostTaps, damaged || unreadable)
    }

    /** `{ waiting: { <kind>: n }, failed: { <kind>: n }, lostTaps, damaged }`, the kinds by their wire names. */
    fun toJson(): JSONObject = JSONObject()
        .put("waiting", countsJson(waiting))
        .put("failed", countsJson(failed))
        .put("lostTaps", lostTaps)
        .put("damaged", damaged)

    private fun countsJson(counts: Map<OutboxKind, Int>) =
        counts.entries.fold(JSONObject()) { json, (kind, count) -> json.put(kind.wire, count) }
}

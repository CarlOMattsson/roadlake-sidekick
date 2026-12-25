package com.roadlake.sidekick.attention

enum class Status { ACCESS_MISSING, ACCESS_REVOKED, PAUSED, CONNECTING, COLLECTING }

enum class GapReason { RESTART, DISCONNECTED, ACCESS_OFF, PAUSED }

/** Time in which notifications may have passed uncounted; [to] is null while it lasts. */
data class Gap(val from: Long, val to: Long?, val reason: GapReason)

/** A suggestion for one source; only [COULD_COLLECT] proposes anything, the others say why it is left alone. */
enum class Advice { COULD_COLLECT, CONVERSATION, TIME_BOUND, CARRIES_CODES, RARE, OFTEN_OPENED }

data class Totals(val received: Int = 0, val interruptions: Int = 0, val protected: Int = 0)

/** One app and channel. [id] is the only name of it that needs to travel to the screen. */
data class SourceReport(
    val id: String,
    val packageName: String,
    val channelId: String?,
    val channelName: String?,
    val conversation: Boolean,
    val today: Totals,
    val week: Totals,
    val opened: Int,
    val advice: Advice,
)

data class Report(
    val since: Long? = null,
    val today: Totals = Totals(),
    val week: Totals = Totals(),
    val sources: List<SourceReport> = emptyList(),
    val gaps: List<Gap> = emptyList(),
    val full: Boolean = false,
    val storeProblem: Boolean = false,
)

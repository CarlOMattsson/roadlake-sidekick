package com.roadlake.sidekick.attention

import java.util.TimeZone

/** Notifications in the counts: how many came, how often they sounded or vibrated and how many were tapped. */
data class Amount(val received: Int = 0, val interruptions: Int = 0, val opened: Int = 0) {
    internal operator fun plus(other: Amount) =
        Amount(received + other.received, interruptions + other.interruptions, opened + other.opened)
}

/** Why a preview says less than what would really have happened. */
enum class PreviewLimit {
    /** The counts keep no conversation, so a rule for one cannot be tried on them. */
    CONVERSATIONS_NOT_KEPT,

    /** Some of the app's notifications are counted without their channel: conversations, personal channels, summaries. */
    CHANNEL_NOT_KEPT,

    /** Protected notifications are counted without an app, and no rule reaches them. */
    PROTECTED_NOT_PER_APP,

    /** Counting began inside the week, or not at all. */
    SHORTER_THAN_A_WEEK,

    /** Part of the week was not covered. */
    COVERAGE_GAPS,

    /** A bound was reached: something was not counted. */
    COUNTS_FULL,
}

/**
 * What a rule would have done to the app's notifications of the last seven days, as far as the counts tell. [applied]:
 * the rule would have decided these. [leftAlone]: it would not have. [unknown]: the counts cannot say which of the two.
 */
class Preview(
    val applied: Amount,
    val leftAlone: Amount,
    val unknown: Amount,
    /** The app is on the protected list: no rule changes what happens to it. */
    val protectedApp: Boolean,
    val limits: Set<PreviewLimit>,
)

/** Tries [candidate] together with the other rules, as if confirmed and not paused. Reads the counts, changes nothing. */
internal fun Ledger.preview(candidate: Rule, rules: List<Rule>, protectedApp: Boolean, now: Long, zone: TimeZone): Preview {
    val today = epochDay(now, zone)
    val week = state.week(today)
    val after = rules.filterNot { it.selector.sameTarget(candidate.selector) } + candidate
    val packageName = candidate.selector.packageName
    var applied = Amount()
    var leftAlone = Amount()
    var unknown = Amount()
    val limits = LinkedHashSet<PreviewLimit>()
    for ((source, tally) in week.values.flatMap { it.rows.entries }) {
        if (source.packageName != packageName) continue
        val amount = Amount(tally.received, tally.interruptions, tally.opened)
        val subject = Subject(
            packageName = packageName,
            channelId = source.channelId,
            protectedBy = ProtectedBy.SENDER.takeIf { protectedApp },
            timeBound = state.sources[source]?.timeBound == true,
        )
        val decision = decide(subject, after)
        when {
            decision.rule == candidate -> applied += amount

            // Without its channel the row may or may not be the rule's. A protected one is left alone either way.
            source.channelId == null && decision.outcome != Outcome.PROTECT -> {
                unknown += amount
                limits.add(PreviewLimit.CHANNEL_NOT_KEPT)
            }

            else -> leftAlone += amount
        }
    }
    if (candidate.selector is Selector.Conversation) limits.add(PreviewLimit.CONVERSATIONS_NOT_KEPT)
    if (week.values.any { it.protected > 0 }) limits.add(PreviewLimit.PROTECTED_NOT_PER_APP)
    val since = state.since
    if (since == null || epochDay(since, zone) > today - WEEK_DAYS + 1) limits.add(PreviewLimit.SHORTER_THAN_A_WEEK)
    if (state.gapsInWeek(now).isNotEmpty()) limits.add(PreviewLimit.COVERAGE_GAPS)
    if (state.full) limits.add(PreviewLimit.COUNTS_FULL)
    return Preview(applied, leftAlone, unknown, protectedApp, limits)
}

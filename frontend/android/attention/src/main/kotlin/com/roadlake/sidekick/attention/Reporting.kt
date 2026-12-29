package com.roadlake.sidekick.attention

import java.util.NavigableMap
import java.util.TimeZone

internal const val WEEK_DAYS = 7
private const val WEEK_MILLIS = WEEK_DAYS * 86_400_000L

/** An app that interrupts this often in a week is worth a suggestion. */
private const val OFTEN = 3

/** Opening at least one in this many is using them. */
private const val OPENED_ONE_IN = 4

/** Today and the six days before it. */
internal fun LedgerState.week(today: Long): NavigableMap<Long, Day> = days.subMap(today - WEEK_DAYS + 1, true, today, true)

/** The time of the last week that was not covered, the present gap included. */
internal fun LedgerState.gapsInWeek(now: Long): List<Gap> = gaps.filter { (it.to ?: now) >= now - WEEK_MILLIS } + listOfNotNull(openGap)

/** Today and the six days before it, with the sources where a change would help most first. */
internal fun Ledger.report(now: Long, zone: TimeZone, smsPackage: String?): Report {
    val today = epochDay(now, zone)
    val week = state.week(today)
    val sources = week.values.flatMap { it.rows.keys }.distinct().map { key ->
        val info = state.sources[key] ?: SourceInfo()
        val todays = week[today]?.rows?.get(key)
        val rows = week.values.mapNotNull { it.rows[key] }
        val received = rows.sumOf { it.received }
        val interruptions = rows.sumOf { it.interruptions }
        val opened = rows.sumOf { it.opened }
        SourceReport(
            id = hash("source|${key.packageName}|${key.channelId}"),
            packageName = key.packageName,
            channelId = key.channelId,
            channelName = info.channelName,
            conversation = info.conversation,
            today = Totals(todays?.received ?: 0, todays?.interruptions ?: 0),
            week = Totals(received, interruptions),
            opened = opened,
            advice = when {
                key.packageName == smsPackage -> Advice.CARRIES_CODES
                info.conversation -> Advice.CONVERSATION
                info.timeBound -> Advice.TIME_BOUND
                interruptions < OFTEN -> Advice.RARE
                opened * OPENED_ONE_IN >= received -> Advice.OFTEN_OPENED
                else -> Advice.COULD_COLLECT
            },
        )
    }
    return Report(
        since = state.since,
        today = totals(listOfNotNull(week[today])),
        week = totals(week.values),
        sources = sources.sortedWith(
            compareBy<SourceReport> { it.advice != Advice.COULD_COLLECT }
                .thenByDescending { it.week.interruptions }
                .thenByDescending { it.week.received },
        ).take(Bounds.REPORTED_SOURCES),
        gaps = state.gapsInWeek(now),
        full = state.full,
    )
}

private fun totals(days: Collection<Day>) = Totals(
    received = days.sumOf { day -> day.rows.values.sumOf { it.received } },
    interruptions = days.sumOf { day -> day.rows.values.sumOf { it.interruptions } },
    protected = days.sumOf { it.protected },
)

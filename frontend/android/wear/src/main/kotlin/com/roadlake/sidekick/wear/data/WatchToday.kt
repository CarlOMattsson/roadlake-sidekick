package com.roadlake.sidekick.wear.data

import com.roadlake.sidekick.today.TodayNotice
import com.roadlake.sidekick.today.TodayState

/** What a row of Idag on the watch is doing. */
enum class RowPhase {
    OPEN,

    /** Ticked a moment ago and not sent: a tap takes it back. */
    DONE_UNDOABLE,

    /** Ticked and on its way to the server. */
    DONE,

    /** On its way to tomorrow, and a tap takes it back. */
    MOVING_UNDOABLE,
    MOVING,
}

data class TodayRow(val id: String, val title: String, val overdue: Boolean, val phase: RowPhase)

/**
 * Idag as the watch draws it. [left] counts what is still to do: the server's own count less the rows that are ticked or
 * moved here. [notShown] is how many of those have no row. [offlineSinceMillis] is when the list was read, only when the
 * last attempt to read it did not get through.
 */
data class WatchToday(val rows: List<TodayRow>, val left: Int, val notShown: Int, val notice: TodayNotice?, val offlineSinceMillis: Long?) {
    companion object {
        /** Null until Today has been read for this pairing. */
        fun of(state: TodayState): WatchToday? {
            val ready = state as? TodayState.Ready ?: return null
            val snapshot = ready.snapshot
            val rows = snapshot.tasks.map { task ->
                val undoable = task.id in ready.undoTaskIds
                val phase = when (task.id) {
                    in ready.pendingTaskIds -> if (undoable) RowPhase.DONE_UNDOABLE else RowPhase.DONE
                    in ready.movingTaskIds -> if (undoable) RowPhase.MOVING_UNDOABLE else RowPhase.MOVING
                    else -> RowPhase.OPEN
                }
                TodayRow(task.id, task.title, task.overdue, phase)
            }
            val leaving = rows.count { it.phase != RowPhase.OPEN }
            return WatchToday(
                rows = rows,
                left = (snapshot.total - leaving).coerceAtLeast(0),
                notShown = (snapshot.total - rows.size).coerceAtLeast(0),
                notice = snapshot.notice,
                offlineSinceMillis = if (snapshot.offline) snapshot.syncedAtMillis else null,
            )
        }
    }
}

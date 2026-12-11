package com.roadlake.sidekick.wear.glance

import com.roadlake.sidekick.today.TodayState
import com.roadlake.sidekick.wear.data.RowPhase
import com.roadlake.sidekick.wear.data.WatchToday

/**
 * What the Tile shows of Today: how many tasks are left and the first few titles. Shopping is never part of it. [of] leaves the
 * titles out when the owner has chosen to hide them, so the Tile cannot draw what it was not given.
 */
sealed interface Glance {
    data object NotPaired : Glance

    /** Paired, and Today has not been read yet. */
    data object NotRead : Glance

    data class Day(val left: Int, val titles: List<String>, val readAtMillis: Long) : Glance {
        /** How many are left besides the titles that are shown. */
        val more: Int get() = (left - titles.size).coerceAtLeast(0)
    }

    companion object {
        const val TITLES = 3

        fun of(state: TodayState, hideTitles: Boolean): Glance = when (state) {
            TodayState.NotPaired -> NotPaired

            TodayState.Loading -> NotRead

            is TodayState.Ready -> {
                val today = WatchToday.of(state)
                val open = today?.rows.orEmpty().filter { it.phase == RowPhase.OPEN }
                Day(
                    left = today?.left ?: 0,
                    titles = if (hideTitles) emptyList() else open.take(TITLES).map { it.title },
                    readAtMillis = state.snapshot.syncedAtMillis,
                )
            }
        }
    }
}

/**
 * What the complication shows: a number and nothing else. A watch face is seen by anyone near the owner and cannot be told to
 * hide titles, so this type has no place for one.
 */
data class GlanceCount(val left: Int?) {
    /** At most three characters: a complication is small. A dash when there is nothing to count. */
    val text: String
        get() = when {
            left == null -> "–"
            left > MOST -> "$MOST+"
            else -> left.toString()
        }

    companion object {
        private const val MOST = 99

        fun of(glance: Glance) = GlanceCount((glance as? Glance.Day)?.left)
    }
}

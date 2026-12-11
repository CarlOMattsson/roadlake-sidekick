package com.roadlake.sidekick.wear.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnItemScope
import androidx.wear.compose.material3.Button
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.Text
import com.roadlake.sidekick.today.EnqueueResult
import com.roadlake.sidekick.today.TodayNotice
import com.roadlake.sidekick.today.TodayRepository
import com.roadlake.sidekick.wear.R
import com.roadlake.sidekick.wear.data.RowPhase
import com.roadlake.sidekick.wear.data.TodayRow
import com.roadlake.sidekick.wear.data.WatchRuntime
import com.roadlake.sidekick.wear.data.WatchToday
import com.roadlake.sidekick.wear.sync.WatchSync
import kotlinx.coroutines.delay

@Composable
fun TodayRoute(runtime: WatchRuntime, openTask: (String) -> Unit, openShopping: () -> Unit, openSettings: () -> Unit) {
    val today by runtime.today.collectAsStateWithLifecycle()
    TodayScreen(
        today = today,
        onRow = { row -> if (row.phase == RowPhase.OPEN) openTask(row.id) else runtime.act { repository.undoCompletion(row.id) } },
        openShopping = openShopping,
        openSettings = openSettings,
    )
    // An undo that has run out is no longer offered: look again when the window has passed.
    val undoable = today?.rows?.any { it.phase == RowPhase.DONE_UNDOABLE || it.phase == RowPhase.MOVING_UNDOABLE } == true
    LaunchedEffect(today, undoable) {
        if (undoable) {
            delay(TodayRepository.UNDO_WINDOW_MILLIS / 5)
            runtime.publish()
        }
    }
}

@Composable
fun TodayScreen(today: WatchToday?, onRow: (TodayRow) -> Unit, openShopping: () -> Unit, openSettings: () -> Unit) {
    if (today == null) return LoadingScreen()
    WatchList {
        heading { stringResource(R.string.today) }
        today.notice?.let { notice -> line(spoken = true) { noticeText(notice) } }
        today.offlineSinceMillis?.let { since -> line { offlineText(since) } }
        if (today.rows.isEmpty()) line { stringResource(R.string.today_empty) }
        items(today.rows.size, key = { today.rows[it].id }) { index -> TodayRowButton(today.rows[index]) { onRow(today.rows[index]) } }
        if (today.notShown > 0) line { pluralStringResource(R.plurals.today_more, today.notShown, today.notShown) }
        action(onClick = openShopping) { stringResource(R.string.shopping) }
        action(onClick = openSettings) { stringResource(R.string.settings) }
    }
}

@Composable
private fun TransformingLazyColumnItemScope.TodayRowButton(row: TodayRow, onClick: () -> Unit) {
    val leaving = row.phase != RowPhase.OPEN
    val undoable = row.phase == RowPhase.DONE_UNDOABLE || row.phase == RowPhase.MOVING_UNDOABLE
    val below = when (row.phase) {
        RowPhase.OPEN -> if (row.overdue) stringResource(R.string.overdue) else null
        RowPhase.DONE_UNDOABLE -> stringResource(R.string.done_undo)
        RowPhase.DONE -> stringResource(R.string.done_waiting)
        RowPhase.MOVING_UNDOABLE -> stringResource(R.string.moving_undo)
        RowPhase.MOVING -> stringResource(R.string.moving_waiting)
    }
    Button(
        onClick = onClick,
        enabled = !leaving || undoable,
        colors = ButtonDefaults.filledTonalButtonColors(),
        modifier = rowModifier(),
        transformation = rowTransformation(),
        secondaryLabel = below?.let { text ->
            {
                val late = row.phase == RowPhase.OPEN && row.overdue
                Text(text, color = if (late) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary)
            }
        },
        label = {
            Text(
                row.title,
                textAlign = TextAlign.Start,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                textDecoration = if (row.phase == RowPhase.DONE ||
                    row.phase == RowPhase.DONE_UNDOABLE
                ) {
                    TextDecoration.LineThrough
                } else {
                    null
                },
            )
        },
    )
}

@Composable
private fun noticeText(notice: TodayNotice): String = stringResource(
    when (notice) {
        TodayNotice.CONFLICT -> R.string.notice_conflict
        TodayNotice.REJECTED -> R.string.notice_rejected
        TodayNotice.MOVE_REJECTED -> R.string.notice_move_rejected
        TodayNotice.EXPIRED -> R.string.notice_expired
    },
)

@Composable
fun TaskRoute(runtime: WatchRuntime, taskId: String, close: () -> Unit) {
    val context = LocalContext.current
    val today by runtime.today.collectAsStateWithLifecycle()
    val row = today?.rows?.firstOrNull { it.id == taskId }
    // Done elsewhere, or moved, while the screen was open: there is nothing left to choose.
    val gone = today != null && (row == null || row.phase != RowPhase.OPEN)
    LaunchedEffect(gone) { if (gone) close() }
    if (row == null) return LoadingScreen()

    fun press(enqueue: TodayRepository.() -> EnqueueResult) = runtime.act {
        // The undo window first; what is kept is sent when it has passed, also when the app has been closed.
        if (repository.enqueue() == EnqueueResult.QUEUED) WatchSync.send(context, TodayRepository.UNDO_WINDOW_MILLIS)
    }
    TaskScreen(
        row = row,
        onDone = { press { enqueueCompletion(taskId, TodayRepository.UNDO_WINDOW_MILLIS) } },
        onTomorrow = { press { enqueueTomorrow(taskId, TodayRepository.UNDO_WINDOW_MILLIS) } },
    )
}

/** One task and the two things the watch does with it. Two taps from the list, so a brush of the sleeve ticks nothing. */
@Composable
fun TaskScreen(row: TodayRow, onDone: () -> Unit, onTomorrow: () -> Unit) {
    WatchList {
        heading { row.title }
        if (row.overdue) line { stringResource(R.string.overdue) }
        action(main = true, onClick = onDone) { stringResource(R.string.done) }
        action(onClick = onTomorrow) { stringResource(R.string.tomorrow) }
    }
}

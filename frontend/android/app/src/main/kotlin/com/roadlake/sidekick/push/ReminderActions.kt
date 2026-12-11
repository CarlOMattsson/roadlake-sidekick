package com.roadlake.sidekick.push

import com.roadlake.sidekick.today.EnqueueResult
import com.roadlake.sidekick.today.OutboxEntry
import com.roadlake.sidekick.today.TodayRepository

/**
 * Carries out what was pressed on a reminder, free of Android types so it is tested on the JVM. The press only writes to
 * the durable outbox; the request is sent by the sync that [queued] asks for, at once or when there is a network.
 */
class ReminderActions(private val today: TodayRepository, private val display: ReminderDisplay, private val queued: () -> Unit) {
    /**
     * The notification goes when the press is safely kept (or belongs to a pairing that is gone). When it could not be
     * written down the notification stays, so the press can be repeated and is never lost without a word.
     */
    fun run(command: ReminderCommand): EnqueueResult {
        val result = when (command.action) {
            ReminderAction.COMPLETE -> today.enqueueCompletion(command.taskId, command.version, command.idempotencyKey)
            ReminderAction.TOMORROW -> today.enqueueTomorrow(command.taskId, command.version, command::idempotencyKey)
        }
        if (result != EnqueueResult.STORAGE_FAILED) display.cancel(command.reminderId)
        if (result == EnqueueResult.QUEUED) queued()
        return result
    }

    /** The server refused a queued write for good: told in a notification when it was pressed in one (the widget tells its own). */
    fun refused(entry: OutboxEntry) {
        if (entry.idempotencyKey.startsWith(ReminderCommand.KEY_PREFIX)) display.showRefused(entry.subjectId)
    }
}

package com.roadlake.sidekick.push

import com.roadlake.sidekick.companion.IsoInstant
import com.roadlake.sidekick.today.EnqueueResult
import com.roadlake.sidekick.today.OutboxEntry
import com.roadlake.sidekick.today.OutboxKind
import com.roadlake.sidekick.today.TodayRepository
import org.json.JSONException
import org.json.JSONObject

/**
 * Carries out what was pressed on a reminder, free of Android types so it is tested on the JVM. The press only writes to
 * the durable outbox; the request is sent by the sync that [queued] asks for, at once or when there is a network.
 */
class ReminderActions(private val today: TodayRepository, private val display: ReminderDisplay, private val queued: () -> Unit) {
    /**
     * The notification goes when the press is safely kept (or belongs to a pairing that is gone). When it could not be
     * written down the notification stays, so the press can be repeated and is never lost without a word. A snoozed
     * reminder stays until the server has taken the press ([sent]), so one that is refused is still there.
     */
    fun run(command: ReminderCommand): EnqueueResult {
        val result = when (command.action) {
            ReminderAction.COMPLETE -> today.enqueueCompletion(command.taskId, command.version, command.idempotencyKey)
            ReminderAction.TOMORROW -> today.enqueueTomorrow(command.taskId, command.version, command::idempotencyKey)
            ReminderAction.SNOOZE -> snooze(command)
        }
        val waitsForServer = command.action == ReminderAction.SNOOZE && result == EnqueueResult.QUEUED
        if (result != EnqueueResult.STORAGE_FAILED && !waitsForServer) display.cancel(command.reminderId)
        if (result == EnqueueResult.QUEUED) queued()
        return result
    }

    /**
     * The notification that says the snooze is on its way goes up before the press is queued, so a sync that is already
     * running cannot send it first and leave the words behind.
     */
    private fun snooze(command: ReminderCommand): EnqueueResult {
        val showing = command.showing ?: return EnqueueResult.STORAGE_FAILED
        display.showSnoozeWaiting(command.reminderId)
        val key = command.idempotencyKey(IsoInstant.parse(showing).toString())
        val result = today.enqueueSnooze(command.reminderId, showing, key)
        if (result != EnqueueResult.QUEUED) display.endSnooze(command.reminderId)
        return result
    }

    /** The server has a queued write: a snooze is no longer waiting for it, and the showing it was pressed on goes. */
    fun sent(entry: OutboxEntry) {
        if (entry.kind != OutboxKind.REMINDER_SNOOZE) return
        display.endSnooze(entry.subjectId)
        showingOf(entry)?.let { display.cancelShowing(entry.subjectId, it) }
    }

    private fun showingOf(entry: OutboxEntry): String? = try {
        JSONObject(entry.payload.orEmpty()).optString("scheduled_for").takeIf { it.isNotEmpty() }
    } catch (_: JSONException) {
        null
    }

    /** The server refused a queued write for good: told in a notification when it was pressed in one (the widget tells its own). */
    fun refused(entry: OutboxEntry) {
        if (entry.kind == OutboxKind.REMINDER_SNOOZE) {
            display.endSnooze(entry.subjectId)
            display.showSnoozeRefused(entry.subjectId)
        } else if (entry.idempotencyKey.startsWith(ReminderCommand.KEY_PREFIX)) {
            display.showRefused(entry.subjectId)
        }
    }
}

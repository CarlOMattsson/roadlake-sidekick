package com.roadlake.sidekick.push

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.roadlake.sidekick.SidekickRuntime
import kotlin.concurrent.thread

/**
 * The buttons of a reminder, pressed on the phone or on a watch that mirrors it (the watch runs the phone's own
 * PendingIntent). Not exported: only this app's PendingIntents reach it. It opens nothing and waits for no network.
 */
class ReminderActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val command = commandOf(intent) ?: return
        val pending = goAsync()
        // The outbox is written with an fsync, so not on the main thread; a broadcast has ten seconds, this takes milliseconds.
        thread(name = "sidekick-reminder-action") {
            try {
                SidekickRuntime.get(context).reminderActions.run(command)
            } finally {
                pending.finish()
            }
        }
    }

    companion object {
        private const val ACTION_PREFIX = "com.roadlake.sidekick.reminder."
        private const val EXTRA_REMINDER = "reminder"
        private const val EXTRA_TASK = "task"
        private const val EXTRA_VERSION = "version"
        private const val EXTRA_SHOWING = "showing"

        /** Immutable and explicit. The request code is the notification's, and the action tells its buttons apart. */
        fun pendingIntent(context: Context, command: ReminderCommand): PendingIntent = PendingIntent.getBroadcast(
            context,
            ReminderNotice.notificationIdOf(command.reminderId),
            Intent(context, ReminderActionReceiver::class.java)
                .setAction(ACTION_PREFIX + command.action.wire)
                .putExtra(EXTRA_REMINDER, command.reminderId)
                .putExtra(EXTRA_TASK, command.taskId)
                .putExtra(EXTRA_VERSION, command.version)
                .putExtra(EXTRA_SHOWING, command.showing),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        private fun commandOf(intent: Intent): ReminderCommand? {
            val action = ReminderAction.entries.firstOrNull { ACTION_PREFIX + it.wire == intent.action } ?: return null
            return ReminderCommand(
                action = action,
                reminderId = intent.getStringExtra(EXTRA_REMINDER) ?: return null,
                taskId = intent.getStringExtra(EXTRA_TASK) ?: return null,
                version = intent.getIntExtra(EXTRA_VERSION, 0).takeIf { it >= 1 } ?: return null,
                showing = intent.getStringExtra(EXTRA_SHOWING),
            )
        }
    }
}

package com.roadlake.sidekick.interruptions

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.roadlake.sidekick.attention.Attention
import kotlin.concurrent.thread

/**
 * The digest's snooze button, the note from `:attention` that something changed, and Android's word that the zone or the
 * clock did. Not exported: only this app and the system reach it.
 */
class DigestReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action
        if (action !in ACTIONS) return
        val pending = goAsync()
        thread(name = "sidekick-digest") {
            try {
                if (action == SNOOZE) {
                    DigestNotification.cancel(context)
                    Attention.get(context).snoozeDigest()
                }
                DigestSync.refresh(context)
            } catch (_: RuntimeException) {
                // Nothing to say: the next change or the next time tries again.
            } finally {
                pending.finish()
            }
        }
    }

    companion object {
        private const val SNOOZE = "com.roadlake.sidekick.digest.SNOOZE"

        private val ACTIONS = setOf(SNOOZE, Attention.DIGEST_CHANGED, Intent.ACTION_TIMEZONE_CHANGED, Intent.ACTION_TIME_CHANGED)

        /** Immutable and explicit; it opens nothing. */
        fun snooze(context: Context): PendingIntent = PendingIntent.getBroadcast(
            context,
            0,
            Intent(context, DigestReceiver::class.java).setAction(SNOOZE),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }
}

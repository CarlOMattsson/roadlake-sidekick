package com.roadlake.sidekick.attention

import android.annotation.SuppressLint
import android.app.Notification
import android.os.Build
import android.os.Process
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

/**
 * Reads which apps and channels interrupt and, when the owner keeps a history, what they said, in shadow mode (#93): it
 * calls nothing that removes, snoozes or changes a notification, so Android delivers each one as if Sidekick were not
 * installed (ADR-017). Every callback is guarded: a failure here stores nothing and is otherwise without effect.
 */
class AttentionListenerService : NotificationListenerService() {
    private val attention by lazy { Attention.get(this) }

    private val heartbeat = object : Runnable {
        override fun run() {
            guard { if (attention.controller.needsSnapshot) resync() else attention.controller.alive() }
            attention.worker.postDelayed(this, HEARTBEAT)
        }
    }

    @Volatile
    private var writeScheduled = false

    private val flush = Runnable {
        writeScheduled = false
        guard {
            attention.controller.flush()
            attention.history.flush()
        }
    }

    override fun onListenerConnected() = guard {
        if (!attention.supported) return@guard
        // Android binds again after a restart: a stop by the owner lets go at once. After an update this may be the
        // only start of the module, so what an earlier version stored is tidied here.
        if (attention.controller.paused) {
            attention.tidy()
            return@guard requestUnbind()
        }
        attention.listener = this
        resync()
        attention.worker.removeCallbacks(heartbeat)
        attention.worker.postDelayed(heartbeat, HEARTBEAT)
    }

    override fun onNotificationPosted(sbn: StatusBarNotification, rankingMap: RankingMap) = guard {
        if (!attention.supported) return@guard
        val notification = observe(sbn, rankingMap)
        later {
            attention.controller.posted(notification)
            attention.history.posted(notification)
        }
    }

    @SuppressLint("InlinedApi") // a constant; an older Android never sends this reason
    override fun onNotificationRemoved(sbn: StatusBarNotification, rankingMap: RankingMap, reason: Int) = guard {
        val key = sbn.key
        later {
            attention.controller.removed(key, reason == REASON_CLICK)
            attention.history.removed(key, Removal.of(reason))
        }
    }

    override fun onNotificationRankingUpdate(rankingMap: RankingMap) = guard {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return@guard
        val ranking = Ranking()
        val alerts = rankingMap.orderedKeys.mapNotNull { key ->
            if (rankingMap.getRanking(key, ranking)) key to ranking.lastAudiblyAlertedMillis else null
        }.toMap()
        later { attention.controller.ranked(alerts) }
    }

    override fun onListenerDisconnected() = guard {
        attention.listener = null
        attention.worker.removeCallbacks(heartbeat)
        val granted = attention.accessGranted()
        attention.worker.post {
            guard {
                attention.controller.disconnected(granted)
                attention.history.disconnected(granted)
            }
        }
        // Android let go on its own (memory, an update): ask to be bound again.
        if (granted && !attention.controller.paused) attention.reconnect()
    }

    override fun onDestroy() {
        if (attention.listener === this) attention.listener = null
        attention.worker.removeCallbacks(heartbeat)
        super.onDestroy()
    }

    /**
     * What is on screen now: at a connection, a new start or after deleting. Taken and counted in one go on the worker,
     * so that it cannot be counted after the disconnection that followed it.
     */
    internal fun resync() = guard {
        attention.worker.post {
            guard {
                // Android has let go since this was asked for.
                if (attention.listener !== this) return@guard
                val rankingMap = currentRanking
                val active = activeNotifications.orEmpty().mapNotNull { sbn ->
                    runCatching { observe(sbn, rankingMap) }.getOrNull()
                }
                attention.controller.connected(active)
                attention.history.connected(active)
            }
        }
    }

    private fun observe(sbn: StatusBarNotification, rankingMap: RankingMap?): Observed {
        val notification = sbn.notification
        val ranking = Ranking()
        val ranked = rankingMap?.getRanking(sbn.key, ranking) == true
        var channelId: String? = null
        var channelName: String? = null
        var parentChannelId: String? = null
        var conversationChannel = false
        var conversationId: String? = null
        var important = false
        if (ranked && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = ranking.channel
            channelId = channel?.id
            channelName = channel?.name?.toString()
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                parentChannelId = channel?.parentChannelId
                conversationChannel = channel?.conversationId != null
                conversationId = channel?.conversationId ?: notification.shortcutId
                    ?.takeIf { Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && ranking.isConversation }
                important = channel?.isImportantConversation == true
            }
        }
        val extras = notification.extras
        val template = extras?.getString(Notification.EXTRA_TEMPLATE)
        val modern = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
        val flags = notification.flags
        return Observed(
            key = sbn.key,
            packageName = sbn.packageName,
            otherProfile = sbn.user != Process.myUserHandle(),
            channelId = channelId,
            channelName = channelName,
            conversation = conversationChannel || (ranked && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && ranking.isConversation),
            conversationId = conversationId,
            important = important,
            parentChannelId = parentChannelId,
            postedChannelId = if (modern) notification.channelId else null,
            // containsKey reads no message.
            messagingStyle = template?.endsWith("MessagingStyle") == true || extras?.containsKey(Notification.EXTRA_MESSAGES) == true,
            shortcut = modern && notification.shortcutId != null,
            category = notification.category,
            ongoing = sbn.isOngoing,
            noClear = flags and Notification.FLAG_NO_CLEAR != 0,
            foregroundService = flags and Notification.FLAG_FOREGROUND_SERVICE != 0,
            insistent = flags and Notification.FLAG_INSISTENT != 0,
            clearable = sbn.isClearable,
            fullScreen = notification.fullScreenIntent != null,
            callStyle = template?.endsWith("CallStyle") == true,
            secret = notification.visibility == Notification.VISIBILITY_SECRET,
            groupSummary = flags and Notification.FLAG_GROUP_SUMMARY != 0,
            groupKey = if (sbn.isGroup) sbn.groupKey else null,
            postedAt = sbn.postTime,
            alertedAt = if (ranked && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ranking.lastAudiblyAlertedMillis else 0,
            content = { NotificationContent.of(notification) },
        )
    }

    /** Hands an event to the worker and writes a little later: a burst, or a steady stream, is one write at a time. */
    private fun later(event: () -> Unit) {
        attention.worker.post { guard(event) }
        if (!writeScheduled) {
            writeScheduled = true
            attention.worker.postDelayed(flush, WRITE_AFTER)
        }
    }

    private fun guard(block: () -> Unit) {
        try {
            block()
        } catch (_: Throwable) {
            // The message may hold notification text, so only the code is written.
            AttentionLog.event(AttentionEvent.CALLBACK_FAILED)
        }
    }

    private companion object {
        const val WRITE_AFTER = 10_000L
        const val HEARTBEAT = 10 * 60_000L
    }
}

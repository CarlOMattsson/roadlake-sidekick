package com.roadlake.sidekick.interruptions

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.roadlake.sidekick.R
import com.roadlake.sidekick.widget.DeepLinks
import com.roadlake.sidekick.widget.WidgetLocale
import com.roadlake.sidekick.widget.WidgetLocaleStore

/**
 * The digest's notification, on a channel of its own (ADR-017). It takes a number and nothing else, so that no app, title
 * or sender can reach the lock screen, the watch or the shade (NB-10). One notification for all: a later time replaces it
 * with a new sound, while a repeat of the same time or a changed count is silent.
 */
internal object DigestNotification {
    private const val CHANNEL = "attention_digest"
    private const val ID = 0x5A7D
    private const val EXTRA_SLOT = "com.roadlake.sidekick.digest.slot"

    /** False when Android would not show it; nothing then counts as delivered. */
    fun show(context: Context, slot: Long, count: Int): Boolean {
        createChannel(context)
        if (!allowed(context)) return false
        if (shownSlot(context) != slot) cancel(context)
        post(context, slot, count)
        return true
    }

    /** Brings the number on screen up to date, or takes it down when there is nothing left. Shows nothing anew. */
    fun update(context: Context, count: Int) {
        val slot = shownSlot(context) ?: return
        if (count == 0) {
            cancel(context)
        } else if (allowed(context)) {
            post(context, slot, count)
        }
    }

    fun cancel(context: Context) = NotificationManagerCompat.from(context).cancel(ID)

    fun allowed(context: Context): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            return false
        }
        val manager = NotificationManagerCompat.from(context)
        if (!manager.areNotificationsEnabled()) return false
        return manager.getNotificationChannelCompat(CHANNEL)?.importance != NotificationManagerCompat.IMPORTANCE_NONE
    }

    private fun shownSlot(context: Context): Long? = context.getSystemService(NotificationManager::class.java)
        ?.activeNotifications
        ?.firstOrNull { it.id == ID }
        ?.notification?.extras?.getLong(EXTRA_SLOT)

    private fun createChannel(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        context.getSystemService(NotificationManager::class.java)?.createNotificationChannel(
            NotificationChannel(CHANNEL, texts(context).getString(R.string.channel_digest), NotificationManager.IMPORTANCE_DEFAULT),
        )
    }

    // show() and update() check allowed(); lint cannot see through the helper.
    @SuppressLint("MissingPermission")
    private fun post(context: Context, slot: Long, count: Int) {
        val texts = texts(context)
        val title = texts.resources.getQuantityString(R.plurals.digest_title, count, count)
        val public = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .build()
        val notification = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(public)
            .setAutoCancel(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(open(context))
            .addAction(0, texts.getString(R.string.digest_snooze), DigestReceiver.snooze(context))
            .build()
        notification.extras.putLong(EXTRA_SLOT, slot)
        NotificationManagerCompat.from(context).notify(ID, notification)
    }

    // To the review of what was collected.
    private fun open(context: Context): PendingIntent = PendingIntent.getActivity(
        context,
        ID,
        DeepLinks.digest(context),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    private fun texts(context: Context): Context = WidgetLocale.localized(context, WidgetLocaleStore(context).get())
}

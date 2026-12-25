package com.roadlake.sidekick.interruptions

import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.roadlake.sidekick.R
import com.roadlake.sidekick.widget.WidgetLocale
import com.roadlake.sidekick.widget.WidgetLocaleStore

/** A notification with fixed words and no content, on a channel of its own, that sounds like an ordinary one. */
internal object AttentionTestNotification {
    private const val CHANNEL = "attention_test"
    private const val ID = 0x5A7E

    /** False when notifications are not allowed for Sidekick. */
    @SuppressLint("MissingPermission") // areNotificationsEnabled covers it
    fun send(context: Context): Boolean {
        val manager = NotificationManagerCompat.from(context)
        if (!manager.areNotificationsEnabled()) return false
        val texts = WidgetLocale.localized(context, WidgetLocaleStore(context).get())
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.getSystemService(NotificationManager::class.java)?.createNotificationChannel(
                NotificationChannel(CHANNEL, texts.getString(R.string.channel_attention_test), NotificationManager.IMPORTANCE_DEFAULT),
            )
        }
        val notification = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(texts.getString(R.string.attention_test_title))
            .setContentText(texts.getString(R.string.attention_test_text))
            .setAutoCancel(true)
            .build()
        manager.notify(ID, notification)
        return true
    }
}

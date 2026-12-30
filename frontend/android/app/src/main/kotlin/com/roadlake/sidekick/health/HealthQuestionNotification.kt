package com.roadlake.sidekick.health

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
 * The daily question's notification, on a channel of its own (ADR-018). It carries the question and nothing else, never
 * an earlier answer. A tap opens `sidekick://open?view=checkin&...`, and unanswered it goes away by itself. On the lock
 * screen it follows the phone's own setting, and says only "Sidekick" where content is hidden.
 */
internal object HealthQuestionNotification {
    private const val CHANNEL = "health_question"
    private const val FIRST_ID = 0x4EA0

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

    // allowed() checks POST_NOTIFICATIONS; lint cannot see through the helper.
    @SuppressLint("MissingPermission")
    fun show(context: Context, due: DueQuestion, now: Long) {
        val locale = WidgetLocaleStore(context).get()
        val texts = WidgetLocale.localized(context, locale)
        createChannel(context, texts)
        if (!allowed(context)) return
        val question = due.question
        val text = question.text(locale)
        val id = idOf(question.slot)
        val public = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(texts.getString(R.string.app_name))
            .build()
        val open = PendingIntent.getActivity(
            context,
            id,
            DeepLinks.view(context, DeepLinks.checkInUri(question.instrument, question.version, question.slot.wire, due.day)),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(public)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setAutoCancel(true)
            .setTimeoutAfter((due.until - now).coerceAtLeast(1))
            .setContentIntent(open)
            .build()
        NotificationManagerCompat.from(context).notify(id, notification)
    }

    fun cancel(context: Context, slot: QuestionSlot) = NotificationManagerCompat.from(context).cancel(idOf(slot))

    private fun idOf(slot: QuestionSlot) = FIRST_ID + slot.ordinal

    private fun createChannel(context: Context, texts: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        context.getSystemService(NotificationManager::class.java)?.createNotificationChannel(
            NotificationChannel(CHANNEL, texts.getString(R.string.channel_health_question), NotificationManager.IMPORTANCE_DEFAULT),
        )
    }
}

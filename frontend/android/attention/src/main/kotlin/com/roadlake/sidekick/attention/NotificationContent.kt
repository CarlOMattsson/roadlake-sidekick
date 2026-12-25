package com.roadlake.sidekick.attention

import android.annotation.SuppressLint
import android.app.Notification
import android.app.Person
import android.os.Build
import android.os.Bundle

/** The named text fields of a notification, for the protection check. They are never kept. */
internal object NotificationContent {
    private val NAMES = listOf(Notification.EXTRA_TITLE, Notification.EXTRA_TITLE_BIG, Notification.EXTRA_CONVERSATION_TITLE)

    private val BODY = listOf(
        Notification.EXTRA_TEXT,
        Notification.EXTRA_BIG_TEXT,
        Notification.EXTRA_SUB_TEXT,
        Notification.EXTRA_SUMMARY_TEXT,
        Notification.EXTRA_INFO_TEXT,
    )

    @SuppressLint("InlinedApi") // the names of extras: an older Android has none of the newer ones
    fun of(notification: Notification): NotificationText {
        val extras = notification.extras ?: return NotificationText(body = listOfNotNull(notification.tickerText?.toString()))
        val names = NAMES.mapNotNull { extras.getCharSequence(it)?.toString() }.toMutableList()
        val body = BODY.mapNotNull { extras.getCharSequence(it)?.toString() }.toMutableList()
        extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)?.forEach { body.add(it.toString()) }
        notification.tickerText?.let { body.add(it.toString()) }
        for (field in listOf(Notification.EXTRA_MESSAGES, Notification.EXTRA_HISTORIC_MESSAGES)) {
            @Suppress("DEPRECATION") // the typed getter is Android 13
            val messages = extras.getParcelableArray(field) ?: continue
            for (message in messages.filterIsInstance<Bundle>()) {
                message.getCharSequence("text")?.let { body.add(it.toString()) }
                message.getCharSequence("sender")?.let { names.add(it.toString()) }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    @Suppress("DEPRECATION")
                    message.getParcelable<Person>("sender_person")?.name?.let { names.add(it.toString()) }
                }
            }
        }
        return NotificationText(names.distinct(), body.distinct())
    }
}

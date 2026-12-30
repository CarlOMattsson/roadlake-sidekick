package com.roadlake.sidekick.attention

import android.annotation.SuppressLint
import android.app.Notification
import android.app.Person
import android.os.Build
import android.os.Bundle

/**
 * The named text fields of a notification, for the protection check, and as the history keeps them when the owner has
 * turned it on.
 */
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
        val textLines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)?.map { it.toString() }.orEmpty()
        body.addAll(textLines)
        notification.tickerText?.let { body.add(it.toString()) }
        var said: MutableList<SaidMessage>? = null
        for (field in listOf(Notification.EXTRA_MESSAGES, Notification.EXTRA_HISTORIC_MESSAGES)) {
            @Suppress("DEPRECATION") // the typed getter is Android 13
            val messages = extras.getParcelableArray(field) ?: continue
            val current = said ?: mutableListOf<SaidMessage>().also { said = it }
            for (message in messages.filterIsInstance<Bundle>()) {
                val text = message.getCharSequence("text")?.toString()?.also { body.add(it) }
                var sender = message.getCharSequence("sender")?.toString()?.also { names.add(it) }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    @Suppress("DEPRECATION")
                    message.getParcelable<Person>("sender_person")?.name?.toString()?.let {
                        names.add(it)
                        sender = it
                    }
                }
                // Historic messages are older context: checked, not part of what arrived.
                if (field == Notification.EXTRA_MESSAGES) {
                    val line = text?.let { said -> sender?.let { "$it: $said" } ?: said }
                    current.add(SaidMessage(message.getLong("time"), line))
                }
            }
        }
        val title = listOf(Notification.EXTRA_CONVERSATION_TITLE, Notification.EXTRA_TITLE, Notification.EXTRA_TITLE_BIG)
            .firstNotNullOfOrNull { extras.getCharSequence(it)?.toString() }
        val lines = said?.mapNotNull { it.line }.orEmpty().ifEmpty { textLines }.ifEmpty {
            listOfNotNull(
                (extras.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: extras.getCharSequence(Notification.EXTRA_TEXT))?.toString(),
            )
        }
        return NotificationText(names.distinct(), body.distinct(), title, lines, said)
    }
}

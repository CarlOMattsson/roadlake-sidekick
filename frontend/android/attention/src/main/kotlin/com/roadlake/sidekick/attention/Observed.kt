package com.roadlake.sidekick.attention

/**
 * What the listener reads about one notification, without Android types. No data class on purpose: nothing may turn one
 * into a string by accident. [content] reads the text only when the protection check asks for it.
 */
class Observed(
    val key: String,
    val packageName: String,
    val otherProfile: Boolean = false,
    val channelId: String? = null,
    val channelName: String? = null,
    val conversation: Boolean = false,
    /** The channel a conversation channel belongs to. */
    val parentChannelId: String? = null,
    /** The channel the app posted to, which Android may have moved into a conversation channel. */
    val postedChannelId: String? = null,
    val messagingStyle: Boolean = false,
    val shortcut: Boolean = false,
    val category: String? = null,
    val ongoing: Boolean = false,
    val noClear: Boolean = false,
    val foregroundService: Boolean = false,
    val insistent: Boolean = false,
    val clearable: Boolean = true,
    val fullScreen: Boolean = false,
    val callStyle: Boolean = false,
    val secret: Boolean = false,
    val groupSummary: Boolean = false,
    val groupKey: String? = null,
    val postedAt: Long = 0,
    /** When it last made a sound or vibrated, as Android's ranking says; 0 when it never did. */
    val alertedAt: Long = 0,
    val content: () -> NotificationText = { NotificationText() },
)

/** The text of one notification, in memory only: [names] are the title, the conversation and the senders. */
class NotificationText(val names: List<String> = emptyList(), val body: List<String> = emptyList())

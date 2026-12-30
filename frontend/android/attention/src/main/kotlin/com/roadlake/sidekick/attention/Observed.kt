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
    /** Android's id of the conversation, as a rule for one names it. */
    val conversationId: String? = null,
    /** Android says that the conversation is an important one. */
    val important: Boolean = false,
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

/**
 * The text of one notification, in memory only. [names] (the title, the conversation and the senders) and [body] are what
 * the protection check reads. [title] and [lines] are the same text as a reader would see it, for the history: nothing is
 * in them that is not in the other two.
 */
class NotificationText(
    val names: List<String> = emptyList(),
    val body: List<String> = emptyList(),
    val title: String? = null,
    val lines: List<String> = emptyList(),
    /** The messages of a conversation notification, each with its own time; null for any other notification. */
    val messages: List<SaidMessage>? = null,
)

/** One message of a conversation as a reader would see it; [line] is null for one without text, such as a picture. */
class SaidMessage(val at: Long, val line: String?)

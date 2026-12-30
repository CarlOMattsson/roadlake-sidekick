package com.roadlake.sidekick.attention

/** A channel or conversation id as long as the counts keep it. */
internal const val MAX_CHANNEL_ID = 200

/** An Android package name. A wildcard is not one. */
private val PACKAGE_NAME = Regex("[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z0-9_]+)*")

private fun requireId(id: String) = require(id.isNotBlank() && id.length <= MAX_CHANNEL_ID) { "id" }

/**
 * What a rule is about (ADR-017 section 4): one app, always, and within it listed channels, one channel or one
 * conversation, by the ids Android gives. There is no way to name every app, a title, a sender or a text.
 */
sealed class Selector {
    abstract val packageName: String

    /** What tells two selectors of one kind and app apart. */
    internal abstract val targetId: String?

    /**
     * The whole app: the channels the owner saw listed when confirming. A channel added later is unknown, except to a rule
     * that protects, which covers the app also when the counts know no channel of it.
     */
    data class App(override val packageName: String, val channels: Set<String>) : Selector() {
        init {
            require(PACKAGE_NAME.matches(packageName)) { "package" }
            require(channels.size <= Bounds.SOURCES) { "channels" }
            channels.forEach { requireId(it) }
        }

        override val targetId: String? get() = null
    }

    data class Channel(override val packageName: String, val channelId: String) : Selector() {
        init {
            require(PACKAGE_NAME.matches(packageName)) { "package" }
            requireId(channelId)
        }

        override val targetId: String get() = channelId
    }

    data class Conversation(override val packageName: String, val conversationId: String) : Selector() {
        init {
            require(PACKAGE_NAME.matches(packageName)) { "package" }
            requireId(conversationId)
        }

        override val targetId: String get() = conversationId
    }

    /** True when a rule for one replaces a rule for the other. */
    fun sameTarget(other: Selector): Boolean =
        javaClass == other.javaClass && packageName == other.packageName && targetId == other.targetId
}

/** What the owner can ask for. Holding back is for Sidekick's own notifications, and removing needs its own record. */
enum class RuleOutcome { PROTECT, PASS, DIGEST }

/** [name] is the channel's, as the owner saw it when confirming: the counts that know it can be deleted on their own. */
data class Rule(val selector: Selector, val outcome: RuleOutcome, val name: String? = null) {
    init {
        val nothing = selector is Selector.App && selector.channels.isEmpty()
        require(outcome == RuleOutcome.PROTECT || !nothing) { "channels" }
    }
}

/** One change, with what it replaced: what undo puts back. */
data class RuleChange(val version: Long, val at: Long, val before: Rule?, val after: Rule?)

/** The owner's rules. [version] rises with every change, also an undone one. */
data class RuleSet(
    val version: Long = 0,
    val paused: Boolean = false,
    val rules: List<Rule> = emptyList(),
    val changes: List<RuleChange> = emptyList(),
)

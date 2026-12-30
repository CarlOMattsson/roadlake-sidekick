package com.roadlake.sidekick.attention

/**
 * What the owner can do about a source: a rule, tried on the last week before it is confirmed, and the way back to what
 * was opened in Android's own settings. Every change here is a tap by the owner. [protectionAdded] is called when more is
 * protected than before.
 */
class Guidance(
    private val controller: AttentionController,
    val rules: RuleBook,
    private val opened: OpenedSettings,
    private val protectionAdded: () -> Unit,
) {
    /**
     * The rule the owner would confirm for a source in the report: its channel, or with [whole] its app with every channel
     * the counts know. Null when there is no such rule: the source or its channel is not known, or the counts cannot be read.
     */
    fun candidate(id: String, whole: Boolean, outcome: RuleOutcome): Rule? {
        val source = controller.sourceOf(id) ?: return null
        val channels = controller.channelsOf(source.packageName) ?: return null
        val channelId = source.channelId
        return when {
            !whole -> channelId?.let { Rule(Selector.Channel(source.packageName, it), outcome, channels[it]) }
            channels.isEmpty() && outcome != RuleOutcome.PROTECT -> null
            else -> Rule(Selector.App(source.packageName, channels.keys), outcome)
        }
    }

    /** What [rule] would have done to the last week. Null when the counts or the rules cannot be read. */
    fun preview(rule: Rule): Preview? = rules.current()?.let { controller.preview(rule, it.rules) }

    /** The names of the channels [selector] lists, as the counts know them; null for one without a name. */
    fun channelNames(selector: Selector.App): List<String?> {
        val names = controller.channelsOf(selector.packageName).orEmpty()
        return selector.channels.map { names[it] }
    }

    fun channelsOf(packageName: String): Int = controller.channelsOf(packageName)?.size ?: 0

    fun confirm(rule: Rule): Boolean = change { rules.set(rule) }

    fun remove(rule: Rule): Boolean = change { rules.remove(rule.selector) }

    fun undo(): Boolean = change { rules.undo() }

    fun pause(paused: Boolean): Boolean = rules.pause(paused)

    /** Null when the list cannot be read now. */
    fun opened(): List<Opened>? = opened.current()

    /** Android's settings for [source] were opened from here. Null when that could not be written down. */
    fun noteOpened(source: SourceRef): Opened? =
        opened.add(source, source.channelId?.let { controller.channelsOf(source.packageName)?.get(it) })

    fun forget(entry: Opened): Boolean = opened.remove(entry)

    /** The rules with their history, and the list of opened settings; the counts stay. */
    fun erase(): Boolean {
        val rulesGone = rules.erase()
        return opened.erase() && rulesGone
    }

    private fun change(action: () -> Boolean): Boolean {
        val before = protecting()
        if (!action()) return false
        if (!before.containsAll(protecting())) protectionAdded()
        return true
    }

    private fun protecting(): Set<Selector> =
        rules.current()?.rules.orEmpty().filter { it.outcome == RuleOutcome.PROTECT }.mapTo(HashSet()) { it.selector }
}

package com.roadlake.sidekick.attention

import java.io.File

/**
 * The owner's rules and the history of their changes, in a sealed file of their own under a key of their own, so that
 * deleting the counts and deleting the rules stay apart. Only the owner's actions change them. A change that cannot be
 * written did not happen, and while the file cannot be read there are no rules and nothing is overwritten.
 */
class RuleBook(directory: File, cipher: AttentionCipher, private val clock: () -> Long, private val log: (AttentionEvent) -> Unit) {
    private val file = SealedFile(directory, "rules", cipher)
    private var loaded: RuleSet? = null

    /** Null when the rules cannot be read now. */
    @Synchronized
    fun current(): RuleSet? {
        loaded?.let { return it }
        val set = when (val result = file.load(RuleCodec::decode)) {
            is SealedFile.Loaded.Found -> result.value

            SealedFile.Loaded.Empty -> RuleSet()

            SealedFile.Loaded.Lost -> RuleSet().also { log(AttentionEvent.STORE_LOST) }

            SealedFile.Loaded.Unavailable -> {
                log(AttentionEvent.STORE_READ_FAILED)
                return null
            }
        }
        loaded = set
        return set
    }

    /** Adds [rule], or replaces the one with the same selector. False when it did not happen. */
    @Synchronized
    fun set(rule: Rule): Boolean = change { current ->
        val before = current.rules.firstOrNull { it.selector.sameTarget(rule.selector) }
        when {
            before == rule -> current
            before == null && current.rules.size >= Bounds.RULES -> null
            else -> current.changed(before, rule, clock())
        }
    }

    @Synchronized
    fun remove(selector: Selector): Boolean = change { current ->
        val before = current.rules.firstOrNull { it.selector.sameTarget(selector) }
        if (before == null) current else current.changed(before, null, clock())
    }

    /** Takes back the latest change that is still in the history. False when there is none or it could not be written. */
    @Synchronized
    fun undo(): Boolean = change { current ->
        val last = current.changes.lastOrNull() ?: return@change null
        current.copy(
            version = current.version + 1,
            rules = current.rules.replaced(last.after, last.before),
            changes = current.changes.dropLast(1),
        )
    }

    /** The one switch for all rules. */
    @Synchronized
    fun pause(paused: Boolean): Boolean = change { if (it.paused == paused) it else it.copy(paused = paused) }

    /** The rules, their history and their key. */
    @Synchronized
    fun erase(): Boolean {
        if (!file.erase()) return false
        loaded = null
        return true
    }

    private fun change(action: (RuleSet) -> RuleSet?): Boolean {
        val before = current() ?: return false
        val after = action(before) ?: return false
        if (after === before) return true
        if (!file.save { RuleCodec.encode(after) }) {
            log(AttentionEvent.STORE_WRITE_FAILED)
            return false
        }
        loaded = after
        return true
    }

    private fun RuleSet.changed(before: Rule?, after: Rule?, at: Long): RuleSet = copy(
        version = version + 1,
        rules = rules.replaced(before, after),
        changes = (changes + RuleChange(version + 1, at, before, after)).takeLast(Bounds.RULE_CHANGES),
    )

    private fun List<Rule>.replaced(old: Rule?, new: Rule?): List<Rule> =
        filterNot { old != null && it.selector.sameTarget(old.selector) } + listOfNotNull(new)
}

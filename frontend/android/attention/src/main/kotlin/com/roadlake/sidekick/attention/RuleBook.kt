package com.roadlake.sidekick.attention

import java.io.File

/**
 * The owner's rules and the history of their changes, in a sealed file of their own under a key of their own, so that
 * deleting the counts and deleting the rules stay apart. Only the owner's actions change them. A change that cannot be
 * written did not happen, and while the file cannot be read there are no rules and nothing is overwritten. [changed] hears
 * of every change that happened, outside the book's lock, with the rules as that change left them. [losing] is asked before
 * rules that can never be read again give way to an empty set, under the book's lock; false keeps them unread.
 */
class RuleBook(
    directory: File,
    cipher: AttentionCipher,
    private val clock: () -> Long,
    log: (AttentionEvent) -> Unit,
    losing: () -> Boolean = { true },
    private val changed: (RuleSet) -> Unit = {},
) {
    private val file =
        SealedValue(SealedFile(directory, "rules", cipher, losing), RuleSet(), RuleCodec::encode, RuleCodec::decode, log)

    /** Null when the rules cannot be read now. */
    fun current(): RuleSet? = file.current()

    /** Adds [rule], or replaces the one with the same selector. False when it did not happen. */
    fun set(rule: Rule): Boolean = change { current ->
        val before = current.rules.firstOrNull { it.selector.sameTarget(rule.selector) }
        when {
            before == rule -> current
            before == null && current.rules.size >= Bounds.RULES -> null
            else -> current.changed(before, rule, clock())
        }
    }

    fun remove(selector: Selector): Boolean = change { current ->
        val before = current.rules.firstOrNull { it.selector.sameTarget(selector) }
        if (before == null) current else current.changed(before, null, clock())
    }

    /** Takes back the latest change that is still in the history. False when there is none or it could not be written. */
    fun undo(): Boolean = change { current ->
        val last = current.changes.lastOrNull() ?: return@change null
        current.copy(
            version = current.version + 1,
            rules = current.rules.replaced(last.after, last.before),
            changes = current.changes.dropLast(1),
        )
    }

    /** The one switch for all rules. */
    fun pause(paused: Boolean): Boolean = change { if (it.paused == paused) it else it.copy(paused = paused) }

    /** The rules, their history and their key. */
    fun erase(): Boolean {
        if (!file.erase()) return false
        changed(RuleSet())
        return true
    }

    private fun change(action: (RuleSet) -> RuleSet?): Boolean {
        var after: RuleSet? = null
        if (!file.change { before -> action(before)?.also { if (it !== before) after = it } }) return false
        after?.let(changed)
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

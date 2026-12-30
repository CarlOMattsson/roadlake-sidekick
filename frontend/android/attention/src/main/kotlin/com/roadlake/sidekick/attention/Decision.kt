package com.roadlake.sidekick.attention

/** Sidekick's own apps. Their notifications are ignored (ADR-017 section 3). */
internal const val OWN_PACKAGE = "com.roadlake.sidekick"

/** [DEFER] holds Sidekick's own optional notifications only: no rule about another app can ask for it. */
enum class Outcome { PROTECT, PASS, DIGEST, DEFER }

/** Why, as a closed list that the owner can be shown. */
enum class Reason {
    OTHER_PROFILE,
    OWN_APP,
    PROTECTED_ANDROID,
    PROTECTED_SENDER,
    PROTECTED_TEXT,
    PROTECTED_CHECK_FAILED,
    PROTECTED_BY_RULE,
    PAUSED,
    PRIORITY,
    CONVERSATION_RULE,
    CHANNEL_RULE,
    APP_RULE,
    TIME_BOUND,
    CONFLICTING_RULES,
    CHANNEL_UNKNOWN,
    NO_RULE,
}

/**
 * The structured fields a decision is made from, and no text. [protectedBy] is the verdict of the protection check, the
 * only reader of text, so that text can make a notification protected and nothing else.
 */
class Subject(
    val packageName: String,
    val channelId: String?,
    val conversationId: String? = null,
    /** The channel a conversation channel belongs to. */
    val parentChannelId: String? = null,
    val protectedBy: ProtectedBy? = null,
    val otherProfile: Boolean = false,
    /** One of the owner's priority people, or a conversation Android calls important. */
    val priority: Boolean = false,
    /** A calendar event or a reminder. */
    val timeBound: Boolean = false,
)

/** [outcome] is null when there is no decision: Android then behaves as usual. [rule] is the owner's rule that decided. */
class Decision(val outcome: Outcome?, val reason: Reason, val rule: Rule? = null)

/**
 * ADR-017 section 4, in this order every time: ignored, protected, priority people, the owner's rules from the most
 * specific selector, the shipped default, and otherwise no decision. Pausing turns every rule off except the owner's
 * additions to the protected ones, which only ever make Sidekick do less.
 */
fun decide(subject: Subject, rules: List<Rule>, paused: Boolean = false): Decision {
    if (subject.otherProfile) return Decision(null, Reason.OTHER_PROFILE)
    if (subject.packageName.startsWith(OWN_PACKAGE)) return Decision(null, Reason.OWN_APP)
    subject.protectedBy?.let { return Decision(Outcome.PROTECT, reasonOf(it)) }
    val ofApp = rules.filter { it.selector.packageName == subject.packageName }
    val protecting = ofApp.filter { it.outcome == RuleOutcome.PROTECT }
    protecting.firstOrNull { protects(it.selector, subject) }?.let { return Decision(Outcome.PROTECT, Reason.PROTECTED_BY_RULE, it) }
    if (paused) return Decision(null, Reason.PAUSED)
    // The channel could not be read, and it may be one that the owner protected.
    if (subject.channelId == null && protecting.any { it.selector is Selector.Channel }) {
        return Decision(null, Reason.CHANNEL_UNKNOWN)
    }
    if (subject.priority) return Decision(Outcome.PASS, Reason.PRIORITY)
    val levels = listOf(
        Reason.CONVERSATION_RULE to ofApp.filter {
            (it.selector as? Selector.Conversation)?.conversationId?.equals(subject.conversationId) == true
        },
        Reason.CHANNEL_RULE to ofApp.filter { (it.selector as? Selector.Channel)?.channelId?.equals(subject.channelId) == true },
        Reason.APP_RULE to ofApp.filter { (it.selector as? Selector.App)?.channels?.contains(subject.channelId) == true },
    )
    levels.firstOrNull { it.second.isNotEmpty() }?.let { (reason, matching) ->
        if (matching.distinctBy { it.outcome }.size > 1) return Decision(null, Reason.CONFLICTING_RULES)
        val rule = matching.first()
        return Decision(outcomeOf(rule.outcome), reason, rule)
    }
    return when {
        subject.timeBound -> Decision(Outcome.PASS, Reason.TIME_BOUND)
        ofApp.any { it.selector is Selector.App } -> Decision(null, Reason.CHANNEL_UNKNOWN)
        else -> Decision(null, Reason.NO_RULE)
    }
}

/** A protected app is protected in every channel, also one that was added later. */
internal fun protects(selector: Selector, subject: Subject): Boolean = when (selector) {
    is Selector.App -> true
    is Selector.Channel -> selector.channelId == subject.channelId || selector.channelId == subject.parentChannelId
    is Selector.Conversation -> selector.conversationId == subject.conversationId
}

private fun outcomeOf(outcome: RuleOutcome): Outcome = when (outcome) {
    RuleOutcome.PROTECT -> Outcome.PROTECT
    RuleOutcome.PASS -> Outcome.PASS
    RuleOutcome.DIGEST -> Outcome.DIGEST
}

private fun reasonOf(by: ProtectedBy): Reason = when (by) {
    ProtectedBy.ANDROID -> Reason.PROTECTED_ANDROID
    ProtectedBy.SENDER -> Reason.PROTECTED_SENDER
    ProtectedBy.TEXT -> Reason.PROTECTED_TEXT
    ProtectedBy.OWNER -> Reason.PROTECTED_BY_RULE
    ProtectedBy.FAILURE -> Reason.PROTECTED_CHECK_FAILED
}

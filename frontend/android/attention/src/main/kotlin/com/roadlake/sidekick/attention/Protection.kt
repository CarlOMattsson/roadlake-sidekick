package com.roadlake.sidekick.attention

enum class ProtectedBy { ANDROID, SENDER, OWNER, TEXT, FAILURE }

sealed class Check {
    class Protected(val by: ProtectedBy) : Check()

    /** Not protected; [text] is what the check read, for the one other question asked of it (ChannelNames). */
    class Clear(val text: NotificationText) : Check()
}

/**
 * The check of ADR-017 section 3: calls, alarms, codes, sign-ins, banks and security are recognised by what Android says,
 * who sent it (the shipped list and the owner's additions, [rules]) and, last, what it says. The first signal that
 * matches decides, and a failure of the check protects. So do rules that cannot be read, [rules] being null: one of them
 * may protect this app.
 */
class Protection(
    private val dialerPackage: () -> String?,
    private val rules: () -> List<Rule>? = { emptyList() },
    private val nanoTime: () -> Long = System::nanoTime,
) {
    fun check(notification: Observed): Check = try {
        when {
            saidByAndroid(notification) -> Check.Protected(ProtectedBy.ANDROID)
            sender(notification.packageName) -> Check.Protected(ProtectedBy.SENDER)
            else -> checkOwner(notification) ?: checkText(notification)
        }
    } catch (_: Exception) {
        Check.Protected(ProtectedBy.FAILURE)
    } catch (_: StackOverflowError) {
        // The regular expression engine's way of giving up on a text.
        Check.Protected(ProtectedBy.FAILURE)
    }

    /** The shipped list alone: the app is protected whatever it sends and whatever the owner says. A failure protects. */
    fun protectsApp(packageName: String): Boolean = try {
        sender(packageName)
    } catch (_: Exception) {
        true
    }

    private fun sender(packageName: String): Boolean = ProtectedSenders.matches(packageName, dialerPackage())

    /** Before the text, which is not read for what the owner protected. A pause does not turn this off. */
    private fun checkOwner(n: Observed): Check? {
        val all = rules() ?: return Check.Protected(ProtectedBy.FAILURE)
        val protecting = all.filter { it.outcome == RuleOutcome.PROTECT && it.selector.packageName == n.packageName }
        if (protecting.isEmpty()) return null
        // The channel it was posted to too: Android may have moved it into a conversation's own.
        val channels = listOfNotNull(n.channelId, n.parentChannelId, n.postedChannelId).map { it.take(MAX_CHANNEL_ID) }
        val matches = protecting.any { rule ->
            // A channel that could not be read may be the protected one.
            channels.isEmpty() || channels.any { protects(rule.selector, Subject(n.packageName, it)) }
        }
        return if (matches) Check.Protected(ProtectedBy.OWNER) else null
    }

    private fun saidByAndroid(n: Observed): Boolean = n.category in PROTECTED_CATEGORIES || n.ongoing || n.noClear ||
        n.foregroundService || n.insistent || !n.clearable || n.fullScreen || n.callStyle || n.secret

    private fun checkText(notification: Observed): Check {
        // Compiling the patterns, once in a process, is not the cost of this text and must not use up its budget.
        ProtectedText.prepare()
        val started = nanoTime()
        val text = notification.content()
        val fields = text.names + text.body
        if (fields.sumOf { it.length } > MAX_CHECKED_CHARS) return Check.Protected(ProtectedBy.FAILURE)
        // One string, so that "Verification code" in the title and the digits in the body are seen together.
        val matched = ProtectedText.matches(fields.joinToString("\n"))
        return when {
            nanoTime() - started > BUDGET_NANOS -> Check.Protected(ProtectedBy.FAILURE)
            matched -> Check.Protected(ProtectedBy.TEXT)
            else -> Check.Clear(text)
        }
    }

    private companion object {
        const val MAX_CHECKED_CHARS = 8_000
        const val BUDGET_NANOS = 100_000_000L

        /** Notification.CATEGORY_* by value; the car categories are spelled out because they are newer than minSdk. */
        val PROTECTED_CATEGORIES = setOf(
            "call", "missed_call", "voicemail", "alarm", "stopwatch", "navigation", "transport", "progress", "service", "sys", "err",
            "status", "location_sharing", "workout", "car_emergency", "car_warning", "car_information",
        )
    }
}

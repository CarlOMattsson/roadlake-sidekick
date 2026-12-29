package com.roadlake.sidekick.attention

enum class ProtectedBy { ANDROID, SENDER, TEXT, FAILURE }

sealed class Check {
    class Protected(val by: ProtectedBy) : Check()

    /** Not protected; [text] is what the check read, for the one other question asked of it (ChannelNames). */
    class Clear(val text: NotificationText) : Check()
}

/**
 * The check of ADR-017 section 3: calls, alarms, codes, sign-ins, banks and security are recognised by what Android says,
 * who sent it and, last, what it says. The first signal that matches decides, and a failure of the check protects.
 */
class Protection(private val dialerPackage: () -> String?, private val nanoTime: () -> Long = System::nanoTime) {
    fun check(notification: Observed): Check = try {
        when {
            saidByAndroid(notification) -> Check.Protected(ProtectedBy.ANDROID)
            sender(notification.packageName) -> Check.Protected(ProtectedBy.SENDER)
            else -> checkText(notification)
        }
    } catch (_: Exception) {
        Check.Protected(ProtectedBy.FAILURE)
    } catch (_: StackOverflowError) {
        // The regular expression engine's way of giving up on a text.
        Check.Protected(ProtectedBy.FAILURE)
    }

    /** Signal 2 alone: the app is protected whatever it sends. A failure protects. */
    fun protectsApp(packageName: String): Boolean = try {
        sender(packageName)
    } catch (_: Exception) {
        true
    }

    private fun sender(packageName: String): Boolean = ProtectedSenders.matches(packageName, dialerPackage())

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

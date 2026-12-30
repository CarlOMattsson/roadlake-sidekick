package com.roadlake.sidekick.attention

import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** NB-09 and #93: notification text reaches neither the store, the report nor the log. */
class LeakTest {
    @get:Rule
    val folder = TemporaryFolder()

    @Test
    fun `marked text is in nothing that is kept, shown or logged`() {
        val harness = Harness(folder.newFolder("attention"))
        val controller = harness.controller
        controller.connected(emptyList())
        val marks = listOf("MARK-TITLE", "MARK-BODY", "MARK-SENDER", "MARK-KEY", "MARK-TAG", "MARK-CODE 482913")
        controller.posted(
            observed(
                key = "0|x|1|MARK-KEY|1",
                groupKey = "MARK-TAG",
                names = listOf("MARK-TITLE", "MARK-SENDER"),
                body = listOf("MARK-BODY"),
            ),
        )
        controller.posted(observed(key = "protected", body = listOf("Your verification code MARK-CODE 482913")))
        controller.posted(observed(key = "broken", content = { throw IllegalStateException("MARK-BODY") }))
        controller.flush()
        harness.cipher.failWrites = true
        controller.posted(observed(key = "after", body = listOf("MARK-BODY")))
        controller.flush()
        harness.cipher.failWrites = false
        controller.flush()

        val report = harness.report()
        val shown = report.toString() + report.sources.joinToString { "${it.id} ${it.packageName} ${it.channelId} ${it.channelName}" }
        val everything = harness.storedText() + shown + harness.logged.joinToString()
        for (mark in marks + "MARK-" + "482913") assertTrue("$mark leaked", mark !in everything)
    }

    @Test
    fun `names, ids and short senders of a conversation are in nothing that is kept, shown or logged`() {
        val conversations = listOf(
            // Channel name, channel id, sender.
            Triple("MARK-NAME Robin", "MARK-ID-1", "MARK-NAME Robin"),
            Triple("MARK-NAME Kim", "chat_+46700000009", "Qz"),
            Triple("Qz", "MARK-ID-2", "Qz"),
        )
        for (childFirst in listOf(true, false)) {
            for ((channelName, channelId, sender) in conversations) {
                val harness = Harness(folder.newFolder())
                harness.controller.connected(emptyList())
                val child = observed(
                    key = "child",
                    channelId = channelId,
                    channelName = channelName,
                    category = "msg",
                    names = listOf(sender),
                )
                val summary = observed(
                    key = "summary",
                    channelId = channelId,
                    channelName = channelName,
                    groupSummary = true,
                    names = listOf("Example Chat"),
                )
                for (notification in if (childFirst) listOf(child, summary) else listOf(summary, child)) {
                    harness.controller.posted(notification)
                    harness.controller.flush()
                }
                harness.newProcess().connected(listOf(summary))
                harness.controller.flush()

                val report = harness.report()
                val shown = report.sources.joinToString {
                    "${it.channelId} ${it.channelName} ${harness.controller.sourceOf(it.id)?.channelId}"
                }
                val everything = harness.storedText() + report + shown + harness.logged.joinToString()
                for (mark in listOf("MARK-", "Qz", "+4670")) {
                    assertTrue("$mark leaked, child first $childFirst, $channelId", mark !in everything)
                }
            }
        }
    }
}

/** NB-09 with the history on: its text is in the sealed files and nowhere else, and never in a log. */
class HistoryLeakTest {
    @get:Rule
    val folder = TemporaryFolder()

    @Test
    fun `no text reaches the log, the counts or a digest's post, also when writes and reads fail`() {
        val harness = HistoryHarness(folder.newFolder("history"))
        harness.on()
        harness.post(text = "MARK-BODY")
        harness.history.posted(observed(key = "broken", content = { throw IllegalStateException("MARK-FAIL") }))
        harness.history.flush()
        val day = harness.ciphers.keys.single { it.startsWith("day_") }
        harness.ciphers.getValue(day).failWrites = true
        harness.post("two", text = "MARK-MORE", change = MINUTE)
        harness.history.flush()
        harness.run()
        harness.ciphers.getValue(day).failWrites = false
        harness.ciphers.getValue(day).unavailable = true
        harness.newProcess().digest()
        val said = harness.logged.joinToString() + harness.shown.joinToString() + harness.preferences.lastEventAt
        assertTrue("MARK-" !in said)
        assertTrue(harness.logged.isNotEmpty())
    }
}

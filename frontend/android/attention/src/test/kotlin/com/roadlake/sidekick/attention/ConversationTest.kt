package com.roadlake.sidekick.attention

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/**
 * A conversation channel is often named after a person: neither its name nor its id is kept, whatever order the
 * notifications of the conversation arrive in, also after a restart.
 */
class ConversationTest {
    @get:Rule
    val folder = TemporaryFolder()

    private fun harness(): Harness = Harness(folder.newFolder()).also { it.controller.connected(emptyList()) }

    private val name = "Robin Example"
    private val channel = "person-4711"

    /** One message of a conversation, with what an app says about it. */
    private fun child(
        key: String = "child",
        channelId: String = channel,
        channelName: String = name,
        postedAt: Long = NOON,
        conversation: Boolean = true,
    ) = observed(
        key = key,
        channelId = channelId,
        channelName = channelName,
        conversation = conversation,
        groupKey = "g",
        postedAt = postedAt,
        alertedAt = postedAt,
        names = listOf(name),
    )

    /** The group summary of the same channel: none of the flags, and a title that names nobody. */
    private fun summary(postedAt: Long = NOON, packageName: String = "com.example.chat") = observed(
        key = "summary",
        packageName = packageName,
        channelId = channel,
        channelName = name,
        groupKey = "g",
        groupSummary = true,
        postedAt = postedAt,
        alertedAt = postedAt,
        names = listOf("Example Chat"),
    )

    private fun assertNothingKept(harness: Harness, vararg marks: String) {
        harness.controller.flush()
        val stored = harness.storedText()
        val report = harness.report()
        val shown = report.sources.joinToString { "${it.packageName} ${it.channelId} ${it.channelName}" }
        val refs = report.sources.joinToString { "${harness.controller.sourceOf(it.id)?.channelId}" }
        for (mark in marks) assertTrue("$mark kept", mark !in stored + shown + refs)
    }

    /** What the screen would show, without the ids, which differ with the key of each store. */
    private fun shape(harness: Harness) = harness.report().let { report ->
        report.today to report.sources.map {
            listOf(it.channelId, it.channelName, it.conversation, it.today, it.week, it.opened, it.advice)
        }
    }

    @Test
    fun `each sign of a conversation keeps neither the channel's name nor its id`() {
        val signs = mapOf(
            "conversation" to observed(channelId = channel, channelName = name, conversation = true),
            "category" to observed(channelId = channel, channelName = name, category = "msg"),
            "messaging style" to observed(channelId = channel, channelName = name, messagingStyle = true),
            "shortcut" to observed(channelId = channel, channelName = name, shortcut = true),
            "parent channel" to observed(channelId = channel, channelName = name, parentChannelId = "parent-42"),
        )
        for ((sign, notification) in signs) {
            val harness = harness()
            harness.controller.posted(notification)
            val source = harness.report().sources.single()
            assertNull(sign, source.channelId)
            assertNull(sign, source.channelName)
            assertTrue(sign, source.conversation)
            assertEquals(sign, 1, source.week.received)
            assertNothingKept(harness, name, channel, "parent-42")
        }
    }

    @Test
    fun `a summary without flags after a conversation keeps nothing`() {
        val harness = harness()
        harness.controller.posted(child())
        harness.controller.posted(summary())
        assertNull(harness.report().sources.single().channelId)
        assertNothingKept(harness, name, channel)
    }

    @Test
    fun `a summary that came first is folded into the app when the conversation shows, with the same counts`() {
        val childFirst = harness()
        childFirst.controller.posted(child())
        childFirst.controller.posted(summary())
        val summaryFirst = harness()
        summaryFirst.controller.posted(summary())
        summaryFirst.controller.posted(child())
        assertEquals(shape(childFirst), shape(summaryFirst))
        assertEquals(Totals(received = 1, interruptions = 1), summaryFirst.report().today)
        assertNothingKept(summaryFirst, name, channel)
    }

    @Test
    fun `folding keeps the counts of earlier days and of what is still on screen`() {
        val harness = harness()
        val controller = harness.controller

        // Without any sign of a conversation and with a title that names nobody, the channel is kept at first.
        fun plain(key: String) =
            observed(key = key, channelId = channel, channelName = name, postedAt = harness.now, alertedAt = harness.now)
        controller.posted(observed(key = "app", channelId = null, channelName = null, alertedAt = NOON))
        controller.posted(plain("one"))
        harness.now += 24 * HOUR
        controller.posted(plain("two"))
        controller.posted(child(postedAt = harness.now))
        controller.removed("one", clicked = true)
        controller.removed("two", clicked = true)
        val source = harness.report().sources.single()
        assertEquals(Totals(received = 4, interruptions = 4), source.week)
        assertEquals(Totals(received = 2, interruptions = 2), source.today)
        assertEquals(2, source.opened)
        assertNothingKept(harness, name, channel)
    }

    @Test
    fun `a channel once personal stays so after a restart`() {
        val harness = harness()
        harness.controller.posted(child())
        harness.controller.flush()
        harness.newProcess().connected(emptyList())
        harness.controller.posted(observed(key = "plain", channelId = channel, channelName = name))
        assertNull(harness.report().sources.single().channelId)
        assertNothingKept(harness, name, channel)
    }

    /** The decoded counts without the one thing a protected notification may change: the number of them. */
    private fun allButProtected(harness: Harness): String {
        harness.controller.flush()
        val sealed = File(harness.directory, "counts.bin").readBytes()
        val state = LedgerCodec.decode(String(harness.cipher.open(sealed)!!, Charsets.UTF_8))
        state.days.values.forEach { it.protected = 0 }
        state.days.values.removeAll { it.rows.isEmpty() }
        return LedgerCodec.encode(state)
    }

    private val code = listOf("Your code is 482913")

    /** A message of a conversation that shows every sign of one, protected in each of the ways. */
    private fun protectedMessages(): Map<String, Observed> {
        fun message(packageName: String = "com.example.chat", ongoing: Boolean = false, body: List<String> = listOf("Hi")) = observed(
            key = "protected",
            packageName = packageName,
            channelId = channel,
            channelName = name,
            conversation = true,
            parentChannelId = "parent-42",
            messagingStyle = true,
            shortcut = true,
            category = "msg",
            ongoing = ongoing,
            names = listOf(name),
            body = body,
        )
        return mapOf(
            "sender" to message(packageName = "com.bankid.bus"),
            "Android" to message(ongoing = true),
            "text" to message(body = code),
        )
    }

    @Test
    fun `a protected notification changes nothing that is kept but the number of them`() {
        for ((by, message) in protectedMessages()) {
            val harness = harness()
            // The same channel, from a notification that says nothing about a conversation.
            harness.controller.posted(observed(key = "plain", channelId = channel, channelName = name))
            val before = allButProtected(harness)
            harness.controller.posted(message)
            assertEquals(by, 1, harness.report().today.protected)
            assertEquals(by, before, allButProtected(harness))
        }
    }

    @Test
    fun `a tap on a notification that has become protected is not counted`() {
        val harness = harness()
        val controller = harness.controller
        controller.posted(observed(key = "k", body = listOf("Hi")))
        controller.posted(observed(key = "k", body = code))
        controller.removed("k", clicked = true)
        assertEquals(0, harness.report().sources.single().opened)
    }

    @Test
    fun `a protected message and an unprotected summary of its channel keep neither name nor id`() {
        for ((by, message) in protectedMessages()) {
            val summary = summary(packageName = message.packageName)
            for (order in listOf(listOf(message, summary), listOf(summary, message))) {
                val harness = harness()
                order.forEach { harness.controller.posted(it) }
                // The summary of a protected sender is protected as well.
                assertEquals(by, if (by == "sender") 2 else 1, harness.report().today.protected)
                assertNothingKept(harness, name, channel, "parent-42")
            }
        }
    }

    @Test
    fun `a group summary is counted under its app, never with a channel`() {
        val harness = harness()
        harness.controller.posted(
            observed(channelId = "news", channelName = "News", groupKey = "g", groupSummary = true, alertedAt = NOON),
        )
        val source = harness.report().sources.single()
        assertNull(source.channelId)
        assertNull(source.channelName)
        assertEquals(1, source.today.interruptions)
        assertNothingKept(harness, "news", "News")
    }

    @Test
    fun `in a snapshot the sound of a group goes to the channel of its message, whichever is listed first`() {
        val message = observed(key = "c", channelId = "news", channelName = "News", groupKey = "g", alertedAt = NOON)
        val summary = observed(key = "s", channelId = "news", groupKey = "g", groupSummary = true, alertedAt = NOON)
        for (order in listOf(listOf(message, summary), listOf(summary, message))) {
            val harness = Harness(folder.newFolder())
            harness.controller.connected(emptyList())
            harness.controller.connected(order)
            val source = harness.report().sources.single()
            assertEquals("news", source.channelId)
            assertEquals(1, source.today.interruptions)
        }
    }

    @Test
    fun `a channel named as a whole word of the title or sender is not kept`() {
        val harness = harness()
        harness.controller.posted(observed(channelId = "c-17", channelName = "Robin", names = listOf("Robin Example")))
        assertNull(harness.report().sources.single().channelId)
        assertNothingKept(harness, "c-17", "Robin")

        val part = harness()
        part.controller.posted(observed(channelId = "c-18", channelName = "Rob", names = listOf("Robin Example")))
        assertEquals("Rob", part.report().sources.single().channelName)
    }

    @Test
    fun `the channel a conversation channel belongs to is personal too`() {
        val harness = harness()
        val controller = harness.controller
        controller.posted(
            observed(key = "s", channelId = "parent-42", channelName = name),
        )
        controller.posted(
            observed(key = "c", channelId = channel, channelName = name, parentChannelId = "parent-42", postedChannelId = null),
        )
        controller.posted(observed(key = "s2", channelId = "parent-42", channelName = name))
        assertNull(harness.report().sources.single().channelId)
        assertNothingKept(harness, name, channel, "parent-42")
    }

    @Test
    fun `the channel the app posted to is personal when Android moved the message out of it`() {
        val harness = harness()
        harness.controller.posted(observed(key = "c", channelId = channel, conversation = true, postedChannelId = "posted-99"))
        harness.controller.posted(observed(key = "s", channelId = "posted-99", channelName = name))
        assertNull(harness.report().sources.single().channelId)
        assertNothingKept(harness, name, channel, "posted-99")
    }

    @Test
    fun `a short sender's name in a channel is not kept, the same letters inside a word are`() {
        val named = harness()
        named.controller.posted(observed(channelId = "chat_bo", channelName = "Bo", names = listOf("Bo")))
        assertNull(named.report().sources.single().channelId)
        assertNothingKept(named, "chat_bo", "\"Bo\"")

        val word = harness()
        word.controller.posted(observed(channelId = "about", channelName = "About boats", names = listOf("Bo")))
        assertEquals("About boats", word.report().sources.single().channelName)
    }

    @Test
    fun `a channel id or name that holds a phone number or an address is not kept`() {
        for (id in listOf("chat_+46700000001", "chat 0700000002", "46700000003@chat.example", "robin@example.org")) {
            val harness = harness()
            harness.controller.posted(observed(channelId = id, channelName = id, names = listOf("Example Chat")))
            assertNull(id, harness.report().sources.single().channelId)
            assertNothingKept(harness, id)
        }
        val ordinary = harness()
        ordinary.controller.posted(observed(channelId = "channel_1650000000000", channelName = "News"))
        assertEquals("News", ordinary.report().sources.single().channelName)
    }

    @Test
    fun `personal channels have a bound, after which no channel is kept`() {
        val harness = harness()
        for (index in 0..Bounds.PERSONAL_CHANNELS) {
            harness.controller.posted(observed(key = "k$index", channelId = "p$index", conversation = true))
        }
        harness.controller.posted(observed(key = "later", packageName = "com.example.other", channelId = "person-9", channelName = name))
        assertEquals(Bounds.PERSONAL_CHANNELS + 2, harness.report().today.received)
        assertTrue(harness.report().sources.all { it.channelId == null && it.channelName == null })
        assertNothingKept(harness, name, "person-9")
    }

    @Test
    fun `counts stored before personal channels were marked lose every channel when they are read`() {
        val harness = Harness(folder.newFolder())
        val old = """{"v":1,"salt":"00","since":$NOON,"aliveAt":$NOON,"connected":true,"gaps":[],"full":false,
            "sources":[{"p":"com.example.chat","c":"$channel","n":"$name","conversation":true,"timeBound":false},
            {"p":"com.example.chat","conversation":false,"timeBound":false},
            {"p":"com.example.chat","c":"chat_+46700000001","conversation":false,"timeBound":false},
            {"p":"com.example.shop","c":"offers","n":"Offers","conversation":false,"timeBound":false},
            {"p":"com.example.mail","conversation":false,"timeBound":false},
            {"p":"com.example.mail","c":"thread-7","n":"MARK-OLD Kim","conversation":false,"timeBound":false}],
            "days":[{"d":${NOON / (24 * HOUR)},"protected":2,"rows":[[0,3,2,1],[1,1,1,0],[2,1,0,0],[3,5,4,0],[5,2,2,0]]}],
            "active":[{"k":"abc","s":0,"at":$NOON,"summary":false}]}"""
        File(harness.directory, "counts.bin").writeBytes(harness.cipher.seal(old.toByteArray(Charsets.UTF_8)))
        harness.controller.connected(emptyList())
        val report = harness.report()
        assertEquals(Totals(received = 12, interruptions = 9, protected = 2), report.today)
        val chat = report.sources.single { it.packageName == "com.example.chat" }
        assertNull(chat.channelId)
        assertEquals(Totals(received = 5, interruptions = 3), chat.week)
        assertEquals(1, chat.opened)
        // Which channel named a person cannot be told afterwards: the sender names are not stored.
        assertTrue(report.sources.all { it.channelId == null && it.channelName == null })
        assertTrue(!report.sources.single { it.packageName == "com.example.shop" }.conversation)
        assertNothingKept(harness, name, channel, "chat_+46700000001", "MARK-OLD", "thread-7", "Offers")
    }

    @Test
    fun `old names are taken away also while the counting is stopped, without anything being counted`() {
        val harness = Harness(folder.newFolder())
        val old = """{"v":1,"salt":"00","since":$NOON,"aliveAt":$NOON,"connected":false,"gaps":[],"full":false,
            "sources":[{"p":"com.example.chat","c":"$channel","n":"$name","conversation":false,"timeBound":false}],
            "days":[],"active":[]}"""
        File(harness.directory, "counts.bin").writeBytes(harness.cipher.seal(old.toByteArray(Charsets.UTF_8)))
        harness.settings.paused = true
        harness.controller.tidy()
        for (mark in listOf(name, channel)) assertTrue("$mark kept", mark !in harness.storedText())
        assertEquals(Totals(), harness.report().today)
    }

    @Test
    fun `a channel that names nobody keeps its name over a restart`() {
        val harness = harness()
        harness.controller.posted(observed(channelId = "news", channelName = "News"))
        harness.controller.flush()
        harness.newProcess().connected(emptyList())
        assertEquals("News", harness.report().sources.single().channelName)
    }
}

package com.roadlake.sidekick.attention

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** ADR-017 sections 2 and 3: consent, what is stored and never stored, bounds, expiry and deletion. */
class HistoryTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val harness by lazy { HistoryHarness(folder.newFolder("history")) }
    private val history get() = harness.history

    @Test
    fun `nothing is stored until the owner turns the history on`() {
        harness.post(text = "MARK-BODY")
        history.connected(listOf(harness.offer(text = "MARK-BODY")))
        history.flush()
        assertEquals(HistoryState.OFF, history.state())
        assertEquals(emptyList<String>(), harness.files())
        assertEquals(emptyList<DigestGroup>(), history.digest())
        assertNull(history.nextRunAt(UTC))
    }

    @Test
    fun `what was posted before it was turned on is not stored, also not from the snapshot`() {
        val before = harness.offer("old", "MARK-OLD")
        harness.now += MINUTE
        harness.on()
        history.connected(listOf(before))
        harness.post("new", change = MINUTE)
        history.flush()
        assertEquals(1, harness.items().size)
        assertTrue("MARK-OLD" !in harness.stored())
    }

    @Test
    fun `a collected notification is kept with its title and text and is there after a restart`() {
        harness.on()
        harness.post()
        history.flush()
        harness.newProcess()
        val group = harness.history.digest()!!.single()
        assertEquals(EXAMPLE, group.packageName)
        assertEquals("Offers", group.channelName)
        val item = group.items.single()
        assertEquals("Weekend offer", item.title)
        assertEquals(listOf("Half price this week"), item.lines)
        assertTrue(item.waiting && item.onScreen)
        assertEquals(EXAMPLE, harness.history.appOf(item.id))
    }

    @Test
    fun `the text is bounded and keeps the newest lines of a conversation`() {
        harness.on()
        val lines = (1..40).map { "message $it " + "x".repeat(40) }
        val notification = observed(
            packageName = EXAMPLE,
            channelId = "offers",
            postedAt = harness.now,
            content = { NotificationText(listOf("Chat"), lines, "Chat", lines) },
        )
        harness.post(notification = notification)
        val item = harness.items().single()
        assertTrue((item.title!!.length + item.lines.sumOf { it.length }) <= 1_000)
        assertEquals(lines.last(), item.lines.last())
        assertTrue(item.lines.size < lines.size)
    }

    @Test
    fun `protected notifications are never written, whichever signal says so`() {
        harness.on()
        val failing = observed(key = "f", packageName = EXAMPLE, channelId = "offers", postedAt = harness.now) {
            throw IllegalStateException("MARK-FAIL")
        }
        val protected = listOf(
            observed(key = "a", packageName = EXAMPLE, channelId = "offers", category = "alarm", body = listOf("MARK-A")),
            observed(key = "b", packageName = "com.example.bank", body = listOf("MARK-B")),
            observed(key = "c", packageName = EXAMPLE, channelId = "offers", body = listOf("MARK-C Your code is 482913")),
            failing,
        )
        protected.forEach { history.posted(it) }
        history.connected(protected)
        history.flush()
        assertTrue(harness.items().isEmpty())
        val stored = harness.stored()
        for (mark in listOf("MARK-", "482913", "com.example.bank")) assertTrue("$mark stored", mark !in stored)
    }

    @Test
    fun `an update that turns protected takes the stored entry with it`() {
        harness.on()
        harness.post(text = "MARK-FIRST")
        history.flush()
        harness.post(text = "Your verification code is 482913", change = MINUTE)
        assertTrue(harness.items().isEmpty())
        assertTrue("MARK-FIRST" !in harness.stored())
    }

    @Test
    fun `what the owner protects is deleted and stays out, and without readable rules nothing is stored`() {
        harness.on()
        harness.post("one")
        history.flush()
        harness.rules = RuleSet(version = 2, rules = listOf(COLLECT, Rule(Selector.Channel(EXAMPLE, "offers"), RuleOutcome.PROTECT)))
        assertTrue(harness.items().isEmpty())
        harness.post("two", change = MINUTE)
        history.flush()
        assertTrue("Weekend offer" !in harness.stored())
        harness.rules = null
        harness.post("three", change = MINUTE)
        history.flush()
        assertTrue("Weekend offer" !in harness.stored())
    }

    @Test
    fun `a conversation that cannot be told apart from a protected one is not stored`() {
        harness.rules = RuleSet(version = 1, rules = listOf(Rule(Selector.Conversation(EXAMPLE, "friend"), RuleOutcome.PROTECT)))
        harness.on()
        history.posted(observed(packageName = EXAMPLE, conversation = true, postedAt = harness.now, body = listOf("MARK-TALK")))
        history.flush()
        assertTrue("MARK-TALK" !in harness.stored())
    }

    private fun talk(conversationId: String?, text: String, channel: String = "offers") = Observed(
        key = "talk",
        packageName = EXAMPLE,
        channelId = channel,
        channelName = channel,
        conversation = true,
        conversationId = conversationId,
        postedAt = harness.now,
        content = { NotificationText(listOf("Chat"), listOf(text), "Chat", listOf(text)) },
    )

    private fun protect(selector: Selector) = RuleSet(version = 2, rules = listOf(COLLECT, Rule(selector, RuleOutcome.PROTECT)))

    @Test
    fun `an update that moves to another conversation takes the entry there, so that protecting it deletes it`() {
        harness.on()
        history.posted(talk("x", "from x"))
        harness.now += MINUTE
        history.posted(talk("y", "MARK-FROM-Y"))
        history.flush()
        harness.rules = protect(Selector.Conversation(EXAMPLE, "y"))
        assertTrue(harness.items().isEmpty())
        assertTrue("MARK-FROM-Y" !in harness.stored())
    }

    @Test
    fun `an update that moves to a collected channel is decided on that channel`() {
        harness.on()
        history.posted(talk("x", "first", channel = "other"))
        harness.now += MINUTE
        history.posted(talk("x", "second"))
        assertEquals(listOf("second"), harness.items().single().lines)
        assertEquals("offers", history.digest()!!.single().channelId)
    }

    @Test
    fun `a stored conversation without an id is deleted when a conversation of its app is protected`() {
        harness.on()
        history.posted(talk(null, "MARK-UNKNOWN"))
        history.flush()
        harness.rules = protect(Selector.Conversation(EXAMPLE, "y"))
        assertTrue(harness.items().isEmpty())
        assertTrue("MARK-UNKNOWN" !in harness.stored())
    }

    @Test
    fun `protecting deletes at once, also when it is undone before anything else happens`() {
        val book = RuleBook(folder.newFolder("rules"), FakeCipher(), { harness.now }, {}) { harness.history.rulesChanged(it) }
        check(book.set(COLLECT))
        harness.book = book
        harness.on()
        harness.post(text = "MARK-PROTECTED")
        history.flush()
        check(book.set(Rule(Selector.Channel(EXAMPLE, "offers"), RuleOutcome.PROTECT)))
        check(book.undo())
        assertTrue(harness.items().isEmpty())
        assertTrue("MARK-PROTECTED" !in harness.stored())
    }

    /** Rules over a file of their own that protect what the harness posts, read by a new process. */
    private fun protecting(cipher: FakeCipher): RuleBook {
        val directory = folder.newFolder("rules")
        val book = { RuleBook(directory, cipher, { harness.now }, {}, losing = harness.preferences::loseRules) }
        check(book().set(COLLECT))
        check(book().set(Rule(Selector.Channel(EXAMPLE, "private"), RuleOutcome.PROTECT)))
        return book()
    }

    private fun private(text: String) = observed(
        key = "private",
        packageName = EXAMPLE,
        channelId = "private",
        postedAt = harness.now,
        body = listOf(text),
    )

    @Test
    fun `lost rules turn the history off before the next notification, and delete what was kept`() {
        val cipher = FakeCipher()
        harness.on()
        harness.post(text = "MARK-KEPT")
        history.flush()
        harness.book = protecting(cipher)
        cipher.lost = true
        harness.newProcess().posted(private("MARK-PROTECTED"))
        assertFalse(harness.history.on)
        assertTrue(harness.preferences.rulesLost)
        harness.history.flush()
        assertEquals(emptyList<String>(), harness.files())
        // The consent is asked for again, and given beside the word that the rules are gone.
        assertTrue(harness.history.turnOn())
        assertFalse(harness.preferences.rulesLost)
    }

    @Test
    fun `lost rules that cannot be noted stay unread, and nothing is stored`() {
        val cipher = FakeCipher()
        val book = protecting(cipher)
        harness.on()
        harness.book = book
        cipher.lost = true
        harness.preferences.failWrites = true
        history.posted(private("MARK-PROTECTED"))
        assertNull(book.current())
        assertTrue(harness.files().none { it.startsWith("day_") })
        harness.preferences.failWrites = false
        history.posted(private("MARK-PROTECTED"))
        assertFalse(history.on)
        assertEquals(emptyList<String>(), harness.files())
    }

    @Test
    fun `the history is not turned on over rules that are found lost right then`() {
        val cipher = FakeCipher()
        harness.book = protecting(cipher)
        cipher.lost = true
        assertFalse(history.turnOn())
        assertFalse(history.on)
        assertTrue(harness.preferences.rulesLost)
        assertTrue(history.turnOn())
    }

    @Test
    fun `a switch or a time that could not be written is not said to be saved`() {
        harness.preferences.failWrites = true
        assertFalse(history.turnOn())
        assertFalse(history.setTimes(DigestTimes(60, 120)))
        assertEquals(DigestTimes(), history.times)
        harness.preferences.failWrites = false
        harness.on()
        harness.preferences.failWrites = true
        assertFalse(history.turnOff())
    }

    private fun chat(vararg messages: Pair<Long, String>) = observed(
        key = "chat",
        packageName = EXAMPLE,
        channelId = "offers",
        postedAt = harness.now,
        content = {
            val lines = messages.map { "Kim: ${it.second}" }
            NotificationText(
                listOf("Kim"),
                messages.map { it.second },
                "Kim",
                lines,
                messages.map { SaidMessage(it.first, "Kim: ${it.second}") },
            )
        },
    )

    @Test
    fun `messages from before the history was on, or before it was deleted, are not stored`() {
        val old = harness.now to "MARK-OLDER"
        harness.now += MINUTE
        harness.on()
        history.posted(chat(old, harness.now to "newer"))
        assertEquals(listOf("Kim: newer"), harness.items().single().lines)
        val deleted = harness.now to "MARK-DELETED"
        harness.now += MINUTE
        history.delete()
        harness.now += MINUTE
        history.connected(listOf(chat(old, deleted)))
        assertTrue(harness.items().isEmpty())
        history.posted(chat(old, deleted, harness.now to "latest"))
        history.flush()
        assertEquals(listOf("Kim: latest"), harness.items().single().lines)
        assertTrue("MARK-" !in harness.stored())
    }

    @Test
    fun `an old message is still checked for protection`() {
        harness.on()
        history.posted(chat(harness.now - HOUR to "Your verification code is 482913", harness.now to "newer"))
        assertTrue(harness.items().isEmpty())
    }

    private fun dayLength() = harness.directory.listFiles()!!.single { it.name.startsWith("day_") }.length()

    /** A byte limit under what is stored: nothing new fits, and no entry may grow by text. */
    private fun fill() {
        history.flush()
        harness.limits = HistoryLimits(bytes = dayLength() - 30)
        harness.newProcess()
    }

    @Test
    fun `in a full store what was delivered stays delivered after a restart`() {
        harness.on()
        harness.post("one")
        fill()
        harness.runAt(12)
        harness.newProcess()
        harness.runAt(17, 30)
        assertEquals(1, harness.shown.size)
    }

    @Test
    fun `in a full store an opened or withdrawn notification stays so after a restart`() {
        harness.on()
        harness.post("one")
        harness.post("two", change = MINUTE)
        fill()
        harness.history.removed("one", Removal.OPENED)
        harness.history.removed("two", Removal.WITHDRAWN)
        harness.newProcess()
        assertTrue(harness.items().isEmpty())
    }

    @Test
    fun `a day that has expired is deleted by its name, also when it cannot be read`() {
        harness.on()
        harness.post()
        history.flush()
        val day = harness.ciphers.keys.single { it.startsWith("day_") }
        harness.ciphers.getValue(day).unavailable = true
        harness.now += RETENTION_MILLIS + 3 * 24 * HOUR
        harness.newProcess()
        assertEquals(HistoryState.ON, harness.history.state())
        assertTrue(harness.files().none { it.startsWith("day_") })
    }

    @Test
    fun `summaries, other profiles and Sidekick's own are not stored, and other sources are kept but not collected`() {
        harness.on()
        history.posted(harness.offer("s").let { observed(key = "s", packageName = EXAMPLE, groupSummary = true, postedAt = harness.now) })
        history.posted(observed(key = "p", otherProfile = true, postedAt = harness.now, body = listOf("MARK-OTHER")))
        history.posted(observed(key = "o", packageName = "com.roadlake.sidekick.debug", postedAt = harness.now, body = listOf("MARK-OWN")))
        history.posted(observed(key = "n", packageName = "com.example.chat", postedAt = harness.now, body = listOf("MARK-NORULE")))
        history.flush()
        assertTrue(harness.items().isEmpty())
        val stored = harness.stored()
        assertTrue("MARK-NORULE" in stored)
        assertTrue("MARK-OTHER" !in stored && "MARK-OWN" !in stored)
    }

    @Test
    fun `while collecting is stopped nothing is stored, also not afterwards`() {
        harness.on()
        harness.counting.paused = true
        harness.post("during", change = MINUTE)
        val during = harness.offer("during")
        harness.now += MINUTE
        harness.counting.paused = false
        harness.counting.resumedAt = harness.now
        history.connected(listOf(during))
        assertTrue(harness.items().isEmpty())
    }

    @Test
    fun `what was posted while access was off is not stored`() {
        harness.on()
        history.disconnected(granted = false)
        harness.now += MINUTE
        val during = harness.offer("during")
        harness.now += MINUTE
        history.connected(listOf(during))
        assertTrue(harness.items().isEmpty())
    }

    @Test
    fun `a full store writes nothing new`() {
        val small = HistoryHarness(folder.newFolder("small"), HistoryLimits(entries = 2))
        small.on()
        for (key in listOf("one", "two", "three")) small.post(key, change = MINUTE)
        small.history.flush()
        assertEquals(2, small.items().size)
        assertTrue(small.history.full)

        val bytes = HistoryHarness(folder.newFolder("bytes"), HistoryLimits(bytes = 900))
        bytes.on()
        for (key in listOf("one", "two", "three", "four")) bytes.post(key, text = "y".repeat(200), change = MINUTE)
        assertTrue(bytes.items().size in 1..2)
        assertTrue(bytes.history.full)
    }

    @Test
    fun `an entry is gone after thirty days, and its day key goes before the file`() {
        harness.on()
        harness.post()
        history.flush()
        val id = harness.items().single().id
        harness.keyDeletions.clear()
        harness.now += RETENTION_MILLIS - MINUTE
        assertEquals(1, harness.items().size)
        harness.now += MINUTE
        assertNull(history.appOf(id))
        assertTrue(harness.items().isEmpty())
        val day = harness.keyDeletions.single()
        assertTrue(day.first.startsWith("day_"))
        assertTrue("key after file", "${day.first}.bin" in day.second)
        assertTrue(harness.files().none { it.startsWith("day_") })
    }

    @Test
    fun `an expired entry leaves a file that keeps newer ones with the next write`() {
        harness.on()
        harness.post("one", text = "MARK-EARLY")
        harness.post("two", text = "later", change = HOUR)
        history.flush()
        harness.now += RETENTION_MILLIS - HOUR
        assertEquals(1, harness.items().size)
        history.tidy()
        assertTrue("MARK-EARLY" !in harness.stored())
        assertTrue("later" in harness.stored())
    }

    @Test
    fun `an expired entry does not come back from a late snapshot or a late digest`() {
        harness.on()
        val old = harness.offer()
        history.posted(old)
        history.flush()
        harness.now += RETENTION_MILLIS + MINUTE
        harness.newProcess()
        harness.history.connected(listOf(old))
        harness.run()
        assertTrue(harness.items().isEmpty())
        assertTrue(harness.shown.isEmpty())
    }

    @Test
    fun `deleting removes every day key before any file, and leaves nothing`() {
        harness.on()
        harness.post("one")
        harness.post("two", change = 26 * HOUR)
        history.flush()
        val before = harness.files()
        assertEquals(3, before.size)
        harness.keyDeletions.clear()
        assertTrue(history.delete())
        assertEquals(before, harness.keyDeletions.take(3).onEach { assertEquals(before, it.second) }.map { "${it.first}.bin" }.sorted())
        assertEquals(emptyList<String>(), harness.files())
        assertTrue(history.on)
    }

    @Test
    fun `turning the history off deletes it and on screen notifications do not return`() {
        harness.on()
        val notification = harness.offer()
        history.posted(notification)
        history.flush()
        assertTrue(history.turnOff())
        assertEquals(emptyList<String>(), harness.files())
        harness.now += MINUTE
        harness.on()
        history.connected(listOf(notification))
        assertTrue(harness.items().isEmpty())
    }

    @Test
    fun `a deletion cut short is finished by the next process before anything is read`() {
        harness.on()
        harness.post()
        history.flush()
        // The process died after the consent was withdrawn and before the files were gone.
        harness.preferences.on = false
        harness.preferences.eraseDue = true
        harness.newProcess().tidy()
        assertEquals(emptyList<String>(), harness.files())
        assertFalse(harness.preferences.eraseDue)
    }

    @Test
    fun `while a day cannot be read nothing is stored or overwritten`() {
        harness.on()
        harness.post("one")
        history.flush()
        val day = harness.ciphers.keys.single { it.startsWith("day_") }
        harness.ciphers.getValue(day).unavailable = true
        harness.newProcess()
        harness.post("two", change = MINUTE)
        harness.history.flush()
        assertEquals(HistoryState.UNAVAILABLE, harness.history.state())
        assertNull(harness.history.digest())
        harness.ciphers.getValue(day).unavailable = false
        assertEquals(1, harness.items().size)
    }

    @Test
    fun `a day whose key is gone is deleted, not guessed`() {
        harness.on()
        harness.post("one")
        history.flush()
        val day = harness.ciphers.keys.single { it.startsWith("day_") }
        harness.ciphers.getValue(day).lost = true
        harness.newProcess()
        assertTrue(harness.items().isEmpty())
        assertTrue(harness.files().none { it.startsWith("day_") })
        assertTrue(AttentionEvent.STORE_LOST in harness.logged)
    }

    @Test
    fun `a failed write is tried again, and what a dead process had not written is read from the screen`() {
        harness.on()
        harness.post("one")
        val day = harness.ciphers.keys.firstOrNull { it.startsWith("day_") } ?: "day_${epochDay(harness.now, UTC)}"
        harness.ciphers.getOrPut(day) { FakeCipher() }.failWrites = true
        history.flush()
        assertTrue(history.writeFailed)
        val onScreen = harness.offer("one")
        harness.ciphers.getValue(day).failWrites = false
        harness.newProcess()
        harness.history.connected(listOf(onScreen))
        harness.history.flush()
        harness.newProcess()
        assertEquals(1, harness.items().size)
        assertNotNull(harness.items().single().title)
    }
}

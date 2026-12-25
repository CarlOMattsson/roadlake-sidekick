package com.roadlake.sidekick.attention

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Counting, the snapshot after a reconnect, access, restart and deletion, on the JVM. */
class ControllerTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val harness by lazy { Harness(folder.newFolder("attention")) }
    private val controller get() = harness.controller

    private fun connect(vararg active: Observed) = controller.connected(active.toList())

    private fun post(notification: Observed) = controller.posted(notification)

    private fun later(millis: Long) {
        harness.now += millis
    }

    @Test
    fun `a post is received once and an alert is one interruption`() {
        connect()
        later(MINUTE)
        post(observed(postedAt = harness.now, alertedAt = harness.now))
        val today = harness.report().today
        assertEquals(1, today.received)
        assertEquals(1, today.interruptions)
    }

    @Test
    fun `a silent post is received but not an interruption`() {
        connect()
        post(observed(alertedAt = 0))
        assertEquals(1, harness.report().today.received)
        assertEquals(0, harness.report().today.interruptions)
    }

    @Test
    fun `an update is counted once, a new sound from it is one more interruption`() {
        connect()
        later(MINUTE)
        val first = harness.now
        post(observed(postedAt = first, alertedAt = first))
        later(MINUTE)
        post(observed(postedAt = harness.now, alertedAt = first))
        assertEquals(1, harness.report().today.interruptions)
        later(MINUTE)
        post(observed(postedAt = harness.now, alertedAt = harness.now))
        assertEquals(1, harness.report().today.received)
        assertEquals(2, harness.report().today.interruptions)
    }

    @Test
    fun `an alert that arrives with a ranking update is counted once`() {
        connect()
        later(MINUTE)
        post(observed(postedAt = harness.now))
        controller.ranked(mapOf(observed().key to harness.now))
        controller.ranked(mapOf(observed().key to harness.now))
        assertEquals(1, harness.report().today.interruptions)
    }

    @Test
    fun `a ranking update that counts nothing writes nothing`() {
        connect()
        later(MINUTE)
        post(observed(postedAt = harness.now, alertedAt = harness.now))
        controller.flush()
        val written = harness.cipher.seals
        controller.ranked(mapOf(observed().key to harness.now, "unknown" to harness.now))
        controller.removed("unknown", clicked = false)
        controller.flush()
        assertEquals(written, harness.cipher.seals)
    }

    @Test
    fun `a group summary is not received, and a group that sounds at once is one interruption`() {
        connect()
        later(MINUTE)
        val at = harness.now
        post(observed(key = "child", groupKey = "g", postedAt = at, alertedAt = at))
        post(observed(key = "summary", groupKey = "g", groupSummary = true, postedAt = at, alertedAt = at + 100))
        assertEquals(1, harness.report().today.received)
        assertEquals(1, harness.report().today.interruptions)
    }

    @Test
    fun `a removed notification posted again is a new one, and a tap on it is an open`() {
        connect()
        post(observed())
        controller.removed(observed().key, clicked = true)
        post(observed())
        val source = harness.report().sources.single()
        assertEquals(2, source.week.received)
        assertEquals(1, source.opened)
    }

    @Test
    fun `the snapshot after a reconnect counts what was posted in the gap and nothing twice`() {
        connect()
        later(MINUTE)
        val seen = observed(key = "seen", postedAt = harness.now, alertedAt = harness.now)
        post(seen)
        later(MINUTE)
        controller.disconnected(granted = true)
        later(10 * MINUTE)
        val missed = observed(key = "missed", postedAt = harness.now - MINUTE, alertedAt = harness.now - MINUTE)
        connect(seen, missed)
        assertEquals(2, harness.report().today.received)
        assertEquals(2, harness.report().today.interruptions)
        val gap = harness.report().gaps.single()
        assertEquals(GapReason.DISCONNECTED, gap.reason)
        assertEquals(10 * MINUTE, gap.to!! - gap.from)
    }

    @Test
    fun `what was already there when the feature was turned on is not counted`() {
        val old = observed(postedAt = NOON - HOUR, alertedAt = NOON - HOUR)
        connect(old)
        post(observed(postedAt = NOON - HOUR, alertedAt = NOON - HOUR))
        assertEquals(0, harness.report().today.received)
        assertEquals(0, harness.report().today.interruptions)
    }

    @Test
    fun `after a restart nothing is counted twice and the time away is a gap`() {
        connect()
        later(MINUTE)
        val seen = observed(postedAt = harness.now, alertedAt = harness.now)
        post(seen)
        controller.flush()
        later(HOUR)
        harness.newProcess()
        connect(seen)
        assertEquals(1, harness.report().today.received)
        assertEquals(1, harness.report().today.interruptions)
        assertEquals(GapReason.RESTART, harness.report().gaps.single().reason)
    }

    @Test
    fun `a heartbeat keeps the gap after a restart short`() {
        connect()
        later(HOUR)
        controller.alive()
        controller.flush()
        later(2 * MINUTE)
        harness.newProcess()
        connect()
        val gap = harness.report().gaps.single()
        assertEquals(2 * MINUTE, gap.to!! - gap.from)
    }

    @Test
    fun `notifications of another profile and Sidekick's own are ignored`() {
        connect()
        post(observed(key = "work", otherProfile = true))
        post(observed(key = "own", packageName = "com.roadlake.sidekick"))
        post(observed(key = "debug", packageName = "com.roadlake.sidekick.debug"))
        post(observed(key = "work-call", otherProfile = true, category = "call"))
        val report = harness.report()
        assertEquals(0, report.today.received)
        assertEquals(0, report.today.protected)
        assertTrue(report.sources.isEmpty())
    }

    @Test
    fun `a protected notification is one counter without an app and is stored nowhere`() {
        connect()
        later(MINUTE)
        val call = observed(
            packageName = "com.example.phoneapp",
            channelId = "incoming-channel",
            channelName = "Incoming",
            category = "call",
            alertedAt = harness.now,
        )
        post(call)
        post(call)
        controller.ranked(mapOf(call.key to harness.now))
        controller.removed(call.key, clicked = true)
        controller.flush()
        assertEquals(1, harness.report().today.protected)
        assertEquals(0, harness.report().today.received)
        assertEquals(0, harness.report().today.interruptions)
        assertTrue(harness.report().sources.isEmpty())
        val stored = harness.storedText()
        for (trace in listOf("com.example.phoneapp", "incoming-channel", "Incoming")) assertTrue(trace, trace !in stored)
    }

    @Test
    fun `a notification that becomes protected stops being counted`() {
        connect()
        later(MINUTE)
        post(observed(postedAt = harness.now))
        later(MINUTE)
        post(observed(postedAt = harness.now, body = listOf("Your verification code is 482913")))
        controller.ranked(mapOf(observed().key to harness.now))
        assertEquals(0, harness.report().today.interruptions)
    }

    @Test
    fun `a channel named after the sender keeps no name, and no channel or a conversation channel is one source`() {
        connect()
        post(observed(key = "a", channelId = "chat-1", channelName = "Robin Example", names = listOf("Robin Example")))
        controller.flush()
        assertNull(harness.report().sources.single().channelName)
        assertTrue("Robin" !in harness.storedText())
    }

    @Test
    fun `access drawn back stops the counting and shows since when`() {
        connect()
        assertEquals(Status.COLLECTING, controller.status(granted = true))
        later(HOUR)
        controller.alive()
        later(MINUTE)
        assertEquals(Status.ACCESS_REVOKED, controller.status(granted = false))
        post(observed())
        assertEquals(0, controller.report(granted = false, smsPackage = null).today.received)
        val gap = controller.report(granted = false, smsPackage = null).gaps.single()
        assertEquals(GapReason.ACCESS_OFF, gap.reason)
        assertNull(gap.to)
    }

    @Test
    fun `access never granted is missing, not revoked`() {
        assertEquals(Status.ACCESS_MISSING, controller.status(granted = false))
    }

    @Test
    fun `granted but not connected yet is connecting`() {
        assertEquals(Status.CONNECTING, controller.status(granted = true))
    }

    @Test
    fun `stopping counts nothing, survives a restart and leaves a gap when started again`() {
        connect()
        later(MINUTE)
        controller.stop()
        post(observed())
        later(HOUR)
        harness.newProcess()
        assertEquals(Status.PAUSED, controller.status(granted = true))
        connect(observed(postedAt = harness.now - MINUTE))
        post(observed(key = "other"))
        assertEquals(0, harness.report().today.received)
        controller.start()
        connect()
        assertEquals(GapReason.PAUSED, harness.report().gaps.single().reason)
    }

    @Test
    fun `deleting removes the key and the file and starts over`() {
        connect()
        post(observed())
        controller.flush()
        assertTrue(controller.deleteAll())
        assertEquals(1, harness.cipher.erased)
        assertTrue(harness.directory.listFiles().orEmpty().isEmpty())
        assertEquals(0, harness.report().today.received)
        assertNull(harness.report().since)
        later(MINUTE)
        connect(observed(postedAt = NOON))
        assertEquals(0, harness.report().today.received)
    }

    @Test
    fun `a key store that cannot answer keeps the file and records nothing`() {
        connect()
        post(observed())
        controller.flush()
        harness.cipher.unavailable = true
        harness.newProcess()
        connect()
        post(observed(key = "other"))
        assertTrue(harness.report().storeProblem)
        harness.cipher.unavailable = false
        connect()
        assertEquals(1, harness.report().today.received)
        assertEquals(false, harness.report().storeProblem)
    }

    @Test
    fun `counts that can never be opened again are deleted, not guessed`() {
        connect()
        post(observed())
        controller.flush()
        harness.cipher.lost = true
        harness.newProcess()
        connect()
        assertEquals(0, harness.report().today.received)
        assertTrue(AttentionEvent.STORE_LOST in harness.logged)
    }

    @Test
    fun `a failed write is shown and tried again`() {
        connect()
        harness.cipher.failWrites = true
        post(observed())
        controller.flush()
        assertTrue(harness.report().storeProblem)
        harness.cipher.failWrites = false
        controller.flush()
        harness.newProcess()
        connect()
        assertEquals(1, harness.report().today.received)
    }

    @Test
    fun `the counts have a bound and say when it is reached`() {
        connect()
        for (index in 0..Bounds.SOURCES) post(observed(key = "k$index", channelId = "c$index"))
        val report = harness.report()
        assertTrue(report.full)
        assertTrue(report.sources.size <= Bounds.REPORTED_SOURCES)
        assertEquals(Bounds.SOURCES, report.today.received)
    }

    @Test
    fun `the week is today and the six days before`() {
        connect()
        post(observed(key = "today"))
        later(6 * 24 * HOUR)
        assertEquals(1, harness.report().week.received)
        assertEquals(0, harness.report().today.received)
        later(24 * HOUR)
        assertEquals(0, harness.report().week.received)
    }

    @Test
    fun `a source that interrupts and is rarely opened could be collected, others are left alone`() {
        connect()
        fun flood(packageName: String, conversation: Boolean = false, category: String? = null, count: Int = 5) {
            repeat(count) { index ->
                later(MINUTE)
                post(
                    observed(
                        key = "$packageName$index",
                        packageName = packageName,
                        conversation = conversation,
                        category = category,
                        postedAt = harness.now,
                        alertedAt = harness.now,
                    ),
                )
            }
        }
        flood("com.example.shop")
        flood("com.example.friends", conversation = true)
        flood("com.example.calendar", category = "event")
        flood("com.example.sms")
        flood("com.example.quiet", count = 1)
        flood("com.example.read")
        repeat(5) { controller.removed("com.example.read$it", clicked = true) }
        val advice = harness.report().sources.associate { it.packageName to it.advice }
        assertEquals(Advice.COULD_COLLECT, advice["com.example.shop"])
        assertEquals(Advice.CONVERSATION, advice["com.example.friends"])
        assertEquals(Advice.TIME_BOUND, advice["com.example.calendar"])
        assertEquals(Advice.CARRIES_CODES, advice["com.example.sms"])
        assertEquals(Advice.RARE, advice["com.example.quiet"])
        assertEquals(Advice.OFTEN_OPENED, advice["com.example.read"])
        assertEquals("com.example.shop", harness.report().sources.first().packageName)
    }

    @Test
    fun `a source is found again by its id`() {
        connect()
        post(observed())
        val source = harness.report().sources.single()
        assertTrue("com.example" !in source.id)
        assertEquals("com.example.chat" to "messages", controller.sourceOf(source.id)?.let { it.packageName to it.channelId })
    }

    @Test
    fun `counts that could not be read at the connection are asked for again, and the time shows as a gap`() {
        connect()
        post(observed())
        controller.flush()
        later(HOUR)
        harness.cipher.unavailable = true
        harness.newProcess()
        connect()
        assertTrue(controller.needsSnapshot)
        later(HOUR)
        harness.cipher.unavailable = false
        // What the heartbeat and reconnect() do when this is set.
        assertTrue(controller.needsSnapshot)
        connect(observed(key = "meanwhile", postedAt = harness.now - MINUTE))
        assertFalse(controller.needsSnapshot)
        assertEquals(Status.COLLECTING, controller.status(granted = true))
        post(observed(key = "after"))
        assertEquals(3, harness.report().week.received)
        val gap = harness.report().gaps.single()
        assertEquals(2 * HOUR, gap.to!! - gap.from)
    }

    @Test
    fun `a disconnection before that snapshot leaves the gap from the last sign of life`() {
        connect()
        post(observed())
        controller.flush()
        harness.cipher.unavailable = true
        harness.newProcess()
        connect()
        later(HOUR)
        harness.cipher.unavailable = false
        controller.disconnected(granted = true)
        later(HOUR)
        connect()
        val gap = harness.report().gaps.single()
        assertEquals(2 * HOUR, gap.to!! - gap.from)
    }

    @Test
    fun `no snapshot is wanted without a listener or while stopped`() {
        assertFalse(controller.needsSnapshot)
        connect()
        assertFalse(controller.needsSnapshot)
        controller.disconnected(granted = true)
        assertFalse(controller.needsSnapshot)
        connect()
        controller.stop()
        assertFalse(controller.needsSnapshot)
    }

    @Test
    fun `what arrived while stopped and is still on screen is not counted`() {
        connect()
        val before = observed(key = "before", postedAt = NOON, alertedAt = NOON)
        post(before)
        controller.stop()
        later(HOUR)
        val meanwhile = observed(key = "meanwhile", postedAt = harness.now, alertedAt = harness.now)
        val updated = observed(key = "before", postedAt = harness.now, alertedAt = harness.now)
        later(HOUR)
        controller.start()
        connect(updated, meanwhile)
        controller.ranked(mapOf(updated.key to updated.alertedAt, meanwhile.key to meanwhile.alertedAt))
        post(meanwhile)
        assertEquals(Totals(received = 1, interruptions = 1), harness.report().today)
        later(MINUTE)
        post(observed(key = "meanwhile", postedAt = harness.now, alertedAt = harness.now))
        assertEquals(Totals(received = 1, interruptions = 2), harness.report().today)
    }

    @Test
    fun `a stop that the counts could not record is not counted afterwards either`() {
        connect()
        post(observed())
        controller.flush()
        harness.cipher.unavailable = true
        harness.newProcess()
        controller.stop()
        later(HOUR)
        val meanwhile = observed(key = "meanwhile", postedAt = harness.now, alertedAt = harness.now)
        later(HOUR)
        controller.start()
        later(MINUTE)
        val resumed = observed(key = "resumed", postedAt = harness.now, alertedAt = harness.now)
        later(MINUTE)
        harness.cipher.unavailable = false
        connect(meanwhile, resumed)
        // The one from before the stop and the one that arrived after it.
        assertEquals(2, harness.report().today.received)
        assertEquals(1, harness.report().today.interruptions)
    }

    @Test
    fun `what arrived while access was off is not counted`() {
        connect()
        later(HOUR)
        controller.status(granted = false)
        later(HOUR)
        val meanwhile = observed(key = "meanwhile", postedAt = harness.now, alertedAt = harness.now)
        later(HOUR)
        harness.newProcess()
        connect(meanwhile)
        controller.ranked(mapOf(meanwhile.key to meanwhile.alertedAt))
        assertEquals(Totals(), harness.report().today)
    }
}

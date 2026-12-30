package com.roadlake.sidekick.attention

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.util.Calendar
import java.util.GregorianCalendar
import java.util.TimeZone

/** #95: when the digest is posted and what it holds. */
class DigestTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val harness by lazy { HistoryHarness(folder.newFolder("history")) }
    private val history get() = harness.history

    private val counts get() = harness.shown.map { it.second }

    private fun at(zone: TimeZone, month: Int, day: Int, hour: Int, minute: Int = 0): Long = GregorianCalendar(zone).run {
        clear()
        set(2027, month, day, hour, minute)
        timeInMillis
    }

    private fun local(zone: TimeZone, millis: Long): Pair<Int, Int> = GregorianCalendar(zone).run {
        timeInMillis = millis
        get(Calendar.HOUR_OF_DAY) to get(Calendar.MINUTE)
    }

    @Test
    fun `the digest is posted at the owner's times with a count, and an empty one never`() {
        harness.on()
        harness.runAt(12)
        assertTrue(harness.shown.isEmpty())
        harness.post("one")
        harness.post("two", change = MINUTE)
        harness.runAt(17, 29)
        assertTrue(harness.shown.isEmpty())
        harness.runAt(17, 30)
        assertEquals(listOf(2), counts)
        harness.runAt(12, days = 1)
        assertEquals(listOf(2), counts)
    }

    @Test
    fun `the same event is in one digest only, however often it is delivered`() {
        harness.on()
        harness.post()
        harness.post(change = MINUTE)
        history.connected(listOf(harness.offer()))
        harness.runAt(12)
        harness.newProcess().connected(listOf(harness.offer()))
        harness.post(change = MINUTE)
        harness.run()
        harness.runAt(17, 30)
        assertEquals(listOf(1), counts)
        assertEquals(1, harness.items().size)
        assertFalse(harness.items().single().waiting)
    }

    @Test
    fun `new text in the same notification is in the next digest, and no new post before it`() {
        harness.on()
        harness.post(text = "First")
        harness.runAt(12)
        harness.post(text = "Second", change = MINUTE)
        harness.run()
        assertEquals(listOf(1), counts)
        harness.runAt(17, 30)
        assertEquals(listOf(1, 1), counts)
        assertEquals(listOf("Second"), harness.items().single().lines)
    }

    @Test
    fun `an app that cancels and posts again is one event, and one posted a day later is another`() {
        harness.on()
        harness.post()
        history.removed("one", Removal.WITHDRAWN)
        harness.post(change = MINUTE)
        harness.runAt(12)
        assertEquals(listOf(1), counts)
        history.removed("one", Removal.DISMISSED)
        harness.now += 23 * HOUR
        harness.post()
        harness.runAt(12, days = 1)
        assertEquals(listOf(1, 1), counts)
    }

    @Test
    fun `withdrawn and opened ones leave the digest, dismissed and snoozed ones stay`() {
        harness.on()
        for (key in listOf("withdrawn", "opened", "dismissed", "snoozed")) harness.post(key, change = MINUTE)
        history.removed("withdrawn", Removal.WITHDRAWN)
        history.removed("opened", Removal.OPENED)
        history.removed("dismissed", Removal.DISMISSED)
        history.removed("snoozed", Removal.SNOOZED)
        harness.runAt(12)
        assertEquals(listOf(2), counts)
        assertEquals(2, harness.items().size)
        assertEquals(2, history.shownCount())
        // Only what the posted digest holds asks for a new look at its notification.
        val before = harness.changes
        history.removed("snoozed", Removal.WITHDRAWN)
        assertEquals(1, history.shownCount())
        assertTrue(harness.changes > before)
    }

    @Test
    fun `Android's reasons for a removal`() {
        assertEquals(Removal.WITHDRAWN, Removal.of(8))
        assertEquals(Removal.WITHDRAWN, Removal.of(9))
        assertEquals(Removal.WITHDRAWN, Removal.of(19))
        assertEquals(Removal.OPENED, Removal.of(1))
        assertEquals(Removal.SNOOZED, Removal.of(18))
        assertEquals(Removal.DISMISSED, Removal.of(2))
    }

    @Test
    fun `only a source with a digest rule is in it, and undoing or pausing the rule takes it out`() {
        harness.on()
        harness.post()
        history.posted(observed(key = "chat", packageName = "com.example.chat", postedAt = harness.now))
        harness.rules = RuleSet(version = 2, paused = true, rules = listOf(COLLECT))
        harness.runAt(12)
        assertTrue(harness.shown.isEmpty())
        harness.rules = RuleSet(version = 3)
        harness.runAt(17, 30)
        assertTrue(harness.shown.isEmpty())
        harness.rules = RuleSet(version = 4, rules = listOf(COLLECT))
        harness.runAt(12, days = 1)
        assertEquals(listOf(1), counts)
    }

    @Test
    fun `an important conversation is not collected`() {
        harness.on()
        history.posted(
            observed(packageName = EXAMPLE, channelId = "offers", conversation = true, postedAt = harness.now).let {
                Observed(it.key, it.packageName, channelId = it.channelId, important = true, postedAt = it.postedAt, content = it.content)
            },
        )
        harness.runAt(12)
        assertTrue(harness.shown.isEmpty())
    }

    @Test
    fun `a digest that could not be posted delivers nothing, and what was collected stays`() {
        harness.on()
        harness.post()
        harness.blocked = true
        harness.runAt(12)
        assertTrue(harness.items().single().waiting)
        assertEquals(0L, history.lastDigestAt)
        harness.blocked = false
        harness.runAt(17, 30)
        assertEquals(listOf(1), counts)
    }

    @Test
    fun `a process that dies between posting and noting it posts the same time again`() {
        harness.on()
        harness.post()
        history.flush()
        harness.now = MORNING + 2 * HOUR
        var posted: Pair<Long, Int>? = null
        assertThrows(IllegalStateException::class.java) {
            history.runDigest(UTC) { slot, count ->
                posted = slot to count
                throw IllegalStateException("died")
            }
        }
        harness.newProcess()
        harness.run()
        assertEquals(listOf(posted), harness.shown)
        harness.newProcess()
        harness.run()
        assertEquals(1, harness.shown.size)
    }

    @Test
    fun `a write that fails after posting leaves the time to be done again`() {
        harness.on()
        harness.post()
        history.flush()
        val day = harness.ciphers.getValue("day_${epochDay(harness.now, UTC)}")
        day.failWrites = true
        harness.runAt(12)
        assertEquals(0L, history.lastDigestAt)
        day.failWrites = false
        harness.newProcess()
        harness.run()
        assertEquals(listOf(1, 1), counts)
        assertEquals(harness.shown[0].first, harness.shown[1].first)
    }

    @Test
    fun `a late run posts once with all that waits, and a restart changes nothing`() {
        harness.on()
        harness.post("one")
        history.flush()
        harness.newProcess()
        harness.runAt(21)
        assertEquals(listOf(1), counts)
        harness.runAt(22)
        assertEquals(1, harness.shown.size)
    }

    @Test
    fun `the times that passed before the history was on or the times were set are not due`() {
        harness.now = MORNING + 3 * HOUR
        harness.on()
        harness.post()
        harness.run()
        assertTrue(harness.shown.isEmpty())
        history.setTimes(DigestTimes(8 * 60, 12 * 60))
        harness.run()
        assertTrue(harness.shown.isEmpty())
        assertEquals(MORNING - 2 * HOUR + 24 * HOUR, history.nextRunAt(UTC))
        harness.runAt(8, days = 1)
        assertEquals(listOf(1), counts)
    }

    @Test
    fun `the next time follows the owner's zone, and a move west does not repeat a time`() {
        val stockholm = TimeZone.getTimeZone("Europe/Stockholm")
        harness.zone = stockholm
        harness.on()
        assertEquals(12 to 0, local(stockholm, history.nextRunAt(stockholm)!!))
        harness.post()
        harness.now = at(stockholm, Calendar.JANUARY, 15, 12)
        harness.run()
        // The same noon comes again further west.
        harness.zone = TimeZone.getTimeZone("America/New_York")
        harness.post("two", change = MINUTE)
        harness.now = at(harness.zone, Calendar.JANUARY, 15, 12)
        harness.run()
        assertEquals(1, harness.shown.size)
        harness.now = at(harness.zone, Calendar.JANUARY, 15, 17, 30)
        harness.run()
        assertEquals(listOf(1, 1), counts)
    }

    @Test
    fun `a clock set back does not stop the digests`() {
        harness.on()
        harness.preferences.doneSlot = 1_000_000
        harness.post()
        harness.runAt(12)
        assertEquals(listOf(1), counts)
    }

    @Test
    fun `the times hold over the change to summer and winter time`() {
        val zone = TimeZone.getTimeZone("Europe/Stockholm")
        val night = DigestTimes(2 * 60 + 30, 17 * 60)
        // 02:30 does not exist on 28 March 2027 and comes twice on 31 October.
        val spring = nextSlot(night, at(zone, Calendar.MARCH, 28, 0), zone)
        assertEquals(3 to 30, local(zone, spring.at))
        val autumn = nextSlot(night, at(zone, Calendar.OCTOBER, 31, 0), zone)
        assertEquals(2 to 30, local(zone, autumn.at))
        val after = nextSlot(night, autumn.at, zone)
        assertTrue(after.ordinal > autumn.ordinal)
        assertEquals(17 to 0, local(zone, after.at))
        assertEquals(autumn.ordinal, latestSlot(night, autumn.at + HOUR, zone).ordinal)
        val noon = nextSlot(DigestTimes(), at(zone, Calendar.MARCH, 27, 18), zone)
        assertEquals(12 to 0, local(zone, noon.at))
    }

    @Test
    fun `a snooze brings the digest back after a quarter with what is still in it`() {
        harness.on()
        harness.post("one")
        harness.post("two", change = MINUTE)
        harness.runAt(12)
        history.snooze()
        assertEquals(harness.now + SNOOZE_MILLIS, history.snoozeEndsAt())
        history.removed("two", Removal.WITHDRAWN)
        harness.newProcess()
        fun returns() = harness.history.runSnoozeReturn { slot, count -> harness.shown.add(slot to count) }
        harness.now += SNOOZE_MILLIS - MINUTE
        returns()
        assertEquals(listOf(2), counts)
        harness.now += MINUTE
        returns()
        returns()
        assertEquals(listOf(2, 1), counts)
        assertEquals(harness.shown[0].first, harness.shown[1].first)
        assertNull(harness.history.snoozeEndsAt())
    }

    @Test
    fun `a snoozed digest is part of the next time's digest when that comes first`() {
        harness.on()
        harness.post("one")
        harness.now = MORNING + 2 * HOUR
        history.setTimes(DigestTimes(12 * 60 + 1, 12 * 60 + 10))
        harness.runAt(12, 1)
        history.snooze()
        harness.post("two", change = MINUTE)
        harness.runAt(12, 10)
        assertEquals(listOf(1, 2), counts)
        assertNull(history.snoozeEndsAt())
    }

    @Test
    fun `stopping the collecting ends a snooze, so that nothing wakes for it`() {
        harness.on()
        harness.post()
        harness.runAt(12)
        history.snooze()
        harness.counting.paused = true
        harness.now += SNOOZE_MILLIS
        history.runSnoozeReturn { slot, count -> harness.shown.add(slot to count) }
        assertNull(history.snoozeEndsAt())
        assertEquals(1, harness.shown.size)
    }

    @Test
    fun `stopped collecting posts nothing`() {
        harness.on()
        harness.post()
        harness.counting.paused = true
        harness.runAt(12)
        assertTrue(harness.shown.isEmpty())
    }
}

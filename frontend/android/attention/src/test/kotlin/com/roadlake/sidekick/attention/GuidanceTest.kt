package com.roadlake.sidekick.attention

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

private const val APP = "com.example.shop"
private const val CHAT = "com.example.chat"

/** What the owner can do about a source: the rule to confirm, protection in the counts, and the way back. */
class GuidanceTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val harness by lazy { Harness(folder.newFolder("counts")) }
    private val ruleCipher = FakeCipher()
    private val openedCipher = FakeCipher()
    private var snapshots = 0
    private val guidance by lazy {
        val directory = folder.newFolder("guidance")
        val rules = RuleBook(directory, ruleCipher, { harness.now }, { harness.logged.add(it) })
        val opened = OpenedSettings(directory, openedCipher, { harness.now }, { harness.logged.add(it) })
        Guidance(harness.controller, rules, opened) {
            snapshots++
            harness.rules = rules.current()?.rules
        }
    }

    private fun post(key: String, channelId: String, packageName: String = APP, conversation: Boolean = false) = harness.controller.posted(
        observed(
            key = key,
            packageName = packageName,
            channelId = channelId,
            channelName = "Name of $channelId",
            conversation = conversation,
            postedAt = harness.now,
            alertedAt = harness.now,
        ),
    )

    private fun source(channelId: String?, packageName: String = APP) =
        harness.report().sources.single { it.packageName == packageName && it.channelId == channelId }.id

    private fun counting() {
        harness.controller.connected(emptyList())
        post("a", "offers")
        post("b", "orders")
        post("c", "family", CHAT, conversation = true)
    }

    @Test
    fun `a rule for the whole app lists every channel the counts know, also those quiet for a week`() {
        harness.controller.connected(emptyList())
        post("old", "news")
        harness.now += 10 * 24 * HOUR
        post("a", "offers")
        val rule = guidance.candidate(source("offers"), whole = true, RuleOutcome.PASS)!!
        assertEquals(Selector.App(APP, setOf("news", "offers")), rule.selector)
        assertEquals(setOf("Name of news", "Name of offers"), guidance.channelNames(rule.selector as Selector.App).toSet())
    }

    @Test
    fun `a rule for a channel keeps its name`() {
        counting()
        val rule = guidance.candidate(source("offers"), whole = false, RuleOutcome.PASS)
        assertEquals(Rule(Selector.Channel(APP, "offers"), RuleOutcome.PASS, "Name of offers"), rule)
    }

    @Test
    fun `an app known by its conversations only can be protected and nothing else`() {
        counting()
        val chat = source(null, CHAT)
        assertEquals(Selector.App(CHAT, emptySet()), guidance.candidate(chat, whole = true, RuleOutcome.PROTECT)!!.selector)
        assertNull(guidance.candidate(chat, whole = true, RuleOutcome.PASS))
        assertNull(guidance.candidate(chat, whole = false, RuleOutcome.PROTECT))
        assertNull(guidance.candidate("unknown", whole = true, RuleOutcome.PROTECT))
    }

    @Test
    fun `once protected an app is counted without its name, and what was counted before stays`() {
        counting()
        val rule = guidance.candidate(source("offers"), whole = true, RuleOutcome.PROTECT)!!
        assertTrue(guidance.confirm(rule))
        assertEquals(1, snapshots)
        harness.now += MINUTE
        post("d", "offers")
        post("e", "added_later")
        val report = harness.report()
        assertEquals(2, report.today.protected)
        assertEquals(1, report.sources.single { it.channelId == "offers" }.week.received)
        assertFalse(report.sources.any { it.channelId == "added_later" })
    }

    @Test
    fun `a tap on a notification that has just been protected is not counted`() {
        counting()
        val offers = source("offers")
        guidance.confirm(guidance.candidate(offers, whole = false, RuleOutcome.PROTECT)!!)
        // What the listener does when more is protected: what is on screen is looked at again.
        harness.controller.connected(listOf(observed(key = "a", packageName = APP, channelId = "offers")))
        harness.controller.removed("a", clicked = true)
        assertEquals(0, harness.report().sources.single { it.id == offers }.opened)
        assertEquals(0, harness.report().today.protected)
    }

    @Test
    fun `what is on screen is looked at again only when more is protected`() {
        counting()
        val protect = guidance.candidate(source("offers"), whole = false, RuleOutcome.PROTECT)!!
        guidance.confirm(protect)
        guidance.confirm(guidance.candidate(source("orders"), whole = false, RuleOutcome.PASS)!!)
        guidance.pause(true)
        assertEquals(1, snapshots)
        guidance.remove(protect)
        assertEquals(1, snapshots)
        assertTrue(guidance.undo())
        assertEquals(2, snapshots)
        assertTrue(protect in guidance.rules.current()!!.rules)
    }

    @Test
    fun `what was opened is listed once, the latest first, and survives the counts`() {
        counting()
        val offers = harness.controller.sourceOf(source("offers"))!!
        val orders = harness.controller.sourceOf(source("orders"))!!
        guidance.noteOpened(offers)
        guidance.noteOpened(orders)
        harness.now += HOUR
        guidance.noteOpened(offers)
        assertTrue(harness.controller.deleteAll())
        val kept = guidance.opened()!!
        assertEquals(listOf("Name of offers", "Name of orders"), kept.map { it.name })
        assertEquals(harness.now, kept.first().at)
        assertTrue(guidance.forget(kept.first()))
        assertEquals(listOf("orders"), guidance.opened()!!.map { it.channelId })
    }

    @Test
    fun `the list of what was opened is read again by a new process, and one that cannot be read is not empty`() {
        val directory = folder.newFolder()
        fun list() = OpenedSettings(directory, openedCipher, { NOON }, { harness.logged.add(it) })
        val app = list().add(SourceRef(CHAT, null), null)
        assertEquals(Opened(CHAT, null, null, NOON), app)
        assertEquals(listOf(app), list().current())
        openedCipher.unavailable = true
        assertNull(list().current())
        assertNull(list().add(SourceRef(APP, "offers"), "Offers"))
    }

    @Test
    fun `erasing takes the rules and the list with their keys, and leaves the counts`() {
        counting()
        guidance.confirm(guidance.candidate(source("offers"), whole = false, RuleOutcome.PASS)!!)
        assertNotNull(guidance.noteOpened(harness.controller.sourceOf(source("offers"))!!))
        assertTrue(guidance.erase())
        assertEquals(RuleSet(), guidance.rules.current())
        assertEquals(emptyList<Opened>(), guidance.opened())
        assertEquals(1, ruleCipher.erased)
        assertEquals(1, openedCipher.erased)
        assertEquals(3, harness.report().today.received)
    }
}

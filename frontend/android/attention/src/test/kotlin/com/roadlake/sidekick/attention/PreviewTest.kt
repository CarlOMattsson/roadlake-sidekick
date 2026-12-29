package com.roadlake.sidekick.attention

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import com.roadlake.sidekick.attention.Rule as OwnerRule

private const val APP = "com.example.shop"
private const val DAY = 24 * HOUR

private val offers = OwnerRule(Selector.Channel(APP, "offers"), RuleOutcome.DIGEST)
private val wholeApp = OwnerRule(Selector.App(APP, setOf("offers", "orders")), RuleOutcome.DIGEST)

/** A rule tried on the counts of the last week. */
class PreviewTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val harness by lazy { Harness(folder.newFolder()) }

    /** Collecting since more than a week, so that the week is whole. */
    private fun collecting(): Harness {
        harness.now = NOON - 8 * DAY
        harness.controller.connected(emptyList())
        harness.now = NOON
        harness.controller.alive()
        return harness
    }

    private fun post(
        key: String,
        channelId: String = "offers",
        packageName: String = APP,
        body: String = "Half price today",
        category: String? = null,
        postedAt: Long = harness.now,
        alertedAt: Long = postedAt,
        groupKey: String? = null,
        groupSummary: Boolean = false,
    ) = harness.controller.posted(
        observed(
            key = key,
            packageName = packageName,
            channelId = channelId,
            channelName = channelId,
            body = listOf(body),
            category = category,
            postedAt = postedAt,
            alertedAt = alertedAt,
            groupKey = groupKey,
            groupSummary = groupSummary,
        ),
    )

    private fun preview(rule: OwnerRule, others: List<OwnerRule> = emptyList()) = harness.controller.preview(rule, others)!!

    @Test
    fun `a burst is counted one by one, only in the last seven days`() {
        collecting()
        repeat(20) { post("burst$it", postedAt = NOON + it) }
        post("old", postedAt = NOON - 7 * DAY)
        post("elsewhere", packageName = "com.example.news")
        val preview = preview(offers)
        assertEquals(Amount(received = 20, interruptions = 20), preview.applied)
        assertEquals(Amount(), preview.leftAlone)
        assertEquals(Amount(), preview.unknown)
        assertEquals(emptySet<PreviewLimit>(), preview.limits)
    }

    @Test
    fun `updates of a group add nothing, and its summary has no channel to judge`() {
        collecting()
        repeat(5) { post("child", groupKey = "g", alertedAt = NOON) }
        post("child2", groupKey = "g", alertedAt = NOON + 500)
        post("summary", groupKey = "g", groupSummary = true, alertedAt = NOON + 10 * MINUTE)
        val preview = preview(offers)
        assertEquals(Amount(received = 2, interruptions = 1), preview.applied)
        assertEquals(Amount(interruptions = 1), preview.unknown)
        assertEquals(setOf(PreviewLimit.CHANNEL_NOT_KEPT), preview.limits)
    }

    @Test
    fun `a channel with important and unimportant items keeps the protected ones apart`() {
        collecting()
        post("sale")
        post("code", body = "Your verification code is 483920")
        post("parcel", category = "call")
        val preview = preview(offers)
        assertEquals(Amount(received = 1, interruptions = 1), preview.applied)
        assertEquals(setOf(PreviewLimit.PROTECTED_NOT_PER_APP), preview.limits)
    }

    @Test
    fun `an app rule reaches the listed channels and no other`() {
        collecting()
        post("a")
        post("b", channelId = "orders")
        post("c", channelId = "added_later")
        val preview = preview(wholeApp)
        assertEquals(Amount(received = 2, interruptions = 2), preview.applied)
        assertEquals(Amount(received = 1, interruptions = 1), preview.leftAlone)
    }

    @Test
    fun `a more specific or protecting rule keeps its own`() {
        collecting()
        post("a")
        post("b", channelId = "orders")
        val passOrders = OwnerRule(Selector.Channel(APP, "orders"), RuleOutcome.PASS)
        val preview = preview(wholeApp, listOf(passOrders))
        assertEquals(1, preview.applied.received)
        assertEquals(1, preview.leftAlone.received)
        val protected = preview(offers, listOf(OwnerRule(Selector.App(APP, setOf("offers")), RuleOutcome.PROTECT)))
        assertEquals(Amount(), protected.applied)
        assertEquals(2, protected.leftAlone.received)
    }

    @Test
    fun `the candidate replaces the rule for the same selector`() {
        collecting()
        post("a")
        assertEquals(1, preview(offers, listOf(OwnerRule(offers.selector, RuleOutcome.PASS))).applied.received)
    }

    @Test
    fun `a conversation cannot be told apart in the counts`() {
        collecting()
        harness.controller.posted(observed(key = "chat", packageName = APP, conversation = true))
        post("a")
        val preview = preview(OwnerRule(Selector.Conversation(APP, "family"), RuleOutcome.DIGEST))
        assertEquals(Amount(), preview.applied)
        assertEquals(1, preview.leftAlone.received)
        assertEquals(1, preview.unknown.received)
        assertEquals(setOf(PreviewLimit.CONVERSATIONS_NOT_KEPT, PreviewLimit.CHANNEL_NOT_KEPT), preview.limits)
    }

    @Test
    fun `protecting a whole app reaches what is counted without a channel too`() {
        collecting()
        harness.controller.posted(observed(key = "chat", packageName = APP, conversation = true))
        post("a")
        val preview = preview(OwnerRule(Selector.App(APP, setOf("offers")), RuleOutcome.PROTECT))
        assertEquals(2, preview.applied.received)
        assertEquals(Amount(), preview.unknown)
    }

    @Test
    fun `no rule reaches an app on the protected list`() {
        collecting()
        for (packageName in listOf("com.example.bank", "com.example.dialer")) {
            post(packageName, packageName = packageName)
            val preview = preview(OwnerRule(Selector.Channel(packageName, "offers"), RuleOutcome.DIGEST))
            assertEquals(true, preview.protectedApp)
            assertEquals(Amount(), preview.applied)
        }
    }

    @Test
    fun `a short history and a gap are said`() {
        harness.controller.connected(emptyList())
        harness.controller.stop()
        harness.now += HOUR
        harness.controller.start()
        harness.controller.connected(emptyList())
        assertEquals(setOf(PreviewLimit.SHORTER_THAN_A_WEEK, PreviewLimit.COVERAGE_GAPS), preview(offers).limits)
    }

    @Test
    fun `a preview changes nothing that is stored`() {
        collecting()
        post("a")
        harness.controller.flush()
        val before = harness.storedText()
        val seals = harness.cipher.seals
        preview(wholeApp)
        harness.controller.flush()
        assertEquals(seals, harness.cipher.seals)
        assertEquals(before, harness.storedText())
    }

    @Test
    fun `without the counts there is no preview`() {
        harness.cipher.unavailable = true
        harness.directory.resolve("counts.bin").writeBytes(byteArrayOf(1))
        assertNull(harness.controller.preview(offers, emptyList()))
    }
}

package com.roadlake.sidekick.today

import com.roadlake.sidekick.companion.CompanionException
import com.roadlake.sidekick.companion.HttpResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

/** What the phone still holds that the server has not taken, told by kind and count before the owner switches phones. */
class LeftOnPhoneTest {
    private val h = Harness()

    private fun left() = h.repo.leftOnPhone()!!

    private fun journal(key: String) =
        h.journalOutbox.enqueueRecordWrite(OutboxKind.JOURNAL_CREATE, Outbox.NEW_SUBJECT, 0, """{"source_text":"Hemlig text"}""", key)

    private fun answer(path: String, status: Int) = h.http.on { if (it.url.endsWith(path)) HttpResult(status, "{}") else null }

    private fun today() = h.http.on { if (it.url.contains("/work/today")) HttpResult(200, todayPage()) else null }

    @Test
    fun everyKindIsCountedInBothQueuesAndNothingOfItsContentIsTold() {
        h.outbox.enqueue(TASK_A, 3, "phone-key-a")
        h.outbox.enqueueReschedule(TASK_B, 1, "2026-12-24", "phone-key-b")
        h.outbox.enqueuePurchase("item-1", 1, true, "phone-key-c")
        h.outbox.enqueuePurchase("item-2", 1, true, "phone-key-d")
        h.outbox.enqueueShoppingAdd("list-1", """{"items":[{"name":"Mjölk"},{"name":"Ägg"}]}""", "phone-key-e")
        journal("phone-key-f")
        val told = left().toJson()
        assertEquals(setOf("waiting", "failed", "lostTaps", "damaged"), told.keys().asSequence().toSet())
        val waiting = told.getJSONObject("waiting")
        assertEquals(
            mapOf("task" to 1, "reschedule_task" to 1, "purchase" to 2, "add" to 2, "write_journal_entry" to 1),
            waiting.keys().asSequence().associateWith { waiting.getInt(it) },
        )
        assertEquals(0, told.getJSONObject("failed").length())
        assertFalse(told.toString().contains("Hemlig"))
    }

    @Test
    fun aQueueThatCannotBeReadIsNotAnEmptyOne() {
        assertTrue(left().waiting.isEmpty())
        h.outboxText.failReads = true
        assertNull(h.repo.leftOnPhone())
        h.outboxText.failReads = false
        h.journalText.failReads = true
        assertNull(h.repo.leftOnPhone())
    }

    @Test
    fun aRefusedWriteStaysCountedAndAnAcceptedOneLeaves() {
        h.outbox.enqueuePurchase("item-1", 1, true, "phone-key-a")
        journal("phone-key-b")
        answer("/items/item-1/purchased", 409)
        answer("/journal/entries", 201)
        today()
        assertEquals(SyncResult.UPDATED, h.repo.sync())
        assertTrue(left().waiting.isEmpty())
        assertEquals(mapOf(OutboxKind.SHOPPING_PURCHASE to 1), left().failed)
    }

    @Test
    fun aWriteWithoutAnAnswerIsStillWaiting() {
        journal("phone-key-a")
        h.http.on { throw CompanionException("network") }
        assertEquals(SyncResult.RETRY, h.repo.sync())
        assertEquals(mapOf(OutboxKind.JOURNAL_CREATE to 1), left().waiting)
    }

    @Test
    fun aTickTheServerRefusedIsRememberedAcrossARestartUntilTheOwnerHasSeenIt() {
        h.outbox.enqueue(TASK_A, 3, "phone-key-a")
        answer("/tasks/$TASK_A/complete", 409)
        today()
        h.repo.sync()
        assertTrue(left().waiting.isEmpty())
        assertEquals("it left the queue, but the server never took it", 1, left().lostTaps)
        assertEquals(1, Outbox(h.outboxText) { h.now }.tally()!!.lostTaps)
        h.outbox.forgetLostTaps(1)
        assertEquals(0, left().lostTaps)
    }

    @Test
    fun aTickThatExpiredIsRememberedAfterItsNoticeWasShown() {
        h.outbox.enqueue(TASK_A, 3, "phone-key-a")
        h.now += Outbox.MAX_AGE_MILLIS + 1
        today()
        h.repo.sync()
        assertEquals(0, h.outbox.expiredCount())
        assertEquals(1, left().lostTaps)
    }

    @Test
    fun onlyTheTicksTheOwnerSawAreForgotten() {
        for ((task, key) in listOf(TASK_A to "phone-key-a", TASK_B to "phone-key-b")) {
            h.outbox.enqueue(task, 3, key)
            h.outbox.dropRefusedTap(task, key)
        }
        assertTrue(h.outbox.forgetLostTaps(1))
        assertEquals(1, left().lostTaps)
    }

    @Test
    fun aQueueThatWasMovedAsideIsToldAlsoAfterTheNextWriteHasBeenSent() {
        assertFalse(left().damaged)
        journal("phone-key-a")
        h.journalKeys.delete()
        assertTrue("what lay in it is not known", left().damaged)
        journal("phone-key-b")
        answer("/journal/entries", 201)
        today()
        h.repo.sync()
        assertTrue(left().waiting.isEmpty())
        assertTrue(left().damaged)
    }

    @Test
    fun aKeptTextThatCannotBeReadDamagesTheCountInEveryCountedSlot() {
        for (slot in listOf("journal-drafts", "plan-drafts", "uncertain-writes")) {
            val stores = listOf("journal-drafts", "plan-drafts", "uncertain-writes").associateWith { MemoryTextStore() }
            val texts = KeptTexts(stores.mapValues { (_, store) -> KeptText(store, h.generation) })
            assertFalse(left().withTexts(texts).damaged)
            // What the encrypted store answers for a text it can never decrypt again.
            stores.getValue(slot).text = ""
            assertTrue(slot, left().withTexts(texts).damaged)
        }
    }

    @Test
    fun aKeptTextThatCannotBeReadNowIsAnErrorNotNothing() {
        val store = MemoryTextStore().apply { failReads = true }
        val texts = KeptTexts(mapOf("journal-drafts" to KeptText(store, h.generation)))
        assertThrows(IOException::class.java) { left().withTexts(texts) }
    }

    @Test
    fun anUnpairedPhoneHasNothingToTell() = assertNull(Harness(paired = false).repo.leftOnPhone())
}

package com.roadlake.sidekick.companion

import com.roadlake.sidekick.today.OutboxEntry
import com.roadlake.sidekick.today.OutboxFailure
import com.roadlake.sidekick.today.OutboxKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OutboxRowsTest {
    private fun failed(kind: OutboxKind, payload: String?) = OutboxEntry(
        subjectId = "subject-1",
        version = 0,
        idempotencyKey = "key-1",
        createdAtMillis = 1_000L,
        kind = kind,
        payload = payload,
        failure = OutboxFailure.REJECTED,
    )

    @Test
    fun aRefusedJournalEntryKeepsItsWordsAndThatItIsKeptOutOfMemory() {
        val body = """{"title":"En kväll","source_text":"En lugn dag.","memory_excluded":true}"""
        val row = failedRow(failed(OutboxKind.JOURNAL_CREATE, body), retryable = true)

        assertEquals("write_journal_entry", row.getString("kind"))
        assertEquals("key-1", row.getString("key"))
        assertEquals("rejected", row.getString("reason"))
        assertEquals("En kväll", row.getString("title"))
        assertEquals("En lugn dag.", row.getString("text"))
        assertTrue(row.getBoolean("retryable"))
        assertTrue(row.getBoolean("memoryExcluded"))
        assertFalse(row.has("subjectId"))
    }

    @Test
    fun anEntryThatMayGoIntoMemorySaysNothingAboutIt() {
        for (choice in listOf("", ""","memory_excluded":false""")) {
            val row = failedRow(failed(OutboxKind.JOURNAL_CREATE, """{"title":"En kväll"$choice}"""), retryable = false)
            assertFalse(row.has("memoryExcluded"))
            assertFalse(row.getBoolean("retryable"))
        }
    }

    @Test
    fun anEditNamesTheRecordItWasFor() {
        val row = failedRow(failed(OutboxKind.JOURNAL_EDIT, """{"append_text":"Mer."}"""), retryable = false)

        assertEquals("subject-1", row.getString("subjectId"))
        assertEquals("Mer.", row.getString("text"))
        assertFalse(row.has("title"))
    }

    @Test
    fun aRefusedPurchaseCarriesWhatItsItemIsCalledAndItsList() {
        val row = failedRow(failed(OutboxKind.SHOPPING_PURCHASE, """{"title":"Bröd","listId":"list-1"}"""), retryable = false)

        assertEquals("purchase", row.getString("kind"))
        assertEquals("subject-1", row.getString("itemId"))
        assertEquals("Bröd", row.getString("title"))
        assertEquals("list-1", row.getString("listId"))
    }

    @Test
    fun anUnreadableBodyStillGivesARow() {
        for (payload in listOf(null, "not json")) {
            val row = failedRow(failed(OutboxKind.JOURNAL_CREATE, payload), retryable = false)
            assertEquals("write_journal_entry", row.getString("kind"))
            assertFalse(row.has("text"))
            assertFalse(row.has("memoryExcluded"))
        }
        val add = failedRow(failed(OutboxKind.SHOPPING_ADD, null), retryable = false)
        assertEquals(0, add.getJSONArray("items").length())
    }
}

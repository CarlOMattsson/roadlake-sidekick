package com.roadlake.sidekick.today

import com.roadlake.sidekick.companion.PairingGeneration
import com.roadlake.sidekick.support.MemoryAesKeys
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

/** [JournalDrafts] over an [EncryptedTextStore] on a memory store and a real AES-GCM key. */
class JournalDraftsTest {
    private val draft = """{"title":"Hemlig titel","text":"Dagbok: åäö kl. 07"}"""
    private val keys = MemoryAesKeys()
    private val inner = MemoryTextStore()

    private val generation = PairingGeneration()

    private fun drafts(maxChars: Int = MAX_DRAFT_CHARS) =
        JournalDrafts(EncryptedTextStore(inner, AesGcmCipher(keys, ByteArray(0)), keys), generation, maxChars)

    @Test
    fun nothingKeptReadsAsNull() {
        assertNull(drafts().read())
    }

    @Test
    fun aKeptDraftReadsBackAfterReopening() {
        assertTrue(drafts().keep(draft))
        assertEquals(draft, drafts().read())
    }

    @Test
    fun whatIsOnDiskIsCiphertextWithoutTheText() {
        drafts().keep(draft)
        val stored = inner.text!!
        assertTrue(stored.matches(Regex("[0-9a-f]+")))
        assertFalse(stored.contains("Hemlig"))
        assertFalse(stored.contains("åäö"))
    }

    @Test
    fun anEmptyTextErasesTheFileAndTheKey() {
        val drafts = drafts()
        drafts.keep(draft)
        assertTrue(drafts.keep(""))
        assertNull(inner.text)
        assertNull(keys.existing())
        assertNull(drafts.read())
    }

    @Test
    fun aTextOverTheLimitIsRefusedAndTheEarlierOneStays() {
        val drafts = drafts(maxChars = 10)
        assertTrue(drafts.keep("0123456789"))
        val sealed = inner.text
        assertFalse(drafts.keep("01234567890"))
        assertEquals(sealed, inner.text)
        assertEquals("0123456789", drafts.read())
    }

    @Test
    fun aFailedWriteIsFalseAndLeavesTheEarlierText() {
        val drafts = drafts()
        drafts.keep("first")
        inner.failWrites = true
        assertFalse(drafts.keep("second"))
        inner.failWrites = false
        assertEquals("first", drafts.read())
    }

    @Test
    fun aRemovedKeyReadsAsNoDraft() {
        val drafts = drafts()
        drafts.keep(draft)
        keys.delete()
        assertNull(drafts.read())
    }

    @Test
    fun aStoreThatCannotBeReadIsAnErrorNotNoDraft() {
        val drafts = drafts()
        drafts.keep(draft)
        inner.failReads = true
        assertThrows(IOException::class.java) { drafts.read() }
    }

    @Test
    fun eraseRemovesTheFileAndTheKey() {
        val drafts = drafts()
        drafts.keep(draft)
        drafts.erase()
        assertNull(inner.text)
        assertNull(keys.existing())
    }

    @Test
    fun aKeepAskedUnderAnEndedPairingCannotWriteTheFileOrMakeTheKeyAgain() {
        val drafts = drafts()
        drafts.keep(draft)
        // A keep arrives (its generation fixed), then the pairing ends and its data is erased before the keep runs.
        val captured = generation.current()
        generation.advance()
        drafts.erase()
        assertFalse(drafts.keep(draft, captured))
        assertNull(inner.text)
        assertNull(keys.existing())
        assertFalse(drafts.keep("", captured))
    }

    @Test
    fun aReadAskedUnderAnEndedPairingGivesNothing() {
        val drafts = drafts()
        drafts.keep(draft)
        val captured = generation.current()
        generation.advance()
        assertNull(drafts.read(captured))
        // Under the pairing that is current the draft is still there until the pairing's data is erased.
        assertEquals(draft, drafts.read(generation.current()))
    }

    @Test
    fun aKeepUnderTheCurrentPairingWritesAsBefore() {
        val drafts = drafts()
        assertTrue(drafts.keep(draft, generation.current()))
        assertEquals(draft, drafts.read())
    }
}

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

/** [KeptText] over an [EncryptedTextStore] on a memory store and a real AES-GCM key. */
class KeptTextTest {
    private val sample = """{"title":"Hemlig titel","text":"Dagbok: åäö kl. 07"}"""
    private val keys = MemoryAesKeys()
    private val inner = MemoryTextStore()

    private val generation = PairingGeneration()

    private fun newKept(maxChars: Int = MAX_KEPT_CHARS) =
        KeptText(EncryptedTextStore(inner, AesGcmCipher(keys, ByteArray(0)), keys), generation, maxChars)

    @Test
    fun nothingKeptReadsAsNull() {
        assertNull(newKept().read())
    }

    @Test
    fun aKeptTextReadsBackAfterReopening() {
        assertTrue(newKept().keep(sample))
        assertEquals(sample, newKept().read())
    }

    @Test
    fun whatIsOnDiskIsCiphertextWithoutTheText() {
        newKept().keep(sample)
        val stored = inner.text!!
        assertTrue(stored.matches(Regex("[0-9a-f]+")))
        assertFalse(stored.contains("Hemlig"))
        assertFalse(stored.contains("åäö"))
    }

    @Test
    fun anEmptyTextErasesTheFileAndTheKey() {
        val kept = newKept()
        kept.keep(sample)
        assertTrue(kept.keep(""))
        assertNull(inner.text)
        assertNull(keys.existing())
        assertNull(kept.read())
    }

    @Test
    fun aTextOverTheLimitIsRefusedAndTheEarlierOneStays() {
        val kept = newKept(maxChars = 10)
        assertTrue(kept.keep("0123456789"))
        val sealed = inner.text
        assertFalse(kept.keep("01234567890"))
        assertEquals(sealed, inner.text)
        assertEquals("0123456789", kept.read())
    }

    @Test
    fun aFailedWriteIsFalseAndLeavesTheEarlierText() {
        val kept = newKept()
        kept.keep("first")
        inner.failWrites = true
        assertFalse(kept.keep("second"))
        inner.failWrites = false
        assertEquals("first", kept.read())
    }

    @Test
    fun aRemovedKeyReadsAsNoText() {
        val kept = newKept()
        kept.keep(sample)
        keys.delete()
        assertNull(kept.read())
    }

    @Test
    fun anUnreadableTextIsStillToldAfterLaterWritesUntilThePairingEnds() {
        val kept = newKept()
        kept.keep(sample)
        assertFalse(kept.unreadable())
        keys.delete()
        assertNull(kept.read())
        assertTrue(kept.unreadable())
        assertTrue(kept.keep("a new draft"))
        assertEquals("a new draft", kept.read())
        assertTrue(kept.unreadable())
        assertTrue(kept.keep(""))
        assertNull(kept.read())
        assertTrue(kept.unreadable())
        kept.erase()
        assertFalse(kept.unreadable())
    }

    @Test
    fun aTextNoOneHasReadYetIsFoundUnreadable() {
        newKept().keep(sample)
        keys.delete()
        assertTrue(newKept().unreadable())
    }

    @Test
    fun aStoreThatCannotBeReadIsAnErrorNotNoText() {
        val kept = newKept()
        kept.keep(sample)
        inner.failReads = true
        assertThrows(IOException::class.java) { kept.read() }
    }

    @Test
    fun eraseRemovesTheFileAndTheKey() {
        val kept = newKept()
        kept.keep(sample)
        kept.erase()
        assertNull(inner.text)
        assertNull(keys.existing())
    }

    @Test
    fun aKeepAskedUnderAnEndedPairingCannotWriteTheFileOrMakeTheKeyAgain() {
        val kept = newKept()
        kept.keep(sample)
        // A keep arrives (its generation fixed), then the pairing ends and its data is erased before the keep runs.
        val captured = generation.current()
        generation.advance()
        kept.erase()
        assertFalse(kept.keep(sample, captured))
        assertNull(inner.text)
        assertNull(keys.existing())
        assertFalse(kept.keep("", captured))
    }

    @Test
    fun aReadAskedUnderAnEndedPairingGivesNothing() {
        val kept = newKept()
        kept.keep(sample)
        val captured = generation.current()
        generation.advance()
        assertNull(kept.read(captured))
        // Under the pairing that is current the text is still there until the pairing's data is erased.
        assertEquals(sample, kept.read(generation.current()))
    }

    @Test
    fun aKeepUnderTheCurrentPairingWritesAsBefore() {
        val kept = newKept()
        assertTrue(kept.keep(sample, generation.current()))
        assertEquals(sample, kept.read())
    }

    /** Two slots of [KeptTexts], each over its own file and key. */
    private class Slots {
        val generation = PairingGeneration()
        val files = mapOf("one" to MemoryTextStore(), "two" to MemoryTextStore())
        val keys = mapOf("one" to MemoryAesKeys(), "two" to MemoryAesKeys())
        val texts = KeptTexts(
            files.mapValues { (name, file) ->
                val key = keys.getValue(name)
                KeptText(EncryptedTextStore(file, AesGcmCipher(key, ByteArray(0)), key), generation)
            },
        )
    }

    @Test
    fun slotsKeepTheirTextsApartAndAnUnknownSlotIsNull() {
        val slots = Slots()
        assertTrue(slots.texts.slot("one")!!.keep("first"))
        assertTrue(slots.texts.slot("two")!!.keep("second"))
        assertEquals("first", slots.texts.slot("one")!!.read())
        assertEquals("second", slots.texts.slot("two")!!.read())
        assertNull(slots.texts.slot("three"))
    }

    @Test
    fun eraseClearsEverySlotAndItsKey() {
        val slots = Slots()
        slots.texts.slot("one")!!.keep("first")
        slots.texts.slot("two")!!.keep("second")
        slots.texts.erase()
        assertNull(slots.files.getValue("one").text)
        assertNull(slots.files.getValue("two").text)
        assertNull(slots.keys.getValue("one").existing())
        assertNull(slots.keys.getValue("two").existing())
    }

    @Test
    fun eraseTriesEverySlotWhenOneFailsAndReportsIt() {
        val slots = Slots()
        slots.texts.slot("one")!!.keep("first")
        slots.texts.slot("two")!!.keep("second")
        slots.files.getValue("one").failReads = true
        assertThrows(IOException::class.java) { slots.texts.erase() }
        assertNull(slots.files.getValue("two").text)
    }
}

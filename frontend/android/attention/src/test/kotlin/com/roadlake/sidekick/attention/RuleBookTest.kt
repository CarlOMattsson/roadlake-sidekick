package com.roadlake.sidekick.attention

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import com.roadlake.sidekick.attention.Rule as OwnerRule

private const val APP = "com.example.chat"

private val digest = OwnerRule(Selector.Channel(APP, "offers"), RuleOutcome.DIGEST)
private val pass = OwnerRule(digest.selector, RuleOutcome.PASS)
private val whole = OwnerRule(Selector.App(APP, linkedSetOf("offers", "news")), RuleOutcome.DIGEST)
private val person = OwnerRule(Selector.Conversation(APP, "family"), RuleOutcome.PROTECT)

class RuleBookTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val cipher = FakeCipher()
    private val logged = mutableListOf<AttentionEvent>()
    private var now = NOON

    private val directory: File by lazy { folder.newFolder() }

    /** A new process over the same files. */
    private fun book() = RuleBook(directory, cipher, { now }, { logged.add(it) })

    private fun RuleBook.rules() = current()!!.rules

    @Test
    fun `rules and their versions are kept over a restart, one for each selector`() {
        val book = book()
        assertTrue(book.set(digest))
        assertTrue(book.set(whole))
        assertTrue(book.set(person))
        now += HOUR
        assertTrue(book.set(pass))
        val kept = book().current()!!
        assertEquals(setOf(whole, person, pass), kept.rules.toSet())
        assertEquals(4, kept.version)
        assertEquals(RuleChange(4, NOON + HOUR, digest, pass), kept.changes.last())
        assertEquals(book.current(), kept)
    }

    @Test
    fun `the channel's name is kept with the rule, and a protected app needs no channel`() {
        val named = OwnerRule(digest.selector, RuleOutcome.PASS, "Offers")
        val app = OwnerRule(Selector.App(APP, emptySet()), RuleOutcome.PROTECT)
        book().set(named)
        book().set(app)
        assertEquals(listOf(named, app), book().rules())
    }

    @Test
    fun `saying the same again is not a change`() {
        val book = book()
        book.set(digest)
        val before = book.current()
        assertTrue(book.set(digest))
        assertTrue(book.remove(whole.selector))
        assertTrue(book.pause(false))
        assertEquals(before, book.current())
    }

    @Test
    fun `every change can be undone, one at a time`() {
        val book = book()
        book.set(digest)
        book.set(pass)
        book.remove(pass.selector)
        assertEquals(emptyList<OwnerRule>(), book.rules())
        assertTrue(book.undo())
        assertEquals(listOf(pass), book.rules())
        assertTrue(book().undo())
        assertEquals(listOf(digest), book().rules())
        val last = book()
        assertTrue(last.undo())
        assertEquals(emptyList<OwnerRule>(), last.rules())
        assertFalse(last.undo())
        assertEquals(6, last.current()!!.version)
    }

    @Test
    fun `only the latest changes can be undone`() {
        val book = book()
        repeat(Bounds.RULE_CHANGES + 5) { book.set(OwnerRule(Selector.Channel(APP, "channel$it"), RuleOutcome.DIGEST)) }
        repeat(Bounds.RULE_CHANGES) { assertTrue(book.undo()) }
        assertFalse(book.undo())
        assertEquals(5, book.rules().size)
    }

    @Test
    fun `the pause is kept and leaves the rules as they are`() {
        book().set(digest)
        assertTrue(book().pause(true))
        val kept = book().current()!!
        assertTrue(kept.paused)
        assertEquals(listOf(digest), kept.rules)
        assertTrue(book().pause(false))
        assertFalse(book().current()!!.paused)
    }

    @Test
    fun `a change that cannot be written did not happen`() {
        val book = book()
        book.set(digest)
        cipher.failWrites = true
        assertFalse(book.set(pass))
        assertFalse(book.undo())
        assertFalse(book.pause(true))
        assertEquals(listOf(digest), book.rules())
        assertEquals(List(3) { AttentionEvent.STORE_WRITE_FAILED }, logged)
    }

    @Test
    fun `while the rules cannot be read there are none and nothing is overwritten`() {
        book().set(digest)
        cipher.unavailable = true
        val book = book()
        assertNull(book.current())
        assertFalse(book.set(whole))
        assertEquals(AttentionEvent.STORE_READ_FAILED, logged.first())
        cipher.unavailable = false
        assertEquals(listOf(digest), book.rules())
    }

    @Test
    fun `rules that can never be read again are gone, and that is logged`() {
        book().set(digest)
        cipher.lost = true
        assertEquals(RuleSet(), book().current())
        assertEquals(listOf(AttentionEvent.STORE_LOST), logged)
        assertEquals(1, cipher.erased)
    }

    @Test
    fun `the rules have a sealed file of their own, and erasing takes the key and the file`() {
        val book = book()
        book.set(digest)
        assertEquals(listOf("rules.bin"), directory.list()!!.toList())
        assertTrue(book.erase())
        assertEquals(1, cipher.erased)
        assertEquals(emptyList<String>(), directory.list()!!.toList())
        assertEquals(RuleSet(), book.current())
    }

    @Test
    fun `a stored rule that cannot be expressed is not read as another`() {
        val stored = RuleCodec.encode(RuleSet(rules = listOf(digest))).replace(APP, "*")
        directory.resolve("rules.bin").writeBytes(cipher.seal(stored.toByteArray()))
        assertEquals(RuleSet(), book().current())
        assertEquals(listOf(AttentionEvent.STORE_LOST), logged)
    }
}

package com.roadlake.sidekick.interruptions

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

/** The digest's work queues what comes after it, whatever happens in the run. */
class DigestChainTest {
    private class Queued(val tag: String, val name: String, val at: Long)

    private var now = 1_000_000L
    private var nextTime: () -> Long? = { 2_000_000L }
    private var snoozeEnd: () -> Long? = { null }
    private var digest: () -> Unit = {}
    private var stopped = false
    private val cancelled = mutableListOf<String>()

    private fun run(running: String? = null): List<Queued> {
        val queued = mutableListOf<Queued>()
        DigestChain.run(running, { now }, digest, nextTime, snoozeEnd, { stopped }, { cancelled.add(it) }) { tag, name, at ->
            queued.add(Queued(tag, name, at))
        }
        return queued
    }

    @Test
    fun `a run a moment before its time queues that time under a name that is not its own`() {
        val first = run().single()
        now = first.at - 1
        val again = run(first.name).single()
        assertEquals(first.at, again.at)
        assertNotEquals(first.name, again.name)
        assertNotEquals(again.name, run(again.name).single().name)
    }

    @Test
    fun `a run that fails queues the next time all the same`() {
        digest = { throw IllegalStateException("store") }
        assertEquals(listOf(2_000_000L), run().map { it.at })
    }

    @Test
    fun `when the next time cannot be told the work tries again in a quarter`() {
        nextTime = { throw IllegalStateException("zone") }
        assertEquals(listOf(now + 15 * 60_000L), run().map { it.at })
    }

    @Test
    fun `a snooze that has not ended is queued again, under a name that is not the running one`() {
        snoozeEnd = { 1_500_000L }
        val first = run().single { it.tag == DigestChain.SNOOZE }
        assertEquals(1_500_000L, first.at)
        now = first.at - 1
        val again = run(first.name).single { it.tag == DigestChain.SNOOZE }
        assertEquals(first.at, again.at)
        assertNotEquals(first.name, again.name)
    }

    @Test
    fun `an ended snooze that could not be posted is not run again at once`() {
        snoozeEnd = { now - 1 }
        assertEquals(now + 15 * 60_000L, run().single { it.tag == DigestChain.SNOOZE }.at)
    }

    @Test
    fun `a run that was stopped queues nothing`() {
        snoozeEnd = { 1_500_000L }
        stopped = true
        assertEquals(emptyList<Queued>(), run("${DigestChain.TIMES}-a"))
    }

    @Test
    fun `a snooze run that queues the next time leaves no second chain of times waiting`() {
        val time = run("${DigestChain.SNOOZE}-a").single()
        val other = listOf("a", "b").map { "${DigestChain.TIMES}-$it" } - time.name
        assertEquals(other, cancelled)
        // A run of the times queues under the other name and cancels nothing of its own.
        cancelled.clear()
        run(time.name)
        assertEquals(emptyList<String>(), cancelled)
    }

    @Test
    fun `with the history off nothing is queued`() {
        nextTime = { null }
        assertEquals(emptyList<Queued>(), run())
    }
}

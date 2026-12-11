package com.roadlake.sidekick.wear.data

import com.roadlake.sidekick.companion.CompanionException
import com.roadlake.sidekick.companion.HttpResult
import com.roadlake.sidekick.today.Harness
import com.roadlake.sidekick.today.TASK_A
import com.roadlake.sidekick.today.TASK_B
import com.roadlake.sidekick.today.TodayRepository
import com.roadlake.sidekick.today.item
import com.roadlake.sidekick.today.todayPage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class WatchTodayTest {
    private val h = Harness()

    private fun read() = WatchToday.of(h.repo.state())!!

    private fun serve(page: String) = h.http.on { if (it.url.contains("/work/today")) HttpResult(200, page) else null }

    @Test
    fun aTickedRowStaysAsUndoableThenAsWaitingAndIsNotCounted() {
        serve(todayPage(item(TASK_A, "A", group = "overdue"), item(TASK_B, "B"), total = 12))
        h.repo.sync()
        assertEquals(listOf(RowPhase.OPEN, RowPhase.OPEN), read().rows.map { it.phase })
        assertEquals(listOf(true, false), read().rows.map { it.overdue })
        assertEquals(12 to 10, read().left to read().notShown)

        h.repo.enqueueCompletion(TASK_A, TodayRepository.UNDO_WINDOW_MILLIS)
        assertEquals(RowPhase.DONE_UNDOABLE, read().rows.first().phase)
        assertEquals(11 to 10, read().left to read().notShown)

        h.now += TodayRepository.UNDO_WINDOW_MILLIS + 1
        assertEquals(RowPhase.DONE, read().rows.first().phase)
    }

    @Test
    fun aMovedRowIsUndoableAndCanBeTakenBack() {
        serve(todayPage(item(TASK_A, "A")))
        h.repo.sync()
        h.repo.enqueueTomorrow(TASK_A, TodayRepository.UNDO_WINDOW_MILLIS)
        assertEquals(RowPhase.MOVING_UNDOABLE, read().rows.single().phase)
        assertEquals(0, read().left)
        h.repo.undoCompletion(TASK_A)
        assertEquals(RowPhase.OPEN, read().rows.single().phase)
    }

    @Test
    fun withoutAnAnswerTheListSaysWhenItWasRead() {
        serve(todayPage(item(TASK_A, "A")))
        h.repo.sync()
        assertNull(read().offlineSinceMillis)
        val readAt = h.now
        h.now += 60_000
        h.http.on { CompanionException("network") }
        h.repo.sync()
        assertEquals(readAt, read().offlineSinceMillis)
        assertEquals("A", read().rows.single().title)
    }

    @Test
    fun beforeTheFirstReadThereIsNothing() {
        assertNull(WatchToday.of(h.repo.state()))
        assertNull(WatchToday.of(Harness(paired = false).repo.state()))
    }
}

package com.roadlake.sidekick.today

import com.roadlake.sidekick.companion.HttpResult
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** "Imorgon": a Task moved to a day, queued beside the completions and held to the same rules. */
class RescheduleOutboxTest {
    private val movePath = "/companion/v1/tasks/$TASK_A/reschedule"
    private val h = Harness()

    private fun today(vararg items: String) = h.http.on { if (it.url.contains("/work/today")) HttpResult(200, todayPage(*items)) else null }

    private fun answerMove(status: Int) = h.http.on { if (it.url.endsWith(movePath)) HttpResult(status, "{}") else null }

    private fun ready() = h.repo.state() as TodayState.Ready

    private fun dayOf(entry: OutboxEntry) = JSONObject(entry.bodyJson()).getString("day")

    @Test
    fun aMoveSurvivesARestartAndNamesNothingButTheDay() {
        h.outbox.enqueueReschedule(TASK_A, 3, "2026-12-12", "watch-key-1")
        val entry = Outbox(h.outboxText) { h.now }.pending().single()
        assertEquals(OutboxKind.TASK_RESCHEDULE, entry.kind)
        assertEquals(movePath, entry.path)
        assertEquals("""{"version":3,"day":"2026-12-12"}""", entry.bodyJson())
    }

    @Test
    fun theSamePressIsOneMoveAndALaterDayReplacesAnUnsentOne() {
        val first = h.outbox.enqueueReschedule(TASK_A, 3, "2026-12-12", "watch-key-1")!!
        assertEquals(first.idempotencyKey, h.outbox.enqueueReschedule(TASK_A, 3, "2026-12-12", "watch-key-1")!!.idempotencyKey)
        val second = h.outbox.enqueueReschedule(TASK_A, 3, "2026-12-14", "watch-key-2")!!
        assertEquals("2026-12-14", dayOf(h.outbox.pending().single()))
        assertFalse("another body never travels under the first key", second.idempotencyKey == first.idempotencyKey)
    }

    @Test
    fun aCompletionReplacesAnUnsentMoveAndAMoveNeverReplacesACompletion() {
        h.outbox.enqueueReschedule(TASK_A, 3, "2026-12-12", "watch-key-1")
        h.outbox.enqueueReschedule(TASK_B, 1, "2026-12-12", "watch-key-2")
        h.outbox.enqueue(TASK_A, 3, "watch-key-3")
        assertEquals(
            listOf(TASK_B to OutboxKind.TASK_RESCHEDULE, TASK_A to OutboxKind.TASK_COMPLETION),
            h.outbox.pending().map { it.subjectId to it.kind },
        )
        val kept = h.outbox.enqueueReschedule(TASK_A, 3, "2026-12-12", "watch-key-4")!!
        assertEquals(OutboxKind.TASK_COMPLETION, kept.kind)
        assertEquals(2, h.outbox.pending().size)
    }

    @Test
    fun aMoveThatMayHaveReachedTheServerIsNotTakenBackByACompletion() {
        h.outbox.enqueueReschedule(TASK_A, 3, "2026-12-12", "watch-key-1")
        h.outbox.recordAttempt(TASK_A, "watch-key-1")
        h.outbox.enqueue(TASK_A, 3, "watch-key-2")
        assertEquals(listOf(OutboxKind.TASK_RESCHEDULE, OutboxKind.TASK_COMPLETION), h.outbox.pending().map { it.kind })
    }

    @Test
    fun aRowMovedToTomorrowIsShownAsMovingAndLeavesTodayWhenTheServerTookIt() {
        today(item(TASK_A, "A", version = 3), item(TASK_B, "B"))
        h.repo.sync()
        assertEquals(EnqueueResult.QUEUED, h.repo.enqueueTomorrow(TASK_A))
        assertEquals(setOf(TASK_A), ready().movingTaskIds)
        assertTrue("it is not shown as done", ready().pendingTaskIds.isEmpty())
        answerMove(200)
        today(item(TASK_B, "B"))
        assertEquals(SyncResult.UPDATED, h.repo.sync())
        assertEquals(listOf(TASK_B), ready().snapshot.tasks.map { it.id })
        assertTrue(ready().movingTaskIds.isEmpty())
    }

    @Test
    fun aHeldMoveCanBeTakenBack() {
        today(item(TASK_A, "A", version = 3))
        h.repo.sync()
        h.repo.enqueueTomorrow(TASK_A, TodayRepository.UNDO_WINDOW_MILLIS)
        assertEquals(setOf(TASK_A), ready().undoTaskIds)
        assertTrue(h.repo.undoCompletion(TASK_A))
        assertTrue(h.outbox.pending().isEmpty())
    }

    @Test
    fun aRefusedMoveIsToldAndLeavesTheQueue() {
        today(item(TASK_A, "A", version = 4))
        h.repo.sync()
        for ((status, notice) in listOf(409 to TodayNotice.CONFLICT, 403 to TodayNotice.MOVE_REJECTED)) {
            answerMove(status)
            h.repo.enqueueTomorrow(TASK_A)
            h.repo.sync()
            assertEquals(notice, ready().snapshot.notice)
            assertTrue(h.outbox.pending().isEmpty())
            assertTrue("a tap is never kept as a failed write", h.repo.failedWrites().isEmpty())
        }
        assertEquals(2, h.refused.size)
    }

    @Test
    fun anExpiredMoveIsCountedAndAnUnpairedPhoneQueuesNone() {
        h.outbox.enqueueReschedule(TASK_A, 3, "2026-12-12", "watch-key-1")
        h.now += Outbox.MAX_AGE_MILLIS + 1
        assertEquals(1, h.outbox.expiredCount())
        assertTrue(h.outbox.failed().isEmpty())
        val unpaired = Harness(paired = false)
        assertEquals(EnqueueResult.NOT_PAIRED, unpaired.repo.enqueueTomorrow(TASK_A, 3) { "watch-$it" })
        assertNull(unpaired.outboxText.text)
    }
}

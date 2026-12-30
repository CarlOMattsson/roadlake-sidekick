package com.roadlake.sidekick.health

import com.roadlake.sidekick.today.MemoryTextStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test
import java.util.TimeZone

class HealthQuestionBookTest {
    private val store = MemoryTextStore()
    private val book = HealthQuestionBook(store)
    private val day = "2026-03-10"

    private fun question(slot: QuestionSlot, from: Int, until: Int, everyDays: Int = 1) =
        HealthQuestion(slot, slot.wire, 1, from, until, everyDays, "Hur sov du i natt?", "How did you sleep last night?")

    private val morning = question(QuestionSlot.MORNING, 7 * 60 + 30, 10 * 60)
    private val evening = question(QuestionSlot.EVENING, 20 * 60 + 30, 22 * 60 + 30)

    private fun due(slot: QuestionSlot, now: Long, zone: TimeZone = STOCKHOLM) = book.due(slot, now, zone)

    /** Shown and left unanswered on [days]. */
    private fun silent(vararg days: String) = days.forEach { book.shown(it, QuestionSlot.EVENING) }

    @Test
    fun `a question is asked only inside its hours`() {
        book.replace(listOf(morning))
        assertNull(due(QuestionSlot.MORNING, at(day, 7, 29)))
        assertEquals(at(day, 10), due(QuestionSlot.MORNING, at(day, 9))!!.until)
        assertNull(due(QuestionSlot.MORNING, at(day, 10)))
        assertNull(due(QuestionSlot.EVENING, at(day, 21)))
        assertEquals(at(day, 7, 30), book.next(QuestionSlot.MORNING, at(day, 6), STOCKHOLM))
        assertEquals(at("2026-03-11", 7, 30), book.next(QuestionSlot.MORNING, at(day, 8), STOCKHOLM))
    }

    @Test
    fun `it is gone after three hours however wide the hours are`() {
        book.replace(listOf(question(QuestionSlot.MORNING, 6 * 60, 14 * 60)))
        assertEquals(at(day, 11), due(QuestionSlot.MORNING, at(day, 8))!!.until)
    }

    @Test
    fun `it is never shown twice and not after it is answered or skipped`() {
        book.replace(listOf(morning, evening))
        book.shown(day, QuestionSlot.MORNING)
        assertNull(due(QuestionSlot.MORNING, at(day, 9)))
        book.skipped(day, QuestionSlot.EVENING)
        assertNull(due(QuestionSlot.EVENING, at(day, 21)))
        book.answered("2026-03-11", QuestionSlot.MORNING)
        assertNull(due(QuestionSlot.MORNING, at("2026-03-11", 9)))
    }

    @Test
    fun `the hours follow the owner's zone, over summer time too`() {
        book.replace(listOf(morning))
        val tokyo = TimeZone.getTimeZone("Asia/Tokyo")
        assertEquals(at(day, 7, 30, tokyo), book.next(QuestionSlot.MORNING, at(day, 3, 0, tokyo), tokyo))
        assertEquals(at("2026-03-29", 7, 30), book.next(QuestionSlot.MORNING, at("2026-03-29", 1), STOCKHOLM))
    }

    @Test
    fun `three silent days leave the evening, seven more leave nothing until resumed`() {
        book.replace(listOf(morning, evening))
        silent("2026-03-01", "2026-03-02", "2026-03-03")
        assertEquals(AskingMode.EVENING_ONLY, book.mode(at(day, 9), STOCKHOLM))
        assertNull(due(QuestionSlot.MORNING, at(day, 9)))
        assertEquals(evening, due(QuestionSlot.EVENING, at(day, 21))!!.question)
        silent("2026-03-04", "2026-03-05", "2026-03-06", "2026-03-07", "2026-03-08", "2026-03-09")
        assertEquals(AskingMode.EVENING_ONLY, book.mode(at(day, 9), STOCKHOLM))
        silent(day)
        assertEquals(AskingMode.PAUSED, book.mode(at("2026-03-11", 9), STOCKHOLM))
        assertNull(book.next(QuestionSlot.EVENING, at("2026-03-11", 9), STOCKHOLM))
        book.resume()
        assertEquals(AskingMode.ALL, book.mode(at("2026-03-11", 9), STOCKHOLM))
    }

    @Test
    fun `an answer ends the silence, turning it off and on too, new hours do not`() {
        book.replace(listOf(morning, evening))
        silent("2026-03-01", "2026-03-02", "2026-03-03")
        book.replace(listOf(morning, evening.copy(from = 20 * 60)))
        assertEquals(AskingMode.EVENING_ONLY, book.mode(at(day), STOCKHOLM))
        book.answered(day, null)
        assertEquals(AskingMode.ALL, book.mode(at(day), STOCKHOLM))
        silent("2026-03-11", "2026-03-12", "2026-03-13")
        book.replace(emptyList())
        book.replace(listOf(morning, evening))
        assertEquals(AskingMode.ALL, book.mode(at("2026-03-14"), STOCKHOLM))
    }

    @Test
    fun `a weekly question keeps its day`() {
        book.replace(listOf(question(QuestionSlot.EVENING, 20 * 60, 22 * 60, everyDays = 7)))
        val first = book.next(QuestionSlot.EVENING, at(day), STOCKHOLM)!!
        val second = book.next(QuestionSlot.EVENING, first, STOCKHOLM)!!
        assertEquals(7, Days.number(Days.of(second, STOCKHOLM)) - Days.number(Days.of(first, STOCKHOLM)))
    }

    @Test
    fun `questions that make no sense are refused`() {
        for (bad in listOf(morning.copy(until = morning.from), morning.copy(textSv = " "), morning.copy(instrument = "No"))) {
            assertThrows(HealthException::class.java) { book.replace(listOf(bad)) }
        }
        assertThrows(HealthException::class.java) { book.replace(listOf(morning, morning)) }
        assertEquals(morning, HealthQuestionBook.questionOf(HealthQuestionBook.encode(morning)))
    }

    @Test
    fun `erasing leaves nothing`() {
        book.replace(listOf(morning))
        book.erase()
        assertNull(store.text)
    }
}

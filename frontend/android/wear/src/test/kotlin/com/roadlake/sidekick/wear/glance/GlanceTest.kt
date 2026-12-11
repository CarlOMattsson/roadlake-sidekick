package com.roadlake.sidekick.wear.glance

import com.roadlake.sidekick.companion.HttpResult
import com.roadlake.sidekick.today.Harness
import com.roadlake.sidekick.today.TASK_A
import com.roadlake.sidekick.today.TASK_B
import com.roadlake.sidekick.today.TodayState
import com.roadlake.sidekick.today.item
import com.roadlake.sidekick.today.todayPage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class GlanceTest {
    private val h = Harness()
    private val secret = "Ring kliniken om provsvaren"

    private fun serve(vararg titles: String, total: Int = titles.size) {
        val ids = listOf(TASK_A, TASK_B) + (1..9).map { "019f0000-0000-7000-8000-00000000000$it" }
        val rows = titles.mapIndexed { i, title -> item(ids[i], title) }.toTypedArray()
        h.http.on { HttpResult(200, todayPage(*rows, total = total)) }
        h.repo.sync()
    }

    private fun glance(hide: Boolean = false) = Glance.of(h.repo.state(), hide)

    @Test
    fun theTileShowsThreeTitlesAndHowManyMore() {
        serve("A", "B", "C", "D", total = 12)
        val day = glance() as Glance.Day
        assertEquals(listOf("A", "B", "C"), day.titles)
        assertEquals(12 to 9, day.left to day.more)
        assertEquals(h.now, day.readAtMillis)
    }

    @Test
    fun aTickedTaskLeavesTheTileAtOnce() {
        serve("A", "B")
        h.repo.enqueueCompletion(TASK_A)
        assertEquals(listOf("B") to 1, (glance() as Glance.Day).let { it.titles to it.left })
    }

    @Test
    fun withHiddenTitlesTheTileIsGivenNone() {
        serve(secret, "B")
        val day = glance(hide = true)
        assertEquals(2, (day as Glance.Day).left)
        assertTrue(day.titles.isEmpty())
        assertTrue(secret !in day.toString())
    }

    @Test
    fun theComplicationIsANumberWhateverTheTasksAreCalled() {
        serve(secret, "B", total = 12)
        val count = GlanceCount.of(glance())
        assertEquals("12", count.text)
        assertTrue(secret !in count.toString())
        // The type has nowhere to put a title: one field, a number.
        assertEquals(
            listOf(Int::class.javaObjectType),
            GlanceCount::class.java.declaredFields.filterNot {
                it.isSynthetic ||
                    it.name == "Companion" ||
                    java.lang.reflect.Modifier.isStatic(it.modifiers)
            }.map { it.type },
        )
    }

    @Test
    fun aComplicationIsAtMostThreeCharacters() {
        assertEquals(listOf("–", "0", "99", "99+"), listOf(null, 0, 99, 100).map { GlanceCount(it).text })
    }

    @Test
    fun withoutAPairingOrAReadThereIsNothingToCount() {
        assertEquals(Glance.NotRead, glance())
        assertEquals(Glance.NotPaired, Glance.of(TodayState.NotPaired, false))
        assertEquals("–", GlanceCount.of(Glance.NotPaired).text)
    }
}

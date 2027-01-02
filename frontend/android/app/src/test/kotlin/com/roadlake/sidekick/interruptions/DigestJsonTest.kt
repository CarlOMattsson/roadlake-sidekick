package com.roadlake.sidekick.interruptions

import com.roadlake.sidekick.attention.DigestGroup
import com.roadlake.sidekick.attention.DigestItem
import com.roadlake.sidekick.attention.DigestStatus
import com.roadlake.sidekick.attention.DigestTimes
import com.roadlake.sidekick.attention.HistoryState
import com.roadlake.sidekick.attention.Status
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** The digest as it crosses the bridge (frontend/src/mobile/attention-native.ts is the other side). */
class DigestJsonTest {
    private val apps = AppNames({ "Unknown app" }) { "Example Shop" }

    private val item = DigestItem("abc", 7, "Weekend offer", listOf("Half price", " "), waiting = true, onScreen = false)

    @Test
    fun `what was collected crosses with its text and without the package or the channel id`() {
        val json = digestJson(listOf(DigestGroup("com.example.shop", "id-offers", "Offers", listOf(item))), apps)
        assertTrue(json.getBoolean("readable"))
        assertFalse("com.example.shop" in json.toString())
        assertFalse("id-offers" in json.toString())
        val group = json.getJSONArray("groups").getJSONObject(0)
        assertEquals("Example Shop", group.getString("app"))
        assertEquals("Offers", group.getString("channel"))
        val shown = group.getJSONArray("items").getJSONObject(0)
        assertEquals("Weekend offer", shown.getString("title"))
        assertEquals(1, shown.getJSONArray("lines").length())
        assertTrue(shown.getBoolean("waiting"))
        assertFalse(shown.getBoolean("taskMade"))
    }

    @Test
    fun `two apps of the same name are told apart, the same way wherever they are named`() {
        val names = listOf("com.example.shop", "com.example.other").map(apps::name)
        assertEquals(listOf("Example Shop", "Example Shop\u00a0(2)"), names)
        val group = digestJson(listOf(DigestGroup("com.example.other", null, null, listOf(item))), apps)
            .getJSONArray("groups").getJSONObject(0)
        assertEquals("Example Shop\u00a0(2)", group.getString("app"))
    }

    @Test
    fun `what cannot be read is not sent as nothing collected`() {
        assertFalse(digestJson(null, apps).getBoolean("readable"))
        assertTrue(digestJson(emptyList(), apps).getBoolean("readable"))
    }

    @Test
    fun `the state says when the next digest comes, and never for no time yet`() {
        val status = DigestStatus(
            supported = true, accessGranted = true, listener = Status.COLLECTING, history = HistoryState.ON, lastEventAt = 5,
            lastDigestAt = 0, waiting = 3, gaps = emptyList(), rulesPaused = false, rulesLost = true, full = false, storeProblem = false,
            times = DigestTimes(),
        )
        val json = digestStatusJson(status, nextAt = 99, allowed = false)
        assertEquals("on", json.getString("state"))
        assertEquals(720, json.getInt("first"))
        assertEquals(1050, json.getInt("second"))
        assertEquals(99, json.getLong("nextAt"))
        assertEquals(3, json.getInt("waiting"))
        assertFalse(json.getBoolean("allowed"))
        assertFalse(json.has("lastAt"))
        assertTrue(json.getBoolean("rulesLost"))
    }

    @Test
    fun `two times of a day in order are the only ones taken`() {
        assertEquals(DigestTimes(480, 1200), digestTimes(480, 1200))
        for ((first, second) in listOf(1200 to 480, 480 to 480, -1 to 480, 480 to 1440, null to 480, 480 to null)) {
            assertNull(digestTimes(first, second))
        }
    }

    @Test
    fun `the notification leads to a view that the page knows`() {
        val views = File("../../src/mobile/launch-hint.ts").readText()
        assertTrue("?view=digest" in views)
        assertTrue("sidekick://open?view=digest" in File("src/main/kotlin/com/roadlake/sidekick/widget/TodayWidget.kt").readText())
        assertTrue("DeepLinks.digest(" in File("src/main/kotlin/com/roadlake/sidekick/interruptions/DigestNotification.kt").readText())
    }
}

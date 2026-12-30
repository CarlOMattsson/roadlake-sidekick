package com.roadlake.sidekick.interruptions

import com.roadlake.sidekick.attention.Advice
import com.roadlake.sidekick.attention.Gap
import com.roadlake.sidekick.attention.GapReason
import com.roadlake.sidekick.attention.Overview
import com.roadlake.sidekick.attention.Report
import com.roadlake.sidekick.attention.SourceReport
import com.roadlake.sidekick.attention.Status
import com.roadlake.sidekick.attention.Totals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** What crosses the bridge to the page (frontend/src/mobile/attention-native.ts is the other side). */
class OverviewJsonTest {
    private val source = SourceReport(
        id = "0f1e2d",
        packageName = "com.example.shop",
        channelId = "offers-channel",
        channelName = "Offers",
        conversation = false,
        today = Totals(received = 3, interruptions = 2),
        week = Totals(received = 12, interruptions = 9),
        opened = 1,
        advice = Advice.COULD_COLLECT,
    )

    private val report = Report(
        since = 1_000,
        today = Totals(received = 3, interruptions = 2, protected = 4),
        week = Totals(received = 12, interruptions = 9, protected = 7),
        sources = listOf(source),
        gaps = listOf(Gap(2_000, null, GapReason.ACCESS_OFF)),
    )

    @Test
    fun `the page gets labels, numbers and closed words, and no package or channel id`() {
        val json = overviewJson(Overview(true, Status.ACCESS_REVOKED, report), AppNames({ "Unknown app" }) { "Example Shop" })
        assertEquals("access_revoked", json.getString("status"))
        assertEquals(4, json.getJSONObject("today").getInt("protected"))
        val row = json.getJSONArray("sources").getJSONObject(0)
        assertEquals("Example Shop", row.getString("app"))
        assertEquals("Offers", row.getString("channel"))
        assertEquals(9, row.getJSONObject("week").getInt("interruptions"))
        assertEquals("could_collect", row.getString("advice"))
        assertEquals("access_off", json.getJSONArray("gaps").getJSONObject(0).getString("reason"))
        assertFalse(json.getJSONArray("gaps").getJSONObject(0).has("to"))
        val text = json.toString()
        assertFalse(text, "com.example.shop" in text)
        assertFalse(text, "offers-channel" in text)
    }

    @Test
    fun `a phone that is too old says only that`() {
        val json = overviewJson(Overview(false, Status.ACCESS_MISSING, null), AppNames({ "Unknown app" }) { it })
        assertFalse(json.getBoolean("supported"))
        assertEquals(0, json.getJSONArray("sources").length())
    }

    @Test
    fun `a channel without a name is left out rather than shown empty`() {
        val nameless = report.copy(sources = listOf(source.copy(channelName = null)))
        val row = overviewJson(
            Overview(true, Status.COLLECTING, nameless),
            AppNames({
                "Unknown app"
            }) { "x" },
        ).getJSONArray("sources").getJSONObject(0)
        assertTrue(!row.has("channel"))
    }

    @Test
    fun `two apps with the same name have ids of their own, that do not say which they are`() {
        val twin = report.copy(
            sources = listOf(source, source.copy(id = "3c4d", packageName = "com.example.shop.two"), source.copy(id = "5e6f")),
        )
        val names = AppNames({ "Unknown app" }) { "Example Shop" }
        val rows = overviewJson(Overview(true, Status.COLLECTING, twin), names).getJSONArray("sources")
        val ids = (0 until 3).map { rows.getJSONObject(it).getString("appId") }
        assertEquals(ids[0], ids[2])
        assertTrue(ids[0] != ids[1])
        assertFalse(rows.toString(), "com.example" in rows.toString())
    }

    @Test
    fun `an app whose name cannot be read gets neutral words, never its package name`() {
        val overview = Overview(true, Status.COLLECTING, report)
        // Not visible to Sidekick, no label (Android then answers with the package name), and an empty one.
        for (found in listOf(null, "com.example.shop", " ")) {
            val json = overviewJson(overview, AppNames({ "Unknown app" }) { found })
            assertEquals("Unknown app", json.getJSONArray("sources").getJSONObject(0).getString("app"))
            assertFalse(json.toString(), "com.example.shop" in json.toString())
        }
    }
}

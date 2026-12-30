package com.roadlake.sidekick.interruptions

import com.roadlake.sidekick.attention.AttentionCipher
import com.roadlake.sidekick.attention.AttentionController
import com.roadlake.sidekick.attention.AttentionSettings
import com.roadlake.sidekick.attention.AttentionStore
import com.roadlake.sidekick.attention.NotificationText
import com.roadlake.sidekick.attention.Observed
import com.roadlake.sidekick.attention.Overview
import com.roadlake.sidekick.attention.Protection
import com.roadlake.sidekick.attention.Status
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.util.TimeZone

/** From what the listener reads to what crosses the bridge: a conversation's channel arrives without a name. */
class ConversationBridgeTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val plain = object : AttentionCipher {
        override fun seal(plain: ByteArray) = plain

        override fun open(sealed: ByteArray) = sealed

        override fun erase() = Unit
    }

    private val settings = object : AttentionSettings {
        override var paused = false
        override var resumedAt = 0L
    }

    @Test
    fun `no name, id or short sender of a conversation crosses the bridge, whichever notification comes first`() {
        fun notification(key: String, sender: String, summary: Boolean) = Observed(
            key = key,
            packageName = "com.example.chat",
            channelId = "MARK-ID",
            postedChannelId = "MARK-ID",
            channelName = "MARK-NAME Qz",
            category = if (summary) null else "msg",
            groupSummary = summary,
            postedAt = 1_800_000_000_000,
            content = { NotificationText(listOf(sender)) },
        )
        val child = notification("child", "Qz", summary = false)
        val summary = notification("summary", "Example Chat", summary = true)
        for (order in listOf(listOf(child, summary), listOf(summary, child))) {
            val controller = AttentionController(
                store = AttentionStore(folder.newFolder(), plain),
                settings = settings,
                protection = Protection(dialerPackage = { null }, nanoTime = { 0L }),
                zone = { TimeZone.getTimeZone("UTC") },
                clock = { 1_800_000_000_000 },
                log = {},
            )
            controller.connected(emptyList())
            order.forEach { controller.posted(it) }
            val overview = Overview(true, Status.COLLECTING, controller.report(granted = true, smsPackage = null))
            val json = overviewJson(overview, AppNames({ "Unknown app" }) { "Example Chat App" })
            val row = json.getJSONArray("sources").getJSONObject(0)
            assertTrue(row.getBoolean("conversation"))
            assertFalse(row.has("channel"))
            for (mark in listOf("MARK", "Qz")) assertFalse(json.toString(), mark in json.toString())
        }
    }
}

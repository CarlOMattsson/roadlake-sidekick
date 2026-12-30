package com.roadlake.sidekick.interruptions

import com.roadlake.sidekick.attention.AttentionCipher
import com.roadlake.sidekick.attention.AttentionController
import com.roadlake.sidekick.attention.AttentionSettings
import com.roadlake.sidekick.attention.AttentionStore
import com.roadlake.sidekick.attention.Guidance
import com.roadlake.sidekick.attention.Observed
import com.roadlake.sidekick.attention.OpenedSettings
import com.roadlake.sidekick.attention.Overview
import com.roadlake.sidekick.attention.Protection
import com.roadlake.sidekick.attention.RuleBook
import com.roadlake.sidekick.attention.Status
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.IOException
import java.util.TimeZone

private const val NOW = 1_800_014_400_000

/** The rules and the way back as they cross the bridge (frontend/src/mobile/attention-native.ts is the other side). */
class GuidanceJsonTest {
    @get:Rule
    val folder = TemporaryFolder()

    private class PlainCipher : AttentionCipher {
        var unavailable = false

        override fun seal(plain: ByteArray) = plain

        override fun open(sealed: ByteArray) = if (unavailable) throw IOException("fake") else sealed

        override fun erase() = Unit
    }

    private val settings = object : AttentionSettings {
        override var paused = false
        override var resumedAt = 0L
    }

    private val controller by lazy {
        AttentionController(
            store = AttentionStore(folder.newFolder(), PlainCipher()),
            settings = settings,
            protection = Protection(dialerPackage = { null }, nanoTime = { 0L }),
            zone = { TimeZone.getTimeZone("UTC") },
            clock = { NOW },
            log = {},
        )
    }

    private fun guidance(cipher: PlainCipher = PlainCipher()): Guidance {
        val directory = folder.newFolder()
        return Guidance(
            controller,
            RuleBook(directory, cipher, { NOW }, {}),
            OpenedSettings(directory, cipher, { NOW }, {}),
        ) {}
    }

    private fun post(channelId: String, conversation: Boolean = false) = controller.posted(
        Observed(
            key = channelId,
            packageName = "com.example.shop",
            channelId = "id-$channelId",
            channelName = channelId,
            conversation = conversation,
            postedAt = NOW,
            alertedAt = NOW,
        ),
    )

    private val apps = AppNames({ "Unknown app" }) { "Example Shop" }

    private fun GuidanceJson.overview(): JSONObject {
        val report = controller.report(granted = true, smsPackage = null)
        return addTo(overviewJson(Overview(true, Status.COLLECTING, report), apps, ::source))
    }

    private fun JSONObject.source(channel: String?): JSONObject {
        val sources = getJSONArray("sources")
        return (0 until sources.length()).map { sources.getJSONObject(it) }.single { it.opt("channel") == channel }
    }

    private fun JSONObject.first(list: String) = getJSONArray(list).getJSONObject(0)

    @Test
    fun `a rule is previewed, confirmed as it was shown, listed and undone`() {
        controller.connected(emptyList())
        post("Offers")
        post("Orders")
        val guidance = guidance()
        val json = GuidanceJson(guidance, apps)
        val id = json.overview().source("Offers").getString("id")

        val preview = json.preview(id, whole = true, outcome = "pass")
        assertTrue(preview.getBoolean("available"))
        assertFalse(preview.getBoolean("current"))
        assertEquals(2, preview.getJSONObject("applied").getInt("received"))
        assertEquals("[\"Offers\",\"Orders\"]", preview.getJSONObject("channels").getJSONArray("names").toString())
        assertEquals(0, json.overview().getJSONObject("rules").getJSONArray("items").length())

        // A channel that came after the preview was not in it, so it is not in the rule either.
        post("Later")
        assertTrue(json.confirm(preview.getString("id")))
        val overview = json.overview()
        val rule = overview.getJSONObject("rules").first("items")
        assertEquals("Example Shop", rule.getString("app"))
        assertTrue(rule.getBoolean("whole"))
        assertEquals("pass", rule.getString("outcome"))
        assertEquals("pass", overview.source("Orders").getString("rule"))
        assertFalse(overview.source("Later").has("rule"))
        assertEquals(3, overview.source("Later").getInt("appChannels"))
        assertEquals(NOW, overview.getJSONObject("rules").first("changes").getLong("at"))

        assertTrue(json.remove(rule.getString("id")))
        assertEquals("pass", json.overview().getJSONObject("rules").first("changes").getString("before"))
        assertTrue(guidance.undo())
        assertEquals("pass", json.overview().source("Offers").getString("rule"))
    }

    @Test
    fun `the preview says when the rule is there already or replaces another`() {
        controller.connected(emptyList())
        post("Offers")
        val json = GuidanceJson(guidance(), apps)
        val id = json.overview().source("Offers").getString("id")
        json.confirm(json.preview(id, whole = false, outcome = "pass").getString("id"))
        assertTrue(json.preview(id, whole = false, outcome = "pass").getBoolean("current"))
        val other = json.preview(id, whole = false, outcome = "protect")
        assertFalse(other.getBoolean("current"))
        assertEquals("pass", other.getString("replaces"))
    }

    @Test
    fun `a pause takes back a rule from its source and leaves a protecting one`() {
        controller.connected(emptyList())
        post("Offers")
        post("Orders")
        val guidance = guidance()
        val json = GuidanceJson(guidance, apps)
        val before = json.overview()
        json.confirm(json.preview(before.source("Offers").getString("id"), whole = false, outcome = "pass").getString("id"))
        json.confirm(json.preview(before.source("Orders").getString("id"), whole = false, outcome = "protect").getString("id"))
        guidance.pause(true)
        val paused = json.overview()
        assertTrue(paused.getJSONObject("rules").getBoolean("paused"))
        assertFalse(paused.source("Offers").has("rule"))
        assertEquals("protect", paused.source("Orders").getString("rule"))
    }

    @Test
    fun `only what is offered can be previewed, and only what was previewed can be confirmed`() {
        controller.connected(emptyList())
        post("Offers")
        post("Family", conversation = true)
        val json = GuidanceJson(guidance(), apps)
        val id = json.overview().source("Offers").getString("id")
        for (outcome in listOf("defer", "DIGEST", null)) assertFalse(json.preview(id, whole = false, outcome).getBoolean("available"))
        assertFalse(json.preview("unknown", whole = false, outcome = "pass").getBoolean("available"))
        for (made in listOf("r1", "com.example.shop", null)) assertFalse(json.confirm(made))
        val conversations = json.overview().source(null)
        assertFalse(conversations.getBoolean("ownChannel"))
        assertFalse(json.preview(conversations.getString("id"), whole = false, outcome = "protect").getBoolean("available"))
    }

    @Test
    fun `what was opened has a way back, and no package or channel id crosses`() {
        controller.connected(emptyList())
        post("Offers")
        val guidance = guidance()
        val json = GuidanceJson(guidance, apps)
        val id = json.overview().source("Offers").getString("id")
        val entry = json.entryId(guidance.noteOpened(controller.sourceOf(id)!!)!!)
        json.confirm(json.preview(id, whole = false, outcome = "pass").getString("id"))
        val overview = json.overview()
        assertEquals(entry, overview.first("opened").getString("id"))
        assertEquals("Offers", overview.first("opened").getString("channel"))
        assertEquals(NOW, overview.source("Offers").getLong("openedAt"))
        assertEquals("id-Offers", json.openedAgain(entry)?.channelId)
        for (hidden in listOf("com.example", "id-Offers")) assertFalse(overview.toString(), hidden in overview.toString())
        assertTrue(json.forget(entry))
        assertEquals(0, json.overview().getJSONArray("opened").length())
    }

    @Test
    fun `rules that cannot be read are said to be so, and are never shown as none`() {
        controller.connected(emptyList())
        post("Offers")
        val cipher = PlainCipher()
        val directory = folder.newFolder()
        RuleBook(directory, cipher, { NOW }, {}).pause(true)
        cipher.unavailable = true
        val unread = Guidance(controller, RuleBook(directory, cipher, { NOW }, {}), OpenedSettings(directory, cipher, { NOW }, {})) {}
        val overview = GuidanceJson(unread, apps).overview()
        assertTrue(overview.getJSONObject("rules").getBoolean("problem"))
        assertFalse(overview.getBoolean("openedProblem"))
    }
}

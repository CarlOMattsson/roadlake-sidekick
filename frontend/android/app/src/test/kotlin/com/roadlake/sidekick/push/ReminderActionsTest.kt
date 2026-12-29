package com.roadlake.sidekick.push

import com.roadlake.sidekick.companion.CompanionException
import com.roadlake.sidekick.companion.HttpResult
import com.roadlake.sidekick.companion.IsoInstant
import com.roadlake.sidekick.companion.Pairing
import com.roadlake.sidekick.today.EnqueueResult
import com.roadlake.sidekick.today.Harness
import com.roadlake.sidekick.today.Outbox
import com.roadlake.sidekick.today.SyncResult
import com.roadlake.sidekick.today.TASK_A
import com.roadlake.sidekick.today.TodayRepository
import com.roadlake.sidekick.today.item
import com.roadlake.sidekick.today.todayPage
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.TimeZone

private object Words : ReminderTexts {
    override fun summary(today: Int, overdue: Int) = "$today/$overdue"

    override fun dueAt(clock: String) = clock

    override fun test() = "test"

    override fun action(action: ReminderAction) = action.wire

    override fun publicTitle(count: Int) = "Sidekick · $count"
}

/** What the server says is due, and what it lets this device do. */
private fun pendingBody(
    actions: String? = "[\"complete\"]",
    version: String? = "3",
    kind: String = "due",
    task: String? = TASK_A,
    showing: String? = null,
) = """{${actions?.let { "\"actions\":$it," } ?: ""}"items":[{"id":"r1","kind":"$kind","title":"Hemlig titel","task_id":${
    task?.let { "\"$it\"" }
},"due_at":null${version?.let { ",\"version\":$it" } ?: ""}${showing?.let { ",\"scheduled_for\":\"$it\"" } ?: ""}}],"summary":null}"""

private const val SHOWING = "2026-11-09T12:45:00.123456+00:00"

class ReminderButtonsTest {
    private fun buttons(body: String) =
        ReminderNotices.plan(RemindersCodec.parse(body)!!, Words, TimeZone.getTimeZone("UTC")).single().buttons

    @Test
    fun aDueTaskGetsTheButtonsTheServerAllowsWithItsVersion() {
        val button = buttons(pendingBody()).single()
        assertEquals("complete", button.label)
        assertEquals(ReminderCommand(ReminderAction.COMPLETE, "r1", TASK_A, 3), button.command)
    }

    @Test
    fun noButtonWithoutARightAVersionOrATask() {
        assertTrue("an older server names no actions", buttons(pendingBody(actions = null)).isEmpty())
        assertTrue("the device may do nothing", buttons(pendingBody(actions = "[]")).isEmpty())
        assertTrue("an unknown action is not drawn", buttons(pendingBody(actions = "[\"erase\",7]")).isEmpty())
        assertTrue("no version", buttons(pendingBody(version = null)).isEmpty())
        assertTrue("not a version", buttons(pendingBody(version = "0")).isEmpty())
        assertTrue("no task", buttons(pendingBody(task = null)).isEmpty())
        assertTrue("a test reminder has no task", buttons(pendingBody(kind = "test")).isEmpty())
    }

    @Test
    fun theButtonsAreDoneAndThenTomorrowWhateverOrderTheServerNamesThem() {
        assertEquals(
            listOf(ReminderAction.COMPLETE, ReminderAction.TOMORROW),
            buttons(pendingBody(actions = "[\"reschedule\",\"complete\"]")).map { it.command.action },
        )
        assertEquals(listOf("reschedule"), buttons(pendingBody(actions = "[\"reschedule\"]")).map { it.label })
    }

    @Test
    fun snoozeIsTheThirdButtonAndNeedsTheShowingTheServerNamed() {
        val all = "[\"snooze\",\"reschedule\",\"complete\"]"
        val shown = buttons(pendingBody(actions = all, showing = SHOWING))
        assertEquals(listOf("complete", "reschedule", "snooze"), shown.map { it.label })
        assertEquals(SHOWING, shown.last().command.showing)
        assertEquals(listOf("complete", "reschedule"), buttons(pendingBody(actions = all)).map { it.label })
        assertEquals(listOf("complete", "reschedule"), buttons(pendingBody(actions = all, showing = "soon")).map { it.label })
    }

    @Test
    fun theKeyIsTheSameForTheSamePressAndHoldsNoTitle() {
        val command = ReminderCommand(ReminderAction.COMPLETE, "r1", TASK_A, 3)
        assertEquals(command.idempotencyKey, command.copy().idempotencyKey)
        assertFalse(command.idempotencyKey == command.copy(version = 4).idempotencyKey)
        assertFalse(command.idempotencyKey == command.copy(reminderId = "r2").idempotencyKey)
    }
}

class ReminderActionsTest {
    private class Screen : ReminderDisplay {
        val cancelled = mutableListOf<String>()
        val refused = mutableListOf<String>()

        override fun show(notices: List<ReminderNotice>) = Unit

        override fun cancel(reminderId: String) {
            cancelled += reminderId
        }

        override fun showRefused(taskId: String) {
            refused += taskId
        }

        val cancelledShowings = mutableListOf<Pair<String, String>>()

        override fun cancelShowing(reminderId: String, showing: String) {
            cancelledShowings += reminderId to showing
        }

        /** The reminders whose snooze is said to be on its way. */
        val waiting = mutableSetOf<String>()
        val snoozeRefused = mutableListOf<String>()

        override fun showSnoozeWaiting(reminderId: String) {
            waiting += reminderId
        }

        override fun endSnooze(reminderId: String) {
            waiting -= reminderId
        }

        override fun showSnoozeRefused(reminderId: String) {
            snoozeRefused += reminderId
        }
    }

    private val screen = Screen()
    private var syncs = 0
    private val snooze = ReminderCommand(ReminderAction.SNOOZE, "r1", TASK_A, 3, SHOWING)
    private val snoozePath = "/companion/v1/reminders/r1/snooze"
    private val complete = ReminderCommand(ReminderAction.COMPLETE, "r1", TASK_A, 3)
    private val completePath = "/companion/v1/tasks/$TASK_A/complete"

    private fun actions(h: Harness): ReminderActions {
        lateinit var actions: ReminderActions
        val repo = TodayRepository(
            h.client,
            h.cache,
            h.outbox,
            h.journalOutbox,
            { h.now },
            generation = h.generation,
            onRefused = { actions.refused(it) },
            onSent = { actions.sent(it) },
        )
        actions = ReminderActions(repo, screen) { syncs++ }
        sync = { repo.sync() }
        return actions
    }

    private var sync: () -> SyncResult = { error("no repository") }

    private fun Harness.answer(path: String, answer: () -> Any) {
        http.on {
            if (it.url.endsWith("?limit=20")) HttpResult(200, todayPage(item("11111111-2222-4333-8444-555555555555", "Annat"))) else null
        }
        http.on { if (it.url.endsWith(path)) answer() else null }
    }

    @Test
    fun donePressedIsOneCompletionWithTheVersionOfTheReminderAndTheNotificationGoes() {
        val h = Harness()
        assertEquals(EnqueueResult.QUEUED, actions(h).run(complete))
        assertTrue("the press itself waits for no network", h.http.calls.isEmpty())
        val entry = h.outbox.pending().single()
        assertEquals(TASK_A, entry.subjectId)
        assertEquals(3, entry.version)
        assertEquals(listOf("r1"), screen.cancelled)
        assertEquals(1, syncs)
        assertFalse("the queue file names no title", h.outboxText.text!!.contains("Hemlig"))
    }

    @Test
    fun theSamePressDeliveredTwiceIsOneRequestAndAReplayAfterwardsCarriesTheSameKey() {
        val h = Harness()
        val actions = actions(h)
        actions.run(complete)
        actions.run(complete)
        assertEquals(1, h.outbox.pending().size)
        h.answer(completePath) { HttpResult(200, "{}") }
        assertEquals(SyncResult.UPDATED, sync())
        // Delivered once more after the server took it (a slow watch): the server replays it, for it is the same key and body.
        actions.run(complete)
        sync()
        val posts = h.http.posts()
        assertEquals(2, posts.size)
        assertEquals(1, posts.map { it.headers["Idempotency-Key"] }.distinct().size)
        assertEquals(1, posts.map { String(it.body!!) }.distinct().size)
        assertEquals(3, JSONObject(String(posts[0].body!!)).getInt("version"))
    }

    @Test
    fun withoutANetworkThePressWaitsInTheOutboxAndIsSentLater() {
        val h = Harness()
        var online = false
        h.answer(completePath) { if (online) HttpResult(200, "{}") else CompanionException("network") }
        actions(h).run(complete)
        assertEquals(SyncResult.RETRY, sync())
        assertTrue(h.outbox.contains(TASK_A))
        online = true
        assertEquals(SyncResult.UPDATED, sync())
        assertTrue(h.outbox.pending().isEmpty())
        assertTrue(screen.refused.isEmpty())
    }

    @Test
    fun aPressThatCouldNotBeWrittenDownKeepsTheNotification() {
        val h = Harness()
        h.outboxText.failWrites = true
        assertEquals(EnqueueResult.STORAGE_FAILED, actions(h).run(complete))
        assertTrue(screen.cancelled.isEmpty())
        assertEquals(0, syncs)
    }

    @Test
    fun withoutAPairingNothingIsQueuedAndTheNotificationGoes() {
        val h = Harness(paired = false)
        assertEquals(EnqueueResult.NOT_PAIRED, actions(h).run(complete))
        assertEquals(listOf("r1"), screen.cancelled)
        assertEquals(0, syncs)
    }

    @Test
    fun aRefusalIsToldForAPressOnANotificationButNotForATickInTheWidget() {
        val h = Harness()
        h.answer(completePath) { HttpResult(409, """{"code":"conflict","reason":"stale_version"}""") }
        val actions = actions(h)
        actions.run(complete)
        sync()
        assertEquals(listOf(TASK_A), screen.refused)
        assertTrue("a refused press is never sent again", h.outbox.pending().isEmpty())
        h.outbox.enqueue(TASK_A, 3, "widget-key-1")
        sync()
        assertEquals(1, screen.refused.size)
    }

    @Test
    fun tomorrowIsTheOwnersNextDayAtThePressAndStaysThatDayHoweverLateItIsSent() {
        val h = Harness()
        h.pairing.pairing =
            Pairing("https://sidekick.example", "rsc_abcdefghijklmnopqrstuvwxyz0123456789", "Pixel", ownerTimeZone = "Europe/Stockholm")
        h.now = IsoInstant.parse("2026-12-11T23:30:00Z")!! // already the 12th for the owner
        val tomorrowPath = "/companion/v1/tasks/$TASK_A/reschedule"
        h.answer(tomorrowPath) { HttpResult(200, "{}") }
        val actions = actions(h)
        assertEquals(EnqueueResult.QUEUED, actions.run(complete.copy(action = ReminderAction.TOMORROW)))
        h.now += 24L * 60 * 60 * 1000
        assertEquals(SyncResult.UPDATED, sync())
        val post = h.http.posts().single()
        val body = JSONObject(String(post.body!!))
        assertEquals("2026-12-13", body.getString("day"))
        assertEquals(3, body.getInt("version"))
        assertEquals(setOf("day", "version"), body.keys().asSequence().toSet())
        assertEquals("reminder-r1.v3.reschedule.2026-12-13", post.headers["Idempotency-Key"])
        assertEquals(listOf("r1"), screen.cancelled)
    }

    @Test
    fun theKeyFitsWhatTheServerTakesAlsoForTheLongestReminderId() {
        val longest = ReminderCommand(ReminderAction.TOMORROW, "0".repeat(64), TASK_A, Int.MAX_VALUE)
        val key = longest.idempotencyKey("2026-12-12")
        assertTrue(key.length <= 128 && Regex("[A-Za-z0-9._:-]{8,128}").matches(key))
    }

    @Test
    fun aSnoozeSaysItHasNotReachedTheServerUntilItHas() {
        val h = Harness()
        h.now = IsoInstant.parse("2026-11-09T12:50:00Z")!!
        var online = false
        h.answer(snoozePath) { if (online) HttpResult(200, """{"until":"2026-11-09T13:05:00+00:00"}""") else CompanionException("network") }
        val actions = actions(h)

        assertEquals(EnqueueResult.QUEUED, actions.run(snooze))
        assertTrue("the press itself waits for no network", h.http.calls.isEmpty())
        assertTrue("the reminder stays until the server has the press", screen.cancelled.isEmpty())
        assertEquals(setOf("r1"), screen.waiting)
        h.now += 60L * 60 * 1000
        assertEquals(SyncResult.RETRY, sync())
        assertEquals(setOf("r1"), screen.waiting)
        online = true
        assertEquals(SyncResult.UPDATED, sync())

        assertTrue(screen.waiting.isEmpty())
        assertEquals(listOf("r1" to SHOWING), screen.cancelledShowings)
        assertTrue(h.outbox.pending().isEmpty())
        val body = JSONObject(String(h.http.posts().last().body!!))
        assertEquals(setOf("scheduled_for", "pressed_at"), body.keys().asSequence().toSet())
        assertEquals(SHOWING, body.getString("scheduled_for"))
        assertEquals("the time of the press, not of the send", "2026-11-09T12:50:00Z", body.getString("pressed_at"))
    }

    @Test
    fun repeatedPressesOfSnoozeAreOneQueuedRequest() {
        val h = Harness()
        val actions = actions(h)
        actions.run(snooze)
        h.now += 30_000
        actions.run(snooze)
        val entry = h.outbox.pending().single()
        h.answer(snoozePath) { HttpResult(200, """{"until":null}""") }
        sync()
        assertEquals(1, h.http.posts().size)
        assertEquals(entry.payload, String(h.http.posts().single().body!!))
        assertTrue("a reminder that will not come back leaves nothing behind", screen.waiting.isEmpty())
        assertTrue(screen.snoozeRefused.isEmpty())
    }

    @Test
    fun aPressOnALaterShowingReplacesASnoozeStillWaiting() {
        val h = Harness()
        val actions = actions(h)
        actions.run(snooze)
        val later = "2026-11-09T13:05:00+00:00"
        assertEquals(EnqueueResult.QUEUED, actions.run(snooze.copy(showing = later)))
        assertEquals(later, JSONObject(h.outbox.pending().single().payload!!).getString("scheduled_for"))
    }

    @Test
    fun aRefusedSnoozeIsToldKeepsTheReminderAndIsNotALostTaskChange() {
        val h = Harness()
        h.answer(snoozePath) { HttpResult(409, """{"code":"conflict"}""") }
        actions(h).run(snooze)
        sync()
        assertEquals(listOf("r1"), screen.snoozeRefused)
        assertTrue("the reminder is still there", screen.cancelled.isEmpty() && screen.cancelledShowings.isEmpty())
        assertTrue(screen.waiting.isEmpty())
        assertTrue(screen.refused.isEmpty())
        assertTrue(h.outbox.pending().isEmpty())
        assertTrue(h.outbox.failed().isEmpty())
        assertEquals(0, h.outbox.tally()!!.lostTaps)
    }

    @Test
    fun aSnoozeThatNeverGotThroughExpiresWithoutCountingAsALostTaskChange() {
        val h = Harness()
        actions(h).run(snooze)
        h.now += Outbox.MAX_AGE_MILLIS + 1
        assertTrue(h.outbox.pending().isEmpty())
        assertEquals(0, h.outbox.expiredCount())
        assertEquals(0, h.outbox.tally()!!.lostTaps)
    }

    @Test
    fun aSnoozeThatCouldNotBeQueuedLeavesNoWordsAndKeepsTheReminderWhenItCan() {
        val full = Harness()
        full.outboxText.failWrites = true
        assertEquals(EnqueueResult.STORAGE_FAILED, actions(full).run(snooze))
        assertTrue(screen.cancelled.isEmpty())
        assertTrue(screen.waiting.isEmpty())

        assertEquals(EnqueueResult.NOT_PAIRED, actions(Harness(paired = false)).run(snooze))
        assertTrue(screen.waiting.isEmpty())
    }
}

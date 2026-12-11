package com.roadlake.sidekick.today

import com.roadlake.sidekick.companion.CompanionException
import com.roadlake.sidekick.companion.HttpResult
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A link or text saved to the library from the share sheet without coverage: it waits in the encrypted queue (what somebody
 * saves to read says as much about them as what they write), is sent to the capture route with the key of the first attempt,
 * and leaves nothing on the phone once the server has taken it.
 */
class LibraryCaptureQueueTest {
    private val capturePath = "/companion/v1/library/captures"
    private val link = "https://example.org/hemlig-artikel"
    private val title = "Hemlig artikel om äggstockscancer"
    private val body = JSONObject().put("url", link).put("title", title).put("text", "Läs senare: $link").toString()

    private fun Harness.queueCapture(key: String = KEY, json: String = body) =
        repo.enqueueRecordWrite(repo.pairingGeneration(), OutboxKind.LIBRARY_CAPTURE, Outbox.NEW_SUBJECT, 0, json, key)

    private fun Harness.serveToday() {
        http.on { if (it.url.contains("/companion/v1/work/today")) HttpResult(200, todayPage()) else null }
    }

    private fun Harness.answerCapture(answer: Any) {
        http.on { if (it.method == "POST" && it.url.endsWith(capturePath)) answer else null }
    }

    private fun assertNothingInClear(file: String?) {
        for (secret in listOf(link, title, "Läs senare", KEY)) {
            assertFalse("the queue file holds \"$secret\" in clear", file.orEmpty().contains(secret, ignoreCase = true))
        }
    }

    @Test
    fun aCaptureGoesToTheEncryptedQueueNeverToTheOutboxAndNothingOfItIsInTheFileInClear() {
        val h = Harness()

        val queued = h.queueCapture()

        assertEquals(EnqueueResult.QUEUED, queued.result)
        assertEquals(capturePath, queued.entry!!.path)
        assertEquals(body, queued.entry.bodyJson())
        assertTrue(h.outbox.pending().isEmpty())
        assertNull("the outbox file was never written", h.outboxText.text)
        assertNotNull(h.journalText.text)
        assertNothingInClear(h.journalText.text)
        assertEquals(listOf(KEY), h.repo.queuedRecordWrites().map { it.idempotencyKey })
        assertEquals(OutboxKind.LIBRARY_CAPTURE, h.repo.queuedRecordWrites().single().kind)
    }

    @Test
    fun theSameKeyIsTheSameCapture() {
        val h = Harness()
        h.queueCapture()
        h.queueCapture()
        assertEquals(1, h.journalOutbox.pending().size)
        h.queueCapture(KEY_2)
        assertEquals(listOf(KEY, KEY_2), h.journalOutbox.pending().map { it.idempotencyKey })
    }

    @Test
    fun theDrainSendsItToTheCaptureRouteWithItsKeyAndBodyAndErasesTheQueueFileAndKeyWhenTheServerHasTakenIt() {
        val h = Harness()
        h.queueCapture()
        assertNotNull(h.journalKeys.existing())
        h.serveToday()
        h.answerCapture(HttpResult(201, "{}"))
        assertTrue("queueing sends nothing", h.http.calls.isEmpty())

        assertEquals(SyncResult.UPDATED, h.repo.sync())

        val sent = h.http.posts().single()
        assertEquals("https://sidekick.example$capturePath", sent.url)
        assertEquals(KEY, sent.headers["Idempotency-Key"])
        assertEquals(body, String(sent.body!!))
        assertTrue(h.repo.queuedRecordWrites().isEmpty())
        assertTrue(h.journalOutbox.pending().isEmpty())
        assertNull("no file is left", h.journalText.text)
        assertNull("no key is left", h.journalKeys.existing())
        assertFalse(h.journalOutbox.hasData())
    }

    @Test
    fun aCaptureWithoutAnAnswerIsSentAgainWithTheSameKey() {
        val h = Harness()
        h.queueCapture()
        h.serveToday()
        h.answerCapture(CompanionException("network"))

        assertEquals(SyncResult.RETRY, h.repo.sync())
        assertEquals(1, h.repo.queuedRecordWrites().single().attempts)
        assertTrue(h.repo.failedWrites().isEmpty())

        h.answerCapture(HttpResult(200, "{}"))
        assertEquals(SyncResult.UPDATED, h.repo.sync())
        assertEquals(listOf(KEY, KEY), h.http.posts().map { it.headers["Idempotency-Key"] })
        assertTrue(h.repo.queuedRecordWrites().isEmpty())
    }

    private fun assertKeptAsFailedAndNothingInClear(status: Int) {
        val h = Harness()
        h.queueCapture()
        h.serveToday()
        h.answerCapture(HttpResult(status, """{"code":"refused"}"""))

        assertEquals(SyncResult.UPDATED, h.repo.sync())

        assertTrue(h.repo.queuedRecordWrites().isEmpty())
        val failed = h.repo.failedWrites().single()
        assertEquals(OutboxKind.LIBRARY_CAPTURE, failed.kind)
        assertEquals(OutboxFailure.REJECTED, failed.failure)
        assertEquals(KEY, failed.idempotencyKey)
        assertEquals("the words are kept for the user", body, failed.bodyJson())
        assertNothingInClear(h.journalText.text)
        assertEquals("never sent again by the drain", SyncResult.UPDATED, h.repo.sync())
        assertEquals(1, h.http.posts().size)

        assertTrue(h.repo.discardFailedWrite(KEY))
        assertTrue(h.repo.failedWrites().isEmpty())
        assertNull("the last write is gone, and so is the file", h.journalText.text)
        assertNull(h.journalKeys.existing())
    }

    @Test
    fun aPhoneWithoutTheRightIsKeptAsFailed() = assertKeptAsFailedAndNothingInClear(403)

    @Test
    fun aRoomThatIsOffIsKeptAsFailed() = assertKeptAsFailedAndNothingInClear(404)

    @Test
    fun aCaptureTheServerRefusesForGoodIsKeptAsFailed() {
        assertKeptAsFailedAndNothingInClear(409)
        assertKeptAsFailedAndNothingInClear(422)
    }

    @Test
    fun aRefusedCaptureIsSentAgainWithItsKeyWhenTheUserRetriesIt() {
        val h = Harness()
        h.queueCapture()
        h.serveToday()
        h.answerCapture(HttpResult(403, "{}"))
        h.repo.sync()
        h.answerCapture(HttpResult(200, "{}"))

        assertTrue(h.repo.retryFailedWrite(KEY))
        assertTrue(h.repo.failedWrites().isEmpty())
        assertEquals(SyncResult.UPDATED, h.repo.sync())

        assertEquals(listOf(KEY, KEY), h.http.posts().map { it.headers["Idempotency-Key"] })
        assertTrue(h.repo.queuedRecordWrites().isEmpty())
        assertNull(h.journalText.text)
    }

    @Test
    fun aCaptureThatFailedUnderAnEarlierPairingIsNotQueuedForTheNewOne() {
        val h = Harness()
        val began = h.repo.pairingGeneration()
        h.generation.advance()

        val late = h.repo.enqueueRecordWrite(began, OutboxKind.LIBRARY_CAPTURE, Outbox.NEW_SUBJECT, 0, body, KEY)

        assertEquals(EnqueueResult.NOT_PAIRED, late.result)
        assertNull(late.entry)
        assertNull(h.journalText.text)
    }

    @Test
    fun clearingEverythingEmptiesTheQueueFile() {
        val h = Harness()
        h.queueCapture()
        assertTrue(h.journalOutbox.hasData())

        h.repo.clearAll()

        assertFalse(h.journalOutbox.hasData())
        assertNull(h.journalText.text)
        assertTrue(h.repo.queuedRecordWrites().isEmpty())
    }

    @Test
    fun eraseOnUnpairingRemovesTheKeyToo() {
        val h = Harness()
        h.queueCapture()
        assertNotNull(h.journalKeys.existing())

        h.journalOutbox.erase()

        assertNull(h.journalText.text)
        assertNull(h.journalKeys.existing())
    }

    private companion object {
        const val KEY = "capture-key-0001"
        const val KEY_2 = "capture-key-0002"
    }
}

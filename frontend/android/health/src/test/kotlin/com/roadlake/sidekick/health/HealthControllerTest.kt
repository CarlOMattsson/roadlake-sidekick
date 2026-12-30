package com.roadlake.sidekick.health

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.concurrent.thread

private const val HOUR = 3_600_000L
private const val DAY = 24 * HOUR

class HealthControllerTest {
    private val phone = Phone()
    private val controller = phone.controller
    private val server = phone.server

    private fun refresh() = runBlocking { controller.refresh() }

    /** Steps on, read from today, stored on the server. */
    private fun sharingSteps() {
        refresh()
        controller.setReading(HealthCategory.STEPS, true)
        controller.allow("steps", 1)
    }

    private fun steps(day: String, value: Double = 1000.0) = phone.records.day(Metric.STEPS, day, value, PHONE to value)

    private fun queued() = phone.readingsText.text?.contains("\"rows\"") == true

    private fun storageOfSteps() = runBlocking { controller.status() }.categories.first { it.category == HealthCategory.STEPS }.storage

    private fun code(block: () -> Unit) = assertThrows(HealthException::class.java) { block() }.code

    @Test
    fun `where the server has the features off nothing is asked for, read or sent`() {
        server.off = true
        val status = refresh()
        assertFalse(status.feature)
        assertEquals("feature_off", code { controller.setReading(HealthCategory.STEPS, true) })
        assertEquals("feature_off", code { controller.allow("steps", 1) })
        assertTrue(runBlocking { controller.permissionsToRequest(HealthCategory.STEPS) }.isEmpty())
        assertEquals(0, phone.records.reads)
        assertTrue(server.uploads.isEmpty())
        assertFalse(controller.checkInsOn())
    }

    @Test
    fun `features turned off stop reading and sending, and what waits is kept for a week`() {
        sharingSteps()
        steps("2026-03-10")
        server.offline = true
        refresh()
        server.offline = false
        server.off = true
        val reads = phone.records.reads
        refresh()
        assertEquals(reads, phone.records.reads)
        assertTrue(server.uploads.isEmpty())
        assertTrue(queued())
        phone.now += 6 * DAY
        refresh()
        assertTrue(queued())
        phone.now += 2 * DAY
        refresh()
        assertNull(phone.readingsText.text)
    }

    /** The server restored from a backup: it has seen fewer deletions than the phone, and holds the data. */
    private fun restoreServer() {
        server.guard = Seen("instance", 5)
        refresh()
        server.guard = Seen("instance", 2)
        assertTrue(refresh().held)
    }

    @Test
    fun `keeping held data is not asked about again`() {
        sharingSteps()
        controller.allow("check_ins", 1)
        steps("2026-03-10")
        restoreServer()
        server.offline = true
        controller.recordCheckIn("morning", 1, "2026-03-10", "morning", mapOf("energy" to 3))
        server.offline = false

        runBlocking { controller.answerHeld(true) }

        assertFalse(refresh().held)
        assertFalse(refresh().held)
        assertEquals(StorageState.ON, storageOfSteps())
        assertEquals(server.consents.getValue("check_ins").consentId, server.checkIns.single().consentId)
        assertEquals(server.consents.getValue("steps").consentId, server.uploads.last().consentId)
    }

    @Test
    fun `a pause made while the data is held is sent once it is kept`() {
        sharingSteps()
        steps("2026-03-10")
        restoreServer()
        controller.pause("steps", true)

        runBlocking { controller.answerHeld(true) }
        refresh()

        assertEquals(StorageState.PAUSED, storageOfSteps())
        assertTrue(server.consents.getValue("steps").paused)
    }

    @Test
    fun `a refusal drops nothing while the server cannot say why`() {
        sharingSteps()
        steps("2026-03-10")
        server.noState = true
        server.refusal = "consent_changed"
        refresh()
        assertTrue(queued())
        assertEquals(StorageState.ON, storageOfSteps())
    }

    @Test
    fun `deleting held data removes it on the phone too`() {
        sharingSteps()
        steps("2026-03-10")
        refresh()
        restoreServer()

        runBlocking { controller.answerHeld(false) }

        assertFalse(refresh().held)
        assertEquals(StorageState.OFF, storageOfSteps())
        assertTrue(server.consents.isEmpty())
    }

    @Test
    fun `disconnecting sends a waiting withdrawal, or says that the server still has the data`() {
        sharingSteps()
        server.offline = true
        controller.withdraw("steps")
        assertEquals(listOf("steps"), controller.beforeUnpair())
        server.offline = false
        assertTrue(controller.beforeUnpair().isEmpty())
        assertEquals(listOf("steps"), server.withdrawn)
    }

    /** Two withdrawals the server has not had. */
    private fun twoWithdrawalsWaiting() {
        sharingSteps()
        controller.allow("check_ins", 1)
        server.offline = true
        controller.withdraw("steps")
        controller.withdraw("check_ins")
    }

    @Test
    fun `disconnecting from a server that does not answer waits for it once`() {
        twoWithdrawalsWaiting()
        var calls = 0
        server.onWithdraw = { calls++ }

        assertEquals(listOf("check_ins", "steps"), controller.beforeUnpair())
        assertEquals(1, calls)
    }

    @Test
    fun `disconnecting after the server ended the pairing still says what it has`() {
        twoWithdrawalsWaiting()
        // Refused with 401: the pairing is over, and everything on the phone goes with it.
        server.onWithdraw = { controller.erase() }

        assertEquals(listOf("check_ins", "steps"), controller.beforeUnpair())
    }

    @Test
    fun `no day before the yes is read, and the yes is what uploads`() {
        steps("2026-03-09")
        steps("2026-03-10")
        refresh()
        controller.setReading(HealthCategory.STEPS, true)
        refresh()
        assertTrue(server.uploads.isEmpty())
        controller.allow("steps", 1)
        refresh()
        assertEquals(listOf("2026-03-10"), server.uploads.single().rows.map { it.day })
        assertFalse(queued())
    }

    @Test
    fun `without a network the upload waits and is sent later`() {
        sharingSteps()
        steps("2026-03-10")
        server.offline = true
        assertEquals(1, refresh().waiting)
        assertTrue(queued())
        server.offline = false
        assertEquals(0, refresh().waiting)
        assertEquals(1, server.uploads.size)
    }

    /** Steps shared on the 10th and 11th, both read and sent; it is the 11th. */
    private fun twoDaysSent() {
        sharingSteps()
        steps("2026-03-10")
        phone.now = at("2026-03-11", 12)
        steps("2026-03-11")
        refresh()
    }

    private fun again() {
        phone.now += 2 * HOUR
        refresh()
    }

    private fun removed() = server.uploads.flatMap { it.removed }

    @Test
    fun `a day that disappears while its app has others is reported as removed, once`() {
        twoDaysSent()
        phone.records.totals.remove(Metric.STEPS to at("2026-03-10"))
        again()
        again()
        assertEquals(listOf("2026-03-10"), removed())
    }

    @Test
    fun `an app whose days are all gone, as when it is uninstalled, removes nothing`() {
        twoDaysSent()
        phone.records.totals.clear()
        again()
        phone.records.day(Metric.STEPS, "2026-03-11", 10.0, WATCH to 10.0)
        again()
        assertTrue(removed().isEmpty())
    }

    @Test
    fun `a day with a value that cannot be stored is not a day without one`() {
        twoDaysSent()
        phone.records.day(Metric.STEPS, "2026-03-10", 900_000.0, PHONE to 900_000.0)
        again()
        assertTrue(removed().isEmpty())
    }

    @Test
    fun `a permission taken back removes nothing and replaces nothing with less`() {
        refresh()
        controller.setReading(HealthCategory.ACTIVE_MINUTES, true)
        controller.allow("active_minutes", 1)
        val records = phone.records
        records.day(Metric.INTENSITY_MILLIS, "2026-03-10", 40 * 60_000.0, WATCH to 1.0)
        phone.now = at("2026-03-11", 12)
        records.day(Metric.INTENSITY_MILLIS, "2026-03-11", 30 * 60_000.0, WATCH to 1.0)
        refresh()
        records.day(Metric.EXERCISE_MILLIS, "2026-03-11", 5 * 60_000.0, WATCH to 1.0)
        records.granted = records.granted - HealthPermissions.INTENSITY
        again()
        assertTrue(removed().isEmpty())
        assertTrue(server.uploads.drop(1).flatMap { it.rows }.isEmpty())
    }

    @Test
    fun `a pause the server has not had survives deleting the data`() {
        sharingSteps()
        steps("2026-03-10")
        server.offline = true
        controller.pause("steps", true)
        server.offline = false
        controller.deleteData("steps")
        refresh()
        assertEquals(StorageState.PAUSED, storageOfSteps())
        assertTrue(server.consents.getValue("steps").paused)
        assertTrue(server.uploads.isEmpty())
    }

    @Test
    fun `a pause the server has not had survives a deletion made elsewhere`() {
        sharingSteps()
        steps("2026-03-10")
        server.offline = true
        controller.pause("steps", true)
        server.offline = false
        server.newConsent("steps")
        refresh()
        assertEquals(StorageState.PAUSED, storageOfSteps())
        assertTrue(server.consents.getValue("steps").paused)
        assertTrue(server.uploads.isEmpty())
    }

    @Test
    fun `a consent given while the server is being asked is kept`() {
        refresh()
        controller.setReading(HealthCategory.STEPS, true)
        var allowing: Thread? = null
        server.onState = {
            allowing = thread { controller.allow("steps", 1) }.also { it.join(500) }
        }
        controller.checkServer()
        allowing!!.join()
        assertEquals(StorageState.ON, storageOfSteps())
    }

    @Test
    fun `a pause drops no answer that waits`() {
        refresh()
        controller.allow("check_ins", 1)
        server.offline = true
        controller.recordCheckIn("morning", 1, "2026-03-10", "morning", mapOf("energy" to 3))
        server.offline = false
        controller.pause("check_ins", true)
        assertEquals(1, refresh().waiting)
        assertTrue(server.checkIns.isEmpty())
        controller.pause("check_ins", false)
        refresh()
        assertEquals(1, server.checkIns.size)
    }

    @Test
    fun `both answers of a pair reach the server when they were given one by one without a network`() {
        refresh()
        controller.allow("check_ins", 1)
        server.offline = true
        controller.recordCheckIn("morning", 1, "2026-03-10", "morning", mapOf("sleep_quality" to 4))
        controller.recordCheckIn("morning", 1, "2026-03-10", "morning", mapOf("energy" to 2))
        controller.recordCheckIn("morning", 1, "2026-03-10", "morning", mapOf("energy" to 3))
        server.offline = false
        refresh()
        assertEquals(mapOf("sleep_quality" to 4, "energy" to 3), server.checkIns.single().answers)
    }

    @Test
    fun `an older answer that waited is not sent over a newer one`() {
        refresh()
        controller.allow("check_ins", 1)
        server.offline = true
        controller.recordCheckIn("morning", 1, "2026-03-10", "morning", mapOf("energy" to 1))
        controller.recordCheckIn("evening", 1, "2026-03-10", "evening", mapOf("stress" to 1))
        server.offline = false
        server.onCheckIn = { controller.recordCheckIn("evening", 1, "2026-03-10", "evening", mapOf("stress" to 5)) }
        refresh()
        assertEquals(mapOf("stress" to 5), server.checkIns.last { it.slot == "evening" }.answers)
    }

    @Test
    fun `a queued upload of a consent that has ended is dropped and never sent`() {
        sharingSteps()
        steps("2026-03-10")
        server.offline = true
        refresh()
        server.offline = false
        server.refusal = "consent_changed"
        refresh()
        assertFalse(queued())
        server.refusal = null
        server.consents.clear()
        refresh()
        assertTrue(server.uploads.isEmpty())
    }

    @Test
    fun `withdrawal without a network erases the queue at once and repeats until confirmed`() {
        sharingSteps()
        steps("2026-03-10")
        server.offline = true
        refresh()
        assertTrue(queued())
        controller.withdraw("steps")
        assertNull(phone.readingsText.text)
        assertTrue(controller.withdrawalPending())
        assertEquals(
            StorageState.DELETING,
            runBlocking {
                controller.status()
            }.categories.first { it.category == HealthCategory.STEPS }.storage,
        )
        assertFalse(controller.retryWithdrawals())
        server.offline = false
        assertTrue(controller.retryWithdrawals())
        assertEquals(listOf("steps"), server.withdrawn)
        assertFalse(controller.withdrawalPending())
        refresh()
        assertTrue(server.uploads.isEmpty())
    }

    @Test
    fun `withdrawing one category keeps the answers that wait`() {
        sharingSteps()
        controller.allow("check_ins", 1)
        server.offline = true
        assertFalse(controller.recordCheckIn("evening", 1, "2026-03-10", "evening", mapOf("wellbeing" to 4)))
        controller.withdraw("steps")
        server.offline = false
        refresh()
        assertEquals("evening", server.checkIns.single().slot)
    }

    @Test
    fun `answers need their consent and go when it is withdrawn`() {
        refresh()
        assertEquals("not_shared", code { controller.recordCheckIn("morning", 1, "2026-03-10", "morning", mapOf("energy" to 3)) })
        controller.allow("check_ins", 1)
        assertTrue(controller.recordCheckIn("morning", 1, "2026-03-10", "morning", mapOf("energy" to 3)))
        server.offline = true
        controller.recordCheckIn("evening", 1, "2026-03-10", "evening", mapOf("energy" to 3))
        controller.withdraw("check_ins")
        server.offline = false
        refresh()
        assertEquals(1, server.checkIns.size)
        assertEquals("bad_request", code { controller.recordCheckIn("Not valid", 1, "2026-03-10", null, mapOf("a" to 1)) })
    }

    @Test
    fun `another server gets nothing of the first one's`() {
        sharingSteps()
        steps("2026-03-10")
        server.offline = true
        refresh()
        phone.generation.advance()
        server.origin = "https://two.example"
        server.offline = false
        server.consents.clear()
        refresh()
        assertTrue(server.uploads.isEmpty())
        assertFalse(controller.active())
    }

    @Test
    fun `unpairing erases both stores`() {
        sharingSteps()
        steps("2026-03-10")
        refresh()
        controller.erase()
        assertNull(phone.choicesText.text)
        assertNull(phone.readingsText.text)
    }

    @Test
    fun `held data is kept on the phone and asked about`() {
        sharingSteps()
        steps("2026-03-10")
        server.held = true
        server.refusal = "held"
        assertTrue(refresh().held)
        assertTrue(queued())
        server.held = false
        server.refusal = null
        assertFalse(refresh().held)
        assertEquals(1, server.uploads.size)
    }

    @Test
    fun `pause takes effect without a network and is told later`() {
        sharingSteps()
        steps("2026-03-10")
        server.offline = true
        controller.pause("steps", true)
        refresh()
        assertFalse(queued())
        server.offline = false
        refresh()
        assertEquals(listOf("steps" to true), server.paused)
        assertTrue(server.uploads.isEmpty())
    }

    @Test
    fun `deleting a category starts it again today under the new consent`() {
        sharingSteps()
        steps("2026-03-10")
        refresh()
        phone.now = at("2026-03-11", 12)
        steps("2026-03-11")
        controller.deleteData("steps")
        refresh()
        assertEquals(listOf("2026-03-11"), server.uploads.last().rows.map { it.day })
        assertEquals("consent-2", server.uploads.last().consentId)
    }

    @Test
    fun `a store that cannot be read is not written over`() {
        sharingSteps()
        val before = phone.choicesText.text
        phone.choicesText.failReads = true
        assertEquals("health_failed", code { refresh() })
        assertEquals(before, phone.choicesText.text)
    }

    @Test
    fun `the last guard the server gave is sent back`() {
        server.guard = Seen("instance", 7)
        refresh()
        server.guard = Seen("instance", 3)
        refresh()
        refresh()
        assertEquals(listOf(null, 7L, 7L), server.seenSent.map { it?.sequence })
    }
}

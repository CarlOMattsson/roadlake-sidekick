package com.roadlake.sidekick.health

import com.roadlake.sidekick.companion.CompanionClient
import com.roadlake.sidekick.companion.CompanionException
import com.roadlake.sidekick.companion.HttpResult
import com.roadlake.sidekick.today.MemoryPairingStore
import com.roadlake.sidekick.today.ScriptedHttp
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CompanionHealthServerTest {
    private val http = ScriptedHttp()
    private val pairing = MemoryPairingStore()
    private val server = CompanionHealthServer(CompanionClient(pairing, http, allowLocalCleartext = false))

    private fun answer(status: Int, body: String = "{}") = http.on { HttpResult(status, body) }

    private fun sent() = http.calls.last()

    private fun body() = JSONObject(sent().body!!.decodeToString())

    private fun path() = sent().url.removePrefix(pairing.pairing!!.serverOrigin)

    private val consents = """{"purposes":[
        {"purpose":"steps","state":"active","consent_id":"a","this_device":true},
        {"purpose":"sleep","state":"paused","consent_id":"b","this_device":true},
        {"purpose":"hrv","state":"active","consent_id":null,"this_device":false},
        {"purpose":"distance","state":"outdated","consent_id":"c","this_device":true}],
        "held":null,"guard":{"instance_id":"i","sequence":4,"file_ok":true}}"""

    @Test
    fun `only this phone's live consents count, and the guard is carried along`() {
        answer(200, consents)
        val state = server.state(Seen("i", 3)) as ServerState.On
        assertEquals(setOf("steps", "sleep"), state.consents.keys)
        assertTrue(state.consents.getValue("sleep").paused)
        assertEquals(Seen("i", 4), state.guard)
        assertEquals("/companion/v1/health/consents?seen_instance=i&seen_sequence=3", path())
    }

    @Test
    fun `no health routes means off, and no answer means nothing is known`() {
        answer(404)
        assertEquals(ServerState.Off, server.state(null))
        answer(503)
        assertEquals(ServerState.Unreachable, server.state(null))
        http.on { CompanionException("network") }
        assertEquals(ServerState.Unreachable, server.state(null))
    }

    @Test
    fun `a summary is sent with the contract's fields only`() {
        answer(200, """{"guard":{"instance_id":"i","sequence":5}}""")
        val row =
            HealthDay(
                "2026-03-10",
                7,
                HealthBasis.SESSIONS,
                WATCH,
                complete = false,
                readAt = "2026-03-10T11:00:00Z",
                sessions = 1,
                kinds = listOf(ExerciseKind.WALK),
            )
        val batch = UploadBatch(HealthCategory.EXERCISE, "consent", "key-000000000001", listOf(row), listOf("2026-03-09"))
        val reply = server.upload(batch, Seen("i", 4)) as ServerReply.Done
        assertEquals(Seen("i", 5), reply.guard)
        assertEquals("PUT", sent().method)
        assertEquals("/companion/v1/health/summaries/exercise", path())
        assertEquals("key-000000000001", sent().headers["Idempotency-Key"])
        val json = body()
        assertEquals(setOf("consent_id", "rows", "removed", "seen"), json.keys().asSequence().toSet())
        assertEquals(
            setOf("day", "value", "basis", "source", "read_at", "sessions", "kinds"),
            json.getJSONArray("rows").getJSONObject(0).keys().asSequence().toSet(),
        )
    }

    @Test
    fun `a check-in without a part of the day sends none`() {
        answer(200)
        server.checkIn(CheckIn("consent", "key-000000000002", "own", 1, "2026-03-10", null, mapOf("energy" to 3)), null)
        assertEquals("/companion/v1/health/check-ins", path())
        assertEquals(setOf("consent_id", "instrument", "instrument_version", "day", "answers"), body().keys().asSequence().toSet())
    }

    @Test
    fun `consent calls use their routes and give the new id back`() {
        answer(200, """{"consent":{"consent_id":"new"},"guard":{"instance_id":"i","sequence":1}}""")
        assertEquals("new", (server.allow("steps", 2) as ServerReply.Done).consentId)
        assertEquals("PUT /companion/v1/health/consents/steps", "${sent().method} ${path()}")
        server.pause("steps", true)
        assertEquals("POST /companion/v1/health/consents/steps/pause", "${sent().method} ${path()}")
        server.withdraw("steps")
        assertEquals("DELETE /companion/v1/health/consents/steps", "${sent().method} ${path()}")
        server.deleteData("steps")
        assertEquals("DELETE /companion/v1/health/categories/steps/data", "${sent().method} ${path()}")
        server.deleteCheckIns("2026-03-10")
        assertEquals("DELETE /companion/v1/health/check-ins/2026-03-10", "${sent().method} ${path()}")
    }

    @Test
    fun `a refusal is told apart from an answer that never came`() {
        answer(409, """{"code":"conflict","reason":"consent_changed"}""")
        assertEquals(ServerReply.Refused("consent_changed"), server.withdraw("steps"))
        answer(422, """{"code":"validation_error"}""")
        assertEquals(ServerReply.Refused("validation_error"), server.withdraw("steps"))
        for (status in listOf(401, 404, 429, 500)) {
            answer(status)
            assertEquals(ServerReply.Unreachable, server.withdraw("steps"))
        }
    }
}

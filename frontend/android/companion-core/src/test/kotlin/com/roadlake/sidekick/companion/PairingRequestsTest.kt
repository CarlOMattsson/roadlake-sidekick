package com.roadlake.sidekick.companion

import com.roadlake.sidekick.today.ScriptedHttp
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class PairingRequestsTest {
    private val http = ScriptedHttp()
    private val requests = PairingRequests(http, allowLocalCleartext = false)
    private val secret = "rspair_" + "a".repeat(43)

    private fun refusal(status: Int, body: String, retryAfter: Int? = null): CompanionException {
        http.on { HttpResult(status, body, retryAfterSeconds = retryAfter) }
        return assertThrows(CompanionException::class.java) { requests.ask("https://sidekick.example", secret, "Watch") }
    }

    @Test
    fun askingSendsTheSecretInTheBodyWithoutACredentialAndReadsTheCode() {
        http.on { HttpResult(201, """{"api_version":"1","code":"BDFG-HJKL","expires_in_seconds":600,"interval_seconds":5}""") }

        val asked = requests.ask("https://sidekick.example", secret, "Google Pixel Watch 5")

        assertEquals(listOf("BDFG-HJKL", 600, 5), listOf(asked.code, asked.expiresInSeconds, asked.intervalSeconds))
        val call = http.calls.single()
        assertEquals("POST https://sidekick.example/companion/v1/pair/requests", "${call.method} ${call.url}")
        assertNull(call.headers["Authorization"])
        val sent = JSONObject(String(call.body!!))
        assertEquals(setOf("pairing_secret", "label"), sent.keys().asSequence().toSet())
        assertEquals(secret, sent.getString("pairing_secret"))
    }

    @Test
    fun theStatusIsPendingOrApprovedAndNothingElse() {
        var status = "pending"
        http.on { HttpResult(200, """{"api_version":"1","status":"$status","expires_in_seconds":60,"interval_seconds":5}""") }
        assertFalse(requests.status("https://sidekick.example", secret).approved)
        status = "approved"
        assertTrue(requests.status("https://sidekick.example", secret).approved)
        status = "perhaps"
        val refused = assertThrows(CompanionException::class.java) { requests.status("https://sidekick.example", secret) }
        assertEquals("bad_response", refused.code)
        assertTrue(http.calls.all { it.url == "https://sidekick.example/companion/v1/pair/requests/status" })
    }

    @Test
    fun aClosedWindowAndALimitAreToldApart() {
        assertEquals(PairingRequests.CLOSED, refusal(409, """{"code":"conflict","reason":"pairing_closed"}""").code)
        val limited = refusal(429, """{"code":"rate_limited"}""", retryAfter = 30)
        assertEquals("rate_limited" to 30, limited.code to limited.retryAfterSeconds)
        assertEquals("http_404", refusal(404, "<html>").code)
    }

    @Test
    fun aCodeThatIsNotOneIsNotShown() {
        for (code in listOf("", "ABCD-EFGH", "BDFGHJKL", "<b>BDFG</b>", "BDFG-HJKL-MNPQ")) {
            val body = JSONObject().put("code", code).put("expires_in_seconds", 600).put("interval_seconds", 5).toString()
            assertEquals(code, "bad_response", refusal(201, body).code)
        }
    }

    @Test
    fun timesFromTheServerAreBounded() {
        http.on { HttpResult(201, """{"code":"BDFG-HJKL","expires_in_seconds":99999999,"interval_seconds":0}""") }
        val asked = requests.ask("https://sidekick.example", secret, "Watch")
        assertEquals(3600 to 1, asked.expiresInSeconds to asked.intervalSeconds)
    }

    @Test
    fun cleartextIsRefusedBeforeAnythingIsSent() {
        assertThrows(CompanionException::class.java) { requests.ask("http://sidekick.example", secret, "Watch") }
        assertTrue(http.calls.isEmpty())
    }
}

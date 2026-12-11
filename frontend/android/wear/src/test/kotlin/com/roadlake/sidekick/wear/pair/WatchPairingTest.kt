package com.roadlake.sidekick.wear.pair

import com.roadlake.sidekick.companion.CompanionException
import com.roadlake.sidekick.companion.HttpResult
import com.roadlake.sidekick.companion.PairingRequests
import com.roadlake.sidekick.today.ScriptedHttp
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The watch's side of the pairing, against a scripted server and a clock the test moves. */
class WatchPairingTest {
    private val http = ScriptedHttp()
    private val shown = mutableListOf<PairingState>()
    private val claims = mutableListOf<Pair<String, String>>()
    private var claimAnswers = ArrayDeque<CompanionException?>()
    private var secure = true
    private var clock = 0L
    private val waits = mutableListOf<Long>()
    private var secrets = 0

    private val pairing = WatchPairing(
        requests = PairingRequests(http, allowLocalCleartext = false),
        claim = { server, secret ->
            claims += server to secret
            claimAnswers.removeFirstOrNull()?.let { throw it }
        },
        isDeviceSecure = { secure },
        label = "Google Pixel Watch 5",
        newSecret = { "secret-${++secrets}" },
        allowLocalCleartext = false,
        now = { clock },
        wait = {
            waits += it
            clock += it
        },
        io = { it() },
    )

    private fun run(address: String = "sidekick.example") = runBlocking { pairing.run(address) { shown += it } }

    private fun asks(answer: Any = HttpResult(201, """{"code":"BDFG-HJKL","expires_in_seconds":600,"interval_seconds":5}""")) =
        http.on { if (it.url.endsWith("/pair/requests")) answer else null }

    private fun progress(status: String, left: Int = 600) =
        HttpResult(200, """{"status":"$status","expires_in_seconds":$left,"interval_seconds":5}""")

    private fun statuses(vararg answers: Any) {
        val left = ArrayDeque(answers.toList())
        http.on { if (it.url.endsWith("/status")) (if (left.size > 1) left.removeFirst() else left.first()) else null }
    }

    private fun problem() = (shown.last() as PairingState.Enter).problem

    @Test
    fun aBareHostIsPairedOverHttpsAfterTheOwnerApprovesTheCode() {
        asks()
        statuses(progress("pending"), progress("approved"))

        run()

        assertEquals(
            listOf(
                PairingState.Asking("sidekick.example"),
                PairingState.ShowCode("sidekick.example", "BDFG-HJKL"),
                PairingState.Connecting("sidekick.example"),
                PairingState.Paired,
            ),
            shown,
        )
        assertEquals("https://sidekick.example" to "secret-1", claims.single())
        assertEquals("never asks faster than the server said", listOf(5_000L, 5_000L), waits)
        assertFalse("the secret is never shown", shown.toString().contains("secret-"))
    }

    @Test
    fun withoutAScreenLockNothingIsSent() {
        secure = false
        run()
        assertEquals(PairingProblem.NO_SCREEN_LOCK, problem())
        assertTrue(http.calls.isEmpty())
    }

    @Test
    fun anAddressThatIsNotHttpsIsRefusedBeforeAnythingIsSent() {
        for (address in listOf("http://sidekick.example", "", "sidekick.example/work", "side_kick?", "https://user:pw@sidekick.example")) {
            run(address)
            assertEquals(address, PairingProblem.BAD_ADDRESS, problem())
        }
        assertTrue(http.calls.isEmpty())
    }

    @Test
    fun whatTheKeyboardAddsToAnAddressIsTakenAway() {
        asks()
        statuses(progress("approved"))
        run(" Sidekick. example ")
        assertEquals("https://sidekick.example", claims.single().first)
    }

    @Test
    fun aSecretTheServerHasSeenIsReplacedOnce() {
        var asked = 0
        http.on {
            when {
                !it.url.endsWith("/pair/requests") -> null
                ++asked == 1 -> HttpResult(401, """{"code":"pairing_invalid"}""")
                else -> HttpResult(201, """{"code":"BDFG-HJKL","expires_in_seconds":600,"interval_seconds":5}""")
            }
        }
        statuses(progress("approved"))
        run()
        assertEquals(PairingState.Paired, shown.last())
        val sent = http.calls.filter { it.url.endsWith("/pair/requests") }.map { JSONObject(String(it.body!!)).getString("pairing_secret") }
        assertNotEquals(sent[0], sent[1])
        assertEquals(sent[1], claims.single().second)
    }

    @Test
    fun aLostOrLimitedStatusIsAskedAgainAndARejectionEndsIt() {
        asks()
        statuses(
            CompanionException("network"),
            HttpResult(429, """{"code":"rate_limited"}""", retryAfterSeconds = 20),
            HttpResult(401, """{"code":"pairing_invalid"}"""),
        )
        run()
        assertEquals(listOf(5_000L, 5_000L, 20_000L), waits)
        assertEquals(PairingProblem.REFUSED, problem())
        assertTrue(claims.isEmpty())
    }

    @Test
    fun aCodeNobodyApprovesRunsOutByTheWatchsOwnClock() {
        asks(HttpResult(201, """{"code":"BDFG-HJKL","expires_in_seconds":60,"interval_seconds":5}"""))
        statuses(progress("pending"))
        run()
        assertEquals(PairingProblem.EXPIRED, problem())
        assertEquals(60_000L, clock)
    }

    @Test
    fun theExchangeIsTriedAgainWithinTheClaimTimeAndNotAfterIt() {
        asks()
        statuses(progress("approved", left = 60))
        claimAnswers = ArrayDeque(listOf(CompanionException("rate_limited", retryAfterSeconds = 30), null))
        run()
        assertEquals(PairingState.Paired, shown.last())
        assertEquals(1, claims.map { it.second }.toSet().size)

        claims.clear()
        claimAnswers = ArrayDeque(List(20) { CompanionException("rate_limited", retryAfterSeconds = 30) })
        run()
        assertEquals(PairingProblem.BUSY, problem())
        assertEquals("at 0, 30 and 60 seconds", 3, claims.size)
    }

    @Test
    fun everyRefusalHasItsOwnWords() {
        val expected = mapOf(
            HttpResult(409, """{"code":"conflict","reason":"pairing_closed"}""") to PairingProblem.CLOSED,
            HttpResult(404, """{"code":"not_found"}""") to PairingProblem.NOT_SUPPORTED,
            HttpResult(429, """{"code":"rate_limited"}""") to PairingProblem.BUSY,
            HttpResult(500, "") to PairingProblem.FAILED,
            CompanionException("timeout") to PairingProblem.OFFLINE,
        )
        for ((answer, problem) in expected) {
            asks(answer)
            run()
            assertEquals(problem, problem())
        }
        assertEquals(PairingProblem.STORAGE, WatchPairing.problemOf("secure_storage"))
    }

    @Test
    fun aSecretAndALabelAreWhatTheServerTakes() {
        val secrets = List(50) { PairingSecret.create() }
        assertTrue(secrets.all { Regex("rspair_[A-Za-z0-9_-]{43}").matches(it) })
        assertEquals(50, secrets.toSet().size)
        val labels =
            listOf(
                PairingSecret.label("Google", "Google Pixel Watch 5"),
                PairingSecret.label("Örsted", "Klocka #1 ".repeat(9)),
                PairingSecret.label("", ""),
            )
        assertTrue(labels.toString(), labels.all { Regex("[A-Za-z0-9 ._()+-]{1,40}").matches(it) })
        assertEquals("Google Pixel Watch 5", labels.first())
    }
}

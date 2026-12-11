package com.roadlake.sidekick.companion

import org.json.JSONException
import org.json.JSONObject

/**
 * Asking to be paired, for a device nobody wants to type a secret on (a watch). The device makes its own secret, asks with it
 * ([ask]) and shows the short code the server answers with; the owner approves that code at the server, and the device
 * then exchanges the secret as any other pairing ([CompanionClient.pair]). The secret is never shown, and the code alone is
 * worth nothing. Both calls are unauthenticated and reach only these two routes.
 *
 * Times are relative ([Asked.expiresInSeconds]) because a watch clock may be wrong. A refusal is a [CompanionException] with
 * the server's closed code; a closed pairing window is [CLOSED] and a 429 carries the server's `Retry-After`.
 */
class PairingRequests(private val http: HttpTransport, private val allowLocalCleartext: Boolean) {
    /** The code to show, how long it lasts, and how often to ask how it goes. */
    class Asked(val code: String, val expiresInSeconds: Int, val intervalSeconds: Int)

    class Progress(val approved: Boolean, val expiresInSeconds: Int, val intervalSeconds: Int)

    fun ask(serverUrl: String, secret: String, label: String): Asked {
        val answer = post(serverUrl, ASK_PATH, 201, JSONObject().put("pairing_secret", secret).put("label", label))
        return reading {
            val code = answer.getString("code")
            if (!CODE.matches(code)) throw CompanionException("bad_response")
            Asked(code, seconds(answer, "expires_in_seconds", MAX_LIFE), seconds(answer, "interval_seconds", MAX_INTERVAL))
        }
    }

    fun status(serverUrl: String, secret: String): Progress {
        val answer = post(serverUrl, STATUS_PATH, 200, JSONObject().put("pairing_secret", secret))
        return reading {
            val approved = when (answer.getString("status")) {
                "approved" -> true
                "pending" -> false
                else -> throw CompanionException("bad_response")
            }
            Progress(approved, seconds(answer, "expires_in_seconds", MAX_LIFE), seconds(answer, "interval_seconds", MAX_INTERVAL))
        }
    }

    private fun post(serverUrl: String, path: String, expected: Int, body: JSONObject): JSONObject {
        val server = ServerUrl.parse(serverUrl, allowLocalCleartext)
        val result = http.execute(
            HttpCall(
                "POST",
                server.origin + path,
                mapOf("Content-Type" to "application/json"),
                body.toString().toByteArray(Charsets.UTF_8),
            ),
        )
        val json = try {
            JSONObject(result.body)
        } catch (_: JSONException) {
            JSONObject()
        }
        if (result.status == expected) return json
        val code = json.optString("code")
        throw CompanionException(
            when {
                json.optString("reason") == CLOSED -> CLOSED
                ERROR_CODE.matches(code) -> code
                else -> "http_${result.status}"
            },
            retryAfterSeconds = result.retryAfterSeconds,
        )
    }

    private fun <T> reading(read: () -> T): T = try {
        read()
    } catch (_: JSONException) {
        throw CompanionException("bad_response")
    }

    /** A bounded number of seconds: an answer can neither make the watch ask without pause nor wait for ever. */
    private fun seconds(json: JSONObject, name: String, most: Int): Int = json.getInt(name).coerceIn(1, most)

    companion object {
        /** The owner has not opened pairing on the server, so it takes no request. */
        const val CLOSED = "pairing_closed"

        private const val ASK_PATH = "/companion/v1/pair/requests"
        private const val STATUS_PATH = "/companion/v1/pair/requests/status"
        private const val MAX_LIFE = 3600
        private const val MAX_INTERVAL = 60

        /** The server's alphabet: no vowels and no digits, so no word and nothing that looks like something else. */
        private val CODE = Regex("[BCDFGHJKLMNPQRSTVWXZ]{4}-[BCDFGHJKLMNPQRSTVWXZ]{4}")
        private val ERROR_CODE = Regex("[a-z][a-z0-9_]{0,63}")
    }
}

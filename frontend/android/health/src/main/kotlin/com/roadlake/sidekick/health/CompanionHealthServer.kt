package com.roadlake.sidekick.health

import com.roadlake.sidekick.companion.CompanionClient
import com.roadlake.sidekick.companion.CompanionException
import com.roadlake.sidekick.companion.CompanionResponse
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * [HealthServer] over the paired connection, on the routes under `/companion/v1/health/`. Only the fields the contract
 * names are sent (the server refuses any other), and no body or answer is logged.
 */
internal class CompanionHealthServer(private val client: CompanionClient) : HealthServer {
    override fun identity(): String? = client.serverOrigin()

    override fun state(seen: Seen?): ServerState {
        val query = seen?.let { mapOf("seen_instance" to listOf(it.instanceId), "seen_sequence" to listOf(it.sequence.toString())) }
        val answer = call("GET", "consents", query) ?: return ServerState.Unreachable
        // The routes do not exist where the features are off.
        if (answer.status == 404) return ServerState.Off
        if (answer.status != 200) return ServerState.Unreachable
        return stateOf(answer.body) ?: ServerState.Unreachable
    }

    /** The consents answer as a state; null when it is not one. */
    private fun stateOf(body: String): ServerState.On? = try {
        val json = JSONObject(body)
        val purposes = json.getJSONArray("purposes")
        val mine = (0 until purposes.length()).map(purposes::getJSONObject).filter {
            it.optBoolean("this_device") && it.getString("state") in LIVE && !it.isNull("consent_id")
        }
        ServerState.On(
            mine.associate { it.getString("purpose") to RemoteConsent(it.getString("consent_id"), it.getString("state") == PAUSED) },
            held = !json.isNull("held"),
            guard = guardOf(json),
        )
    } catch (_: JSONException) {
        null
    }

    override fun answerHeld(keep: Boolean, seen: Seen?): ServerReply {
        val body = JSONObject().put("answer", if (keep) "keep" else "delete").seen(seen)
        val answer = call("POST", "held", body = body)
        val reply = reply(answer)
        if (reply !is ServerReply.Done || answer == null) return reply
        return stateOf(answer.body)?.let { reply.copy(state = it) } ?: ServerReply.Unreachable
    }

    override fun allow(purpose: String, version: Int): ServerReply =
        reply(call("PUT", "consents/$purpose", body = JSONObject().put("version", version)))

    override fun pause(purpose: String, paused: Boolean): ServerReply =
        reply(call("POST", "consents/$purpose/pause", body = JSONObject().put("paused", paused)))

    override fun withdraw(purpose: String): ServerReply = reply(call("DELETE", "consents/$purpose"))

    override fun deleteData(category: String): ServerReply = reply(call("DELETE", "categories/$category/data"))

    override fun deleteCheckIns(day: String): ServerReply = reply(call("DELETE", "check-ins/$day"))

    override fun upload(batch: UploadBatch, seen: Seen?): ServerReply {
        val body = JSONObject()
            .put("consent_id", batch.consentId)
            .put("rows", JSONArray(batch.rows.map(::row)))
            .put("removed", JSONArray(batch.removed))
        return reply(call("PUT", "summaries/${batch.category.wire}", body = body.seen(seen), key = batch.key))
    }

    override fun checkIn(checkIn: CheckIn, seen: Seen?): ServerReply {
        val body = JSONObject()
            .put("consent_id", checkIn.consentId)
            .put("instrument", checkIn.instrument)
            .put("instrument_version", checkIn.instrumentVersion)
            .put("day", checkIn.day)
            .putOpt("slot", checkIn.slot)
            .put("answers", JSONObject(checkIn.answers))
        return reply(call("PUT", "check-ins", body = body.seen(seen), key = checkIn.key))
    }

    private fun row(day: HealthDay): JSONObject {
        val json = JSONObject()
            .put("day", day.day)
            .put("value", day.value)
            .put("basis", day.basis.wire)
            .put("source", day.source)
            .put("read_at", day.readAt)
        day.sessions?.let { json.put("sessions", it) }
        day.kinds?.let { kinds -> json.put("kinds", JSONArray(kinds.map { it.wire })) }
        return json
    }

    private fun JSONObject.seen(seen: Seen?): JSONObject {
        if (seen != null) put("seen", JSONObject().put("instance_id", seen.instanceId).put("sequence", seen.sequence))
        return this
    }

    /** Null when there was no answer: no network, no pairing, or a pairing that ended meanwhile. */
    private fun call(
        method: String,
        path: String,
        query: Map<String, List<String>>? = null,
        body: JSONObject? = null,
        key: String? = null,
    ): CompanionResponse? = try {
        client.health(method, path, query, body?.toString(), key)
    } catch (_: CompanionException) {
        null
    }

    private fun reply(answer: CompanionResponse?): ServerReply {
        if (answer == null) return ServerReply.Unreachable
        val status = answer.status
        return when {
            status in 200..299 -> try {
                val json = JSONObject(answer.body)
                val consent = json.optJSONObject("consent")
                val consentId = consent?.takeUnless { it.isNull("consent_id") }?.optString("consent_id")
                ServerReply.Done(consentId?.takeIf { it.isNotEmpty() }, guardOf(json))
            } catch (_: JSONException) {
                ServerReply.Unreachable
            }

            // 401 ends the pairing, 404 is the features turned off: what waits or is withdrawn is kept and asked again.
            status == 401 || status == 404 || status == 408 || status == 429 || status >= 500 -> ServerReply.Unreachable

            else -> ServerReply.Refused(codeOf(answer))
        }
    }

    private fun guardOf(json: JSONObject): Seen? {
        val guard = json.optJSONObject("guard") ?: return null
        val instance = guard.optString("instance_id").takeIf { it.isNotEmpty() } ?: return null
        return Seen(instance, guard.optLong("sequence"))
    }

    private fun codeOf(answer: CompanionResponse): String {
        val code = try {
            val json = JSONObject(answer.body)
            json.optString("reason").ifEmpty { json.optString("code") }
        } catch (_: JSONException) {
            ""
        }
        return if (CODE.matches(code)) code else "http_${answer.status}"
    }

    private companion object {
        const val PAUSED = "paused"

        /** A consent for an older text (`outdated`) counts as none until it is given again. */
        val LIVE = setOf("active", PAUSED)
        val CODE = Regex("[a-z][a-z0-9_]{0,63}")
    }
}

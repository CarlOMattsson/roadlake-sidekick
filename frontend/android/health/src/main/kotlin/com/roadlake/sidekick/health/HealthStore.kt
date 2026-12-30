package com.roadlake.sidekick.health

import com.roadlake.sidekick.today.TextStore
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException

/** The server's consent to store a category, as this phone holds it. [since] is the day it was given. */
internal data class StorageConsent(
    val consentId: String,
    val since: String,
    val paused: Boolean = false,
    /** Paused here, and the server has not been told yet. */
    val pausePending: Boolean = false,
) {
    /**
     * This consent under the id the server has for it now, paused there or not. A pause the server has not had stays
     * until it has it.
     */
    fun under(id: String, pausedThere: Boolean, since: String) =
        StorageConsent(id, since, pausedThere || pausePending, pausePending && !pausedThere)
}

/** What the owner has chosen and what the server said; no value of any day. */
internal data class Choices(
    /** The server all of this belongs to. */
    val server: String? = null,
    /** The server said the health features are on. */
    val feature: Boolean = false,
    val held: Boolean = false,
    /** When all days were last read, epoch millis. */
    val lastFullRead: Long = 0,
    /** The categories whose read switch is on, with the day it was turned on. */
    val reading: Map<String, String> = emptyMap(),
    val storage: Map<String, StorageConsent> = emptyMap(),
    /** Withdrawn here, and the server has not confirmed that it has deleted. */
    val withdrawals: Set<String> = emptySet(),
    val seen: Seen? = null,
    /** When the server was first found to have the features off, epoch millis; 0 while they are on. */
    val offSince: Long = 0,
)

/** How a day the server has was read, and from which app: what it takes to say later that the day is gone. */
internal data class Known(val basis: HealthBasis, val source: String)

/**
 * The last summary of each category, what waits to be sent, and the days the server may have (no values, so that a day
 * that disappears at the source can be reported).
 */
internal data class Readings(
    val latest: Map<String, HealthDay> = emptyMap(),
    val queue: Map<String, UploadBatch> = emptyMap(),
    /** Categories whose last read did not get through. */
    val failed: Set<String> = emptySet(),
    val known: Map<String, Map<String, Known>> = emptyMap(),
    /** Answers not yet sent, by day, part of day and instrument. */
    val checkIns: Map<String, CheckIn> = emptyMap(),
) {
    fun without(purpose: String) = Readings(
        latest - purpose,
        queue - purpose,
        failed - purpose,
        known - purpose,
        if (purpose == HealthCategory.CHECK_INS) emptyMap() else checkIns,
    )
}

/**
 * One value in a sealed [TextStore]. A text that can never be read again, or is not what was stored, is an empty value:
 * the owner's switches are then off. One that cannot be read now is null, and nothing may be written over it.
 */
internal class Sealed<T : Any>(
    private val store: TextStore,
    private val empty: T,
    private val encode: (T) -> JSONObject,
    private val decode: (JSONObject) -> T,
) {
    @Synchronized
    fun load(): T? = try {
        store.read()?.takeIf { it.isNotEmpty() }?.let { decode(JSONObject(it)) } ?: empty
    } catch (_: JSONException) {
        empty
    } catch (_: IOException) {
        null
    }

    @Synchronized
    fun save(value: T): Boolean = try {
        store.write(encode(value).toString())
        true
    } catch (_: IOException) {
        false
    }

    /** The file and its key, both proven gone. */
    @Synchronized
    @Throws(IOException::class)
    fun erase() = store.erase()
}

internal object ChoicesCodec {
    fun encode(choices: Choices): JSONObject {
        val json = JSONObject()
            .put("feature", choices.feature)
            .put("held", choices.held)
            .put("lastFullRead", choices.lastFullRead)
            .put("offSince", choices.offSince)
            .put("reading", JSONObject(choices.reading))
            .put("withdrawals", JSONArray(choices.withdrawals.toList()))
        choices.server?.let { json.put("server", it) }
        choices.seen?.let { json.put("seen", JSONObject().put("instanceId", it.instanceId).put("sequence", it.sequence)) }
        val storage = JSONObject()
        for ((category, consent) in choices.storage) {
            storage.put(
                category,
                JSONObject()
                    .put("consentId", consent.consentId)
                    .put("since", consent.since)
                    .put("paused", consent.paused)
                    .put("pausePending", consent.pausePending),
            )
        }
        return json.put("storage", storage)
    }

    fun decode(json: JSONObject): Choices {
        val reading = json.getJSONObject("reading")
        val storage = json.getJSONObject("storage")
        val withdrawals = json.getJSONArray("withdrawals")
        return Choices(
            server = json.optString("server").takeIf { it.isNotEmpty() },
            feature = json.getBoolean("feature"),
            held = json.getBoolean("held"),
            lastFullRead = json.getLong("lastFullRead"),
            offSince = json.optLong("offSince"),
            reading = reading.keys().asSequence().associateWith { reading.getString(it) },
            storage = storage.keys().asSequence().associateWith {
                val consent = storage.getJSONObject(it)
                StorageConsent(
                    consent.getString("consentId"),
                    consent.getString("since"),
                    consent.getBoolean("paused"),
                    consent.getBoolean("pausePending"),
                )
            },
            withdrawals = withdrawals.strings().toSet(),
            seen = json.optJSONObject("seen")?.let { Seen(it.getString("instanceId"), it.getLong("sequence")) },
        )
    }
}

internal object ReadingsCodec {
    fun encode(readings: Readings): JSONObject {
        val latest = JSONObject()
        for ((category, row) in readings.latest) latest.put(category, HealthJson.day(row))
        val queue = JSONObject()
        for ((category, batch) in readings.queue) {
            queue.put(
                category,
                JSONObject()
                    .put("consentId", batch.consentId)
                    .put("key", batch.key)
                    .put("rows", JSONArray(batch.rows.map(HealthJson::day)))
                    .put("removed", JSONArray(batch.removed)),
            )
        }
        val known = JSONObject()
        for ((category, days) in readings.known) {
            val of = JSONObject()
            for ((day, read) in days) of.put(day, JSONArray(listOf(read.basis.wire, read.source)))
            known.put(category, of)
        }
        val checkIns = JSONObject()
        for ((id, checkIn) in readings.checkIns) checkIns.put(id, encode(checkIn))
        return JSONObject()
            .put("latest", latest)
            .put("queue", queue)
            .put("failed", JSONArray(readings.failed.toList()))
            .put("known", known)
            .put("checkIns", checkIns)
    }

    fun decode(json: JSONObject): Readings {
        val latest = json.getJSONObject("latest")
        val queue = json.getJSONObject("queue")
        val known = json.getJSONObject("known")
        val checkIns = json.getJSONObject("checkIns")
        return Readings(
            latest = latest.keys().asSequence()
                .mapNotNull { key -> HealthJson.dayOf(latest.getJSONObject(key))?.let { key to it } }
                .toMap(),
            queue = queue.keys().asSequence().mapNotNull { key ->
                val category = HealthCategory.of(key) ?: return@mapNotNull null
                val batch = queue.getJSONObject(key)
                val rows = batch.getJSONArray("rows")
                key to UploadBatch(
                    category,
                    batch.getString("consentId"),
                    batch.getString("key"),
                    (0 until rows.length()).mapNotNull { HealthJson.dayOf(rows.getJSONObject(it)) },
                    batch.getJSONArray("removed").strings(),
                )
            }.toMap(),
            failed = json.getJSONArray("failed").strings().toSet(),
            known = known.keys().asSequence().associateWith { knownOf(known.getJSONObject(it)) },
            checkIns = checkIns.keys().asSequence().associateWith { checkInOf(checkIns.getJSONObject(it)) },
        )
    }

    private fun knownOf(days: JSONObject): Map<String, Known> = days.keys().asSequence().mapNotNull { day ->
        val (wire, source) = days.getJSONArray(day).strings()
        HealthBasis.entries.firstOrNull { it.wire == wire }?.let { day to Known(it, source) }
    }.toMap()

    private fun encode(checkIn: CheckIn): JSONObject = JSONObject()
        .put("consentId", checkIn.consentId)
        .put("key", checkIn.key)
        .put("instrument", checkIn.instrument)
        .put("instrumentVersion", checkIn.instrumentVersion)
        .put("day", checkIn.day)
        .putOpt("slot", checkIn.slot)
        .put("answers", JSONObject(checkIn.answers))

    private fun checkInOf(json: JSONObject): CheckIn {
        val answers = json.getJSONObject("answers")
        return CheckIn(
            json.getString("consentId"),
            json.getString("key"),
            json.getString("instrument"),
            json.getInt("instrumentVersion"),
            json.getString("day"),
            json.optString("slot").takeIf { it.isNotEmpty() },
            answers.keys().asSequence().associateWith { answers.getInt(it) },
        )
    }
}

private fun JSONArray.strings(): List<String> = (0 until length()).map(::getString)

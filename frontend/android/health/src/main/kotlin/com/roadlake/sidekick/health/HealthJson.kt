package com.roadlake.sidekick.health

import org.json.JSONArray
import org.json.JSONObject

/** A day's summary as the page reads it, and as the phone keeps it. */
object HealthJson {
    fun day(row: HealthDay): JSONObject {
        val json = JSONObject()
            .put("day", row.day)
            .put("value", row.value)
            .put("basis", row.basis.wire)
            .put("source", row.source)
            .put("complete", row.complete)
            .put("readAt", row.readAt)
        row.sessions?.let { json.put("sessions", it) }
        row.kinds?.let { kinds -> json.put("kinds", JSONArray(kinds.map { it.wire })) }
        return json
    }

    internal fun dayOf(json: JSONObject): HealthDay? {
        val basis = HealthBasis.entries.firstOrNull { it.wire == json.optString("basis") } ?: return null
        val kinds = json.optJSONArray("kinds")?.let { list ->
            (0 until list.length()).mapNotNull { at -> ExerciseKind.entries.firstOrNull { it.wire == list.optString(at) } }
        }
        return HealthDay(
            day = json.getString("day"),
            value = json.getLong("value"),
            basis = basis,
            source = json.getString("source"),
            complete = json.getBoolean("complete"),
            readAt = json.getString("readAt"),
            sessions = if (json.has("sessions")) json.getInt("sessions") else null,
            kinds = kinds,
        )
    }
}

package com.roadlake.sidekick.attention

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * [LedgerState] as the JSON that is sealed. The format is versioned: a change to it is a migration on the phone. A field
 * that was added is optional when read, so that older counts load. Counts without the marks of personal channels lose
 * their channels when they are read.
 */
internal object LedgerCodec {
    private const val VERSION = 1

    fun encode(state: LedgerState): String {
        val sources = state.sources.keys.toList()
        val numbers = sources.withIndex().associate { it.value to it.index }
        return JSONObject()
            .put("v", VERSION)
            .put("salt", state.salt)
            .put("since", state.since)
            .put("aliveAt", state.aliveAt)
            .put("connected", state.connected)
            .put("openGap", state.openGap?.let { gap(it) })
            .put("gaps", JSONArray(state.gaps.map { gap(it) }))
            .put("full", state.full)
            .put("personal", JSONArray(state.personal.toList()))
            .put(
                "sources",
                JSONArray(
                    sources.map { key ->
                        val info = state.sources.getValue(key)
                        JSONObject()
                            .put("p", key.packageName)
                            .put("c", key.channelId)
                            .put("n", info.channelName)
                            .put("conversation", info.conversation)
                            .put("timeBound", info.timeBound)
                    },
                ),
            )
            .put(
                "days",
                JSONArray(
                    state.days.map { (number, day) ->
                        val rows = day.rows.map { (key, tally) ->
                            JSONArray(listOf(numbers.getValue(key), tally.received, tally.interruptions, tally.opened))
                        }
                        JSONObject().put("d", number).put("protected", day.protected).put("rows", JSONArray(rows))
                    },
                ),
            )
            .put(
                "active",
                JSONArray(
                    state.active.map { (key, active) ->
                        JSONObject()
                            .put("k", key)
                            .put("s", numbers.getValue(active.source))
                            .put("at", active.alertedAt)
                            .put("g", active.group)
                            .put("summary", active.summary)
                    },
                ),
            )
            .toString()
    }

    /** Throws [JSONException] on anything that is not a state of this version. */
    fun decode(text: String): LedgerState {
        val json = JSONObject(text)
        if (json.getInt("v") != VERSION) throw JSONException("version")
        val state = LedgerState(json.getString("salt"))
        state.since = if (json.has("since")) json.getLong("since") else null
        state.aliveAt = json.getLong("aliveAt")
        state.connected = json.getBoolean("connected")
        state.openGap = json.optJSONObject("openGap")?.let { gap(it) }
        state.full = json.getBoolean("full")
        json.getJSONArray("gaps").objects().forEach { state.gaps.add(gap(it)) }
        val marks = json.optJSONArray("personal")
        if (marks != null) for (index in 0 until marks.length()) state.personal.add(marks.getString(index))
        val keys = json.getJSONArray("sources").objects().map { source ->
            val key = SourceKey(source.getString("p"), source.stringOrNull("c"))
            state.sources[key] =
                SourceInfo(source.stringOrNull("n"), source.getBoolean("conversation"), source.getBoolean("timeBound"))
            key
        }
        fun source(number: Int): SourceKey = keys.getOrNull(number) ?: throw JSONException("source")
        json.getJSONArray("days").objects().forEach { entry ->
            val day = Day(entry.getInt("protected"))
            val rows = entry.getJSONArray("rows")
            for (index in 0 until rows.length()) {
                val row = rows.getJSONArray(index)
                day.rows[source(row.getInt(0))] = Tally(row.getInt(1), row.getInt(2), row.getInt(3))
            }
            state.days[entry.getLong("d")] = day
        }
        json.getJSONArray("active").objects().forEach {
            state.active[it.getString("k")] =
                Active(source(it.getInt("s")), it.getLong("at"), it.stringOrNull("g"), it.getBoolean("summary"))
        }
        if (marks == null) state.dropChannels()
        return state
    }

    private fun gap(gap: Gap): JSONObject = JSONObject().put("from", gap.from).put("to", gap.to).put("reason", gap.reason.name)

    private fun gap(json: JSONObject): Gap = Gap(
        from = json.getLong("from"),
        to = if (json.has("to")) json.getLong("to") else null,
        reason = GapReason.entries.firstOrNull { it.name == json.getString("reason") } ?: throw JSONException("reason"),
    )

    private fun JSONArray.objects(): List<JSONObject> = (0 until length()).map { getJSONObject(it) }

    private fun JSONObject.stringOrNull(name: String): String? = if (has(name)) getString(name) else null
}

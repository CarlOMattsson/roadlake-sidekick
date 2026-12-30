package com.roadlake.sidekick.attention

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** [RuleSet] as the JSON that is sealed. The format is versioned: a change to it is a migration on the phone. */
internal object RuleCodec {
    private const val FORMAT = 1

    fun encode(set: RuleSet): String = JSONObject()
        .put("v", FORMAT)
        .put("version", set.version)
        .put("paused", set.paused)
        .put("rules", JSONArray(set.rules.map { rule(it) }))
        .put(
            "changes",
            JSONArray(
                set.changes.map { change ->
                    JSONObject()
                        .put("version", change.version)
                        .put("at", change.at)
                        .put("before", change.before?.let { rule(it) })
                        .put("after", change.after?.let { rule(it) })
                },
            ),
        )
        .toString()

    /** Throws [JSONException] on anything that is not a rule set of this format. */
    fun decode(text: String): RuleSet = try {
        val json = JSONObject(text)
        if (json.getInt("v") != FORMAT) throw JSONException("format")
        RuleSet(
            version = json.getLong("version"),
            paused = json.getBoolean("paused"),
            rules = json.getJSONArray("rules").objects().map { rule(it) },
            changes = json.getJSONArray("changes").objects().map { change ->
                RuleChange(
                    version = change.getLong("version"),
                    at = change.getLong("at"),
                    before = change.optJSONObject("before")?.let { rule(it) },
                    after = change.optJSONObject("after")?.let { rule(it) },
                )
            },
        )
    } catch (_: IllegalArgumentException) {
        // A selector or an outcome that cannot be expressed.
        throw JSONException("rule")
    }

    private fun rule(rule: Rule): JSONObject {
        val selector = rule.selector
        val json = JSONObject().put("p", selector.packageName).put("outcome", rule.outcome.name).put("name", rule.name)
        return when (selector) {
            is Selector.App -> json.put("channels", JSONArray(selector.channels.toList()))
            is Selector.Channel -> json.put("channel", selector.channelId)
            is Selector.Conversation -> json.put("conversation", selector.conversationId)
        }
    }

    private fun rule(json: JSONObject): Rule {
        val packageName = json.getString("p")
        val channels = json.optJSONArray("channels")
        val selector = when {
            channels != null -> Selector.App(packageName, (0 until channels.length()).mapTo(LinkedHashSet()) { channels.getString(it) })
            json.has("channel") -> Selector.Channel(packageName, json.getString("channel"))
            else -> Selector.Conversation(packageName, json.getString("conversation"))
        }
        return Rule(selector, RuleOutcome.valueOf(json.getString("outcome")), json.stringOrNull("name"))
    }
}

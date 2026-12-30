package com.roadlake.sidekick.interruptions

import com.roadlake.sidekick.attention.Amount
import com.roadlake.sidekick.attention.Guidance
import com.roadlake.sidekick.attention.Opened
import com.roadlake.sidekick.attention.Preview
import com.roadlake.sidekick.attention.Rule
import com.roadlake.sidekick.attention.RuleOutcome
import com.roadlake.sidekick.attention.RuleSet
import com.roadlake.sidekick.attention.Selector
import com.roadlake.sidekick.attention.SourceReport
import com.roadlake.sidekick.attention.Subject
import com.roadlake.sidekick.attention.decide
import org.json.JSONArray
import org.json.JSONObject

/** What the page can ask for. */
private val OFFERED = mapOf("pass" to RuleOutcome.PASS, "digest" to RuleOutcome.DIGEST, "protect" to RuleOutcome.PROTECT)

/**
 * The owner's rules and the settings opened from here as the page gets and names them (attention-native.ts). Rules and
 * entries stay on the native side behind ids of their own, so the page confirms exactly the rule that it showed.
 */
internal class GuidanceJson(private val guidance: Guidance, private val apps: AppNames) {
    private val rules = Handles<Rule>("r")
    private val entries = Handles<Opened>("o")

    /** What the owner has said about [source], for its row in the report. */
    fun source(source: SourceReport): JSONObject {
        val set = guidance.rules.current()
        val rule = set?.let { decide(Subject(source.packageName, source.channelId), it.rules, it.paused).rule }
        val at = guidance.opened().orEmpty().firstOrNull { it.packageName == source.packageName && it.channelId == source.channelId }?.at
        return JSONObject()
            .put("rule", rule?.let { word(it) })
            .put("openedAt", at)
            .put("ownChannel", source.channelId != null)
            .put("appChannels", guidance.channelsOf(source.packageName))
    }

    /** `rules` and `opened` of the overview. A null set or list could not be read. */
    fun addTo(overview: JSONObject): JSONObject {
        val set = guidance.rules.current()
        val opened = guidance.opened()
        return overview
            .put(
                "rules",
                JSONObject()
                    .put("problem", set == null)
                    .put("paused", set?.paused == true)
                    .put("items", JSONArray(set?.rules.orEmpty().asReversed().map { rule(it).put("id", rules.of(it)) }))
                    .put("changes", changes(set ?: RuleSet())),
            )
            .put("opened", JSONArray(opened.orEmpty().map { entry(it) }))
            .put("openedProblem", opened == null)
    }

    /** The rule the owner could confirm, with what it would have done to the last week. `available` false: there is none. */
    fun preview(sourceId: String?, whole: Boolean, outcome: String?): JSONObject {
        val none = JSONObject().put("available", false)
        val candidate = sourceId?.let { id -> OFFERED[outcome]?.let { guidance.candidate(id, whole, it) } } ?: return none
        val preview = guidance.preview(candidate) ?: return none
        val existing = guidance.rules.current()?.rules.orEmpty().firstOrNull { it.selector.sameTarget(candidate.selector) }
        return figures(preview)
            .put("available", true)
            .put("id", rules.of(candidate))
            .put("current", existing != null && existing.outcome == candidate.outcome && existing.selector == candidate.selector)
            .put("replaces", existing?.let { word(it) })
            .put("channels", (candidate.selector as? Selector.App)?.let { channels(it) })
    }

    fun confirm(id: String?): Boolean = rules[id]?.let { guidance.confirm(it) } == true

    fun remove(id: String?): Boolean = rules[id]?.let { guidance.remove(it) } == true

    fun forget(id: String?): Boolean = entries[id]?.let { guidance.forget(it) } == true

    fun openedAgain(id: String?): Opened? = entries[id]

    fun entryId(entry: Opened): String = entries.of(entry)

    private fun changes(set: RuleSet) = JSONArray(
        set.changes.takeLast(SHOWN_CHANGES).asReversed().mapNotNull { change ->
            (change.after ?: change.before)?.let {
                rule(it).put("outcome", change.after?.let(::word)).put("before", change.before?.let(::word)).put("at", change.at)
            }
        },
    )

    private fun rule(rule: Rule): JSONObject {
        val selector = rule.selector
        return JSONObject()
            .put("app", apps.name(selector.packageName))
            .put("channel", rule.name)
            .put("whole", selector is Selector.App)
            .put("outcome", word(rule))
    }

    private fun entry(entry: Opened) = JSONObject()
        .put("id", entries.of(entry))
        .put("app", apps.name(entry.packageName))
        .put("channel", entry.name)
        .put("whole", entry.channelId == null)
        .put("at", entry.at)

    private fun channels(selector: Selector.App): JSONObject {
        val names = guidance.channelNames(selector)
        return JSONObject()
            .put("names", JSONArray(names.filterNotNull().filter { it.isNotBlank() }.sorted()))
            .put("count", names.size)
    }

    private fun figures(preview: Preview) = JSONObject()
        .put("applied", amount(preview.applied))
        .put("leftAlone", amount(preview.leftAlone))
        .put("unknown", amount(preview.unknown))
        .put("protectedApp", preview.protectedApp)
        .put("limits", JSONArray(preview.limits.map { it.name.lowercase() }))

    private fun amount(amount: Amount) = JSONObject()
        .put("received", amount.received)
        .put("interruptions", amount.interruptions)

    private fun word(rule: Rule): String = rule.outcome.name.lowercase()

    private companion object {
        const val SHOWN_CHANGES = 10
    }
}

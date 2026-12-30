package com.roadlake.sidekick.interruptions

import com.roadlake.sidekick.attention.Overview
import com.roadlake.sidekick.attention.SourceReport
import com.roadlake.sidekick.attention.Totals
import org.json.JSONArray
import org.json.JSONObject

/**
 * The report as the page gets it (frontend/src/mobile/attention-native.ts). Package names and channel ids stay on the
 * native side: a source is known by its opaque id, the app's name and opaque id ([apps]) and the channel's name. [about]
 * adds what the owner has said about the source.
 */
internal fun overviewJson(overview: Overview, apps: AppNames, about: (SourceReport) -> JSONObject = { JSONObject() }): JSONObject {
    val report = overview.report
    return JSONObject()
        .put("supported", overview.supported)
        .put("status", overview.status.name.lowercase())
        .put("since", report?.since)
        .put("today", totals(report?.today ?: Totals()))
        .put("week", totals(report?.week ?: Totals()))
        .put("sources", JSONArray(report?.sources.orEmpty().map { source(it, apps, about(it)) }))
        .put(
            "gaps",
            JSONArray(
                report?.gaps.orEmpty().map { JSONObject().put("from", it.from).put("to", it.to).put("reason", it.reason.name.lowercase()) },
            ),
        )
        .put("full", report?.full == true)
        .put("storeProblem", report?.storeProblem == true)
}

private fun totals(totals: Totals) = JSONObject()
    .put("received", totals.received)
    .put("interruptions", totals.interruptions)
    .put("protected", totals.protected)

private fun source(source: SourceReport, apps: AppNames, json: JSONObject) = json
    .put("id", source.id)
    .put("app", apps.name(source.packageName))
    .put("appId", apps.id(source.packageName))
    .put("channel", source.channelName)
    .put("conversation", source.conversation)
    .put("today", totals(source.today))
    .put("week", totals(source.week))
    .put("opened", source.opened)
    .put("advice", source.advice.name.lowercase())

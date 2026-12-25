package com.roadlake.sidekick.interruptions

import com.roadlake.sidekick.attention.Overview
import com.roadlake.sidekick.attention.SourceReport
import com.roadlake.sidekick.attention.Totals
import org.json.JSONArray
import org.json.JSONObject

/**
 * The report as the page gets it (frontend/src/mobile/attention-native.ts). Package names and channel ids stay on the
 * native side: a source is known by its opaque id, the app's [label] and the channel's name. An app whose name cannot be
 * read is [unknownApp].
 */
internal fun overviewJson(overview: Overview, unknownApp: String, label: (String) -> String?): JSONObject {
    val report = overview.report
    return JSONObject()
        .put("supported", overview.supported)
        .put("status", overview.status.name.lowercase())
        .put("since", report?.since)
        .put("today", totals(report?.today ?: Totals()))
        .put("week", totals(report?.week ?: Totals()))
        .put("sources", JSONArray(report?.sources.orEmpty().map { source(it, appName(it.packageName, label(it.packageName), unknownApp)) }))
        .put(
            "gaps",
            JSONArray(
                report?.gaps.orEmpty().map { JSONObject().put("from", it.from).put("to", it.to).put("reason", it.reason.name.lowercase()) },
            ),
        )
        .put("full", report?.full == true)
        .put("storeProblem", report?.storeProblem == true)
}

/** Android answers with the package name for an app that has no label, and that must not cross either. */
private fun appName(packageName: String, label: String?, unknownApp: String) =
    label?.takeUnless { it.isBlank() || it == packageName } ?: unknownApp

private fun totals(totals: Totals) = JSONObject()
    .put("received", totals.received)
    .put("interruptions", totals.interruptions)
    .put("protected", totals.protected)

private fun source(source: SourceReport, app: String) = JSONObject()
    .put("id", source.id)
    .put("app", app)
    .put("channel", source.channelName)
    .put("conversation", source.conversation)
    .put("today", totals(source.today))
    .put("week", totals(source.week))
    .put("opened", source.opened)
    .put("advice", source.advice.name.lowercase())

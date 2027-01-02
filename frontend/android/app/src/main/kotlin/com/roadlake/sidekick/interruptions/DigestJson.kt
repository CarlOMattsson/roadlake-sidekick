package com.roadlake.sidekick.interruptions

import com.roadlake.sidekick.attention.DigestGroup
import com.roadlake.sidekick.attention.DigestItem
import com.roadlake.sidekick.attention.DigestStatus
import com.roadlake.sidekick.attention.DigestTimes
import org.json.JSONArray
import org.json.JSONObject

/**
 * The history's switch and the digest's state for the overview (attention-native.ts), without a word of what was
 * collected. [nextAt] is when the next digest may come, null when there is none; [allowed] is false when Android does not
 * let Sidekick show it.
 */
internal fun digestStatusJson(status: DigestStatus, nextAt: Long?, allowed: Boolean): JSONObject = JSONObject()
    .put("state", status.history.name.lowercase())
    .put("first", status.times.first)
    .put("second", status.times.second)
    .put("nextAt", nextAt)
    .put("lastAt", status.lastDigestAt.takeIf { it != 0L })
    .put("waiting", status.waiting)
    .put("allowed", allowed)
    .put("full", status.full)
    .put("storeProblem", status.storeProblem)
    .put("rulesLost", status.rulesLost)

/**
 * What was collected, with its text, for the phone's own screen and nothing else. Null [groups] could not be read. Package
 * names and channel ids stay behind, as in the overview; an item's id opens its app.
 */
internal fun digestJson(groups: List<DigestGroup>?, apps: AppNames): JSONObject = JSONObject()
    .put("readable", groups != null)
    .put(
        "groups",
        JSONArray(
            groups.orEmpty().map { group ->
                JSONObject()
                    .put("app", apps.name(group.packageName))
                    .put("channel", group.channelName?.takeUnless { it.isBlank() })
                    .put("items", JSONArray(group.items.map { item(it) }))
            },
        ),
    )

private fun item(item: DigestItem) = JSONObject()
    .put("id", item.id)
    .put("at", item.postedAt)
    .put("title", item.title?.takeUnless { it.isBlank() })
    .put("lines", JSONArray(item.lines.filter { it.isNotBlank() }))
    .put("waiting", item.waiting)
    .put("taskMade", item.taskMade)
    .put("revision", item.revision)

/** The two times as the page sends them, or null when they are not two times of a day in order. */
internal fun digestTimes(first: Int?, second: Int?): DigestTimes? = try {
    if (first == null || second == null) null else DigestTimes(first, second)
} catch (_: IllegalArgumentException) {
    null
}

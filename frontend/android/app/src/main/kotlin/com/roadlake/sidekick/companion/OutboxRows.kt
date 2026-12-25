package com.roadlake.sidekick.companion

import com.getcapacitor.JSObject
import com.roadlake.sidekick.today.OutboxEntry
import com.roadlake.sidekick.today.OutboxKind
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** The body fields that carry what the user wrote, most telling first: a failed write shows the first one it has (a library capture without text, its link). */
private val TEXT_FIELDS = listOf("source_text", "append_text", "description", "summary", "text", "url")

/** What a purchase keeps of its item, so that a refused one can be named and found (`queuePurchase`). */
private val ABOUT_ITEM = listOf("title", "listId")

/** The row `queuedWrites().failed` shows for a write that will not be sent unless the user retries it. */
internal fun failedRow(entry: OutboxEntry, retryable: Boolean): JSObject {
    val row = JSObject()
        .put("key", entry.idempotencyKey)
        .put("reason", entry.failure?.wire)
        .put("queuedAt", entry.createdAtMillis)
        .put("retryable", retryable)
    when (entry.kind) {
        OutboxKind.SHOPPING_ADD -> {
            val items = bodyOf(entry)?.optJSONArray("items")
            row.put("kind", "add").put("listId", entry.subjectId).put("items", items ?: JSONArray())
        }

        OutboxKind.SHOPPING_PURCHASE -> {
            row.put("kind", "purchase").put("itemId", entry.subjectId).put("purchased", entry.purchased)
            bodyOf(entry)?.let { about -> for (name in ABOUT_ITEM) if (about.has(name)) row.put(name, about.getString(name)) }
        }

        else -> {
            // A record write: what the user wrote stays visible, so it can be copied or written again by hand.
            val body = bodyOf(entry)
            row.put("kind", entry.kind.wire)
            if (!entry.kind.keyed) row.put("subjectId", entry.subjectId)
            body?.let { b ->
                TEXT_FIELDS.firstNotNullOfOrNull { b.optString(it).takeIf { text -> text.isNotBlank() } }?.let { row.put("text", it) }
                b.optString("title").takeIf { it.isNotBlank() }?.let { row.put("title", it) }
                // A new journal entry that was to be kept out of memory says so, so it is never written again without it.
                if (b.optBoolean("memory_excluded")) row.put("memoryExcluded", true)
            }
        }
    }
    return row
}

/** The request body the entry holds, or null when it is not a JSON object. */
internal fun bodyOf(entry: OutboxEntry): JSONObject? = try {
    JSONObject(entry.payload ?: return null)
} catch (_: JSONException) {
    null
}

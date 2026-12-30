package com.roadlake.sidekick.attention

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.File

/** Android's settings for one channel, or for a whole app without [channelId], opened from Sidekick at [at]. */
data class Opened(val packageName: String, val channelId: String?, val name: String?, val at: Long) {
    internal fun sameTarget(other: Opened): Boolean = packageName == other.packageName && channelId == other.channelId
}

/**
 * The way back: which settings the owner opened from here, in a sealed file of its own. Android does not tell Sidekick
 * what was changed there, so the list says what was opened and nothing more.
 */
class OpenedSettings(directory: File, cipher: AttentionCipher, private val clock: () -> Long, log: (AttentionEvent) -> Unit) {
    private val file = SealedValue(SealedFile(directory, "opened", cipher), emptyList<Opened>(), ::encode, ::decode, log)

    /** The latest first. Null when the list cannot be read now. */
    fun current(): List<Opened>? = file.current()

    /** One entry for each target. Null when it could not be written. */
    fun add(source: SourceRef, name: String?): Opened? {
        val entry = Opened(source.packageName, source.channelId, name, clock())
        val written = file.change { list -> (listOf(entry) + list.filterNot { it.sameTarget(entry) }).take(Bounds.OPENED) }
        return entry.takeIf { written }
    }

    fun remove(entry: Opened): Boolean = file.change { list -> list.filterNot { it.sameTarget(entry) } }

    /** The list and its key. */
    fun erase(): Boolean = file.erase()

    private companion object {
        const val FORMAT = 1

        fun encode(list: List<Opened>): String = JSONObject()
            .put("v", FORMAT)
            .put(
                "opened",
                JSONArray(
                    list.map {
                        JSONObject().put("p", it.packageName).put("channel", it.channelId).put("name", it.name).put("at", it.at)
                    },
                ),
            )
            .toString()

        /** Throws [JSONException] on anything that is not a list of this format. */
        fun decode(text: String): List<Opened> {
            val json = JSONObject(text)
            if (json.getInt("v") != FORMAT) throw JSONException("format")
            return json.getJSONArray("opened").objects().map {
                Opened(
                    packageName = it.getString("p"),
                    channelId = it.stringOrNull("channel"),
                    name = it.stringOrNull("name"),
                    at = it.getLong("at"),
                )
            }
        }
    }
}

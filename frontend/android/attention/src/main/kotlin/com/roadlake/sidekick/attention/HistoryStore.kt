package com.roadlake.sidekick.attention

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.security.SecureRandom
import java.util.TreeMap

/** Starting values of ADR-017 section 2. A full store writes nothing new. */
internal data class HistoryLimits(val entries: Int = 20_000, val bytes: Long = 32L * 1024 * 1024)

/**
 * One notification of the history. No data class on purpose: nothing may turn one into a string by accident. [key] is the
 * HMAC of Android's notification key, [id] what a screen may hold on to.
 */
internal class Entry(
    val id: String,
    val key: String,
    val packageName: String,
    /** When it was first posted: its day file, and what the retention counts from. */
    val postedAt: Long,
) {
    // Where it came from and what it said: replaced together, so that a text never sits under another source.
    var channelId: String? = null
    var channelName: String? = null
    var parentChannelId: String? = null
    var conversationId: String? = null
    var conversation = false
    var category: String? = null
    var title: String? = null
    var lines: List<String> = emptyList()

    /** What the rules said when it was last posted; null for no decision. */
    var outcome: Outcome? = null
    var reason: Reason = Reason.NO_RULE
    var onScreen = true
    var removedAt: Long = 0

    /** The source app took it back: it is in no digest. */
    var withdrawn = false
    var opened = false

    /** The owner saved a task from this text; new text clears it. */
    var taskMade = false

    /** Waiting for a digest. */
    var pending = false

    /** The digest it was last part of (when that one was posted), 0 for none. */
    var digestedAt: Long = 0

    /** The bytes it takes in its file, set when it is added or changed. */
    var bytes = 0
}

/**
 * The history: one sealed file per local day of posting under a key of its own, and a small sealed file with the local
 * HMAC key. Changes are held in memory until [flush]. While any file cannot be read now, nothing is read or written, so
 * that nothing is overwritten and nothing is collected twice.
 */
internal class HistoryStore(
    private val directory: File,
    private val cipher: (String) -> AttentionCipher,
    private val log: (AttentionEvent) -> Unit,
    private val limits: HistoryLimits = HistoryLimits(),
) {
    private class Loaded(val salt: String, val days: TreeMap<Long, MutableList<Entry>>)

    private var loaded: Loaded? = null
    private val dirty = HashSet<Long>()

    /** What the entries in memory take, kept up to date so that the bound costs no sum. */
    private var bytes = 0L

    /** A bound was reached: something was not stored. */
    var full = false
        private set

    var writeFailed = false
        private set

    private fun dayFile(day: Long) = SealedFile(directory, "$DAY$day", cipher("$DAY$day"))

    private fun stateFile() = SealedFile(directory, STATE, cipher(STATE))

    /** The days that have a file, also a half-written one: each has a key to delete. */
    private fun dayNumbers(): List<Long> = directory.list().orEmpty()
        .mapNotNull { name -> DAY_FILE.matchEntire(name)?.groupValues?.get(1)?.toLongOrNull() }
        .distinct()

    /** True when something may be left on disk. */
    fun exists(): Boolean = !directory.list().isNullOrEmpty()

    /**
     * True once the files are read. False when they cannot be read now. A day that is wholly older than [cutoff] is deleted
     * by its name, without being read.
     */
    fun open(cutoff: Long): Boolean {
        if (loaded != null) return true
        // A day's file number is its local date, which ends at most a day later than the same date in UTC.
        dayNumbers().filter { (it + 2) * DAY_MILLIS <= cutoff }.forEach { dayFile(it).erase() }
        val salt = salt() ?: return false
        val days = TreeMap<Long, MutableList<Entry>>()
        for (day in dayNumbers()) {
            when (val result = dayFile(day).load(::decode)) {
                is SealedFile.Loaded.Found -> days[day] = result.value.toMutableList()

                SealedFile.Loaded.Empty -> dayFile(day).erase()

                // A write that never finished.

                SealedFile.Loaded.Lost -> log(AttentionEvent.STORE_LOST)

                SealedFile.Loaded.Unavailable -> {
                    log(AttentionEvent.STORE_READ_FAILED)
                    return false
                }
            }
        }
        loaded = Loaded(salt, days)
        bytes = entries().sumOf { it.bytes.toLong() }
        return true
    }

    private fun salt(): String? {
        val file = stateFile()
        return when (val result = file.load { JSONObject(it).getString("salt") }) {
            is SealedFile.Loaded.Found -> result.value

            SealedFile.Loaded.Unavailable -> {
                log(AttentionEvent.STORE_READ_FAILED)
                null
            }

            SealedFile.Loaded.Empty, SealedFile.Loaded.Lost -> {
                if (result == SealedFile.Loaded.Lost) log(AttentionEvent.STORE_LOST)
                val bytes = ByteArray(SALT_BYTES).also { SecureRandom().nextBytes(it) }
                val salt = bytes.joinToString("") { "%02x".format(it) }
                if (file.save { JSONObject().put("salt", salt).toString() }) {
                    salt
                } else {
                    log(AttentionEvent.STORE_WRITE_FAILED)
                    null
                }
            }
        }
    }

    /** The HMAC key of the notification keys; only after [open]. */
    val salt: String get() = checkNotNull(loaded).salt

    /** Every entry, oldest day first; only after [open]. */
    fun entries(): List<Entry> = loaded?.days?.values?.flatten().orEmpty()

    /** False when the store is full. */
    fun add(day: Long, entry: Entry): Boolean {
        val current = loaded ?: return false
        entry.bytes = encodedBytes(entry)
        if (entries().size >= limits.entries || bytes + entry.bytes > limits.bytes) {
            full = true
            return false
        }
        current.days.getOrPut(day) { ArrayList() }.add(entry)
        bytes += entry.bytes
        dirty.add(day)
        return true
    }

    /** Notes what has happened to [entry]. Always saved, also in a full store: a delivery must not be forgotten. */
    fun mark(entry: Entry, change: Entry.() -> Unit) {
        val day = dayOf(entry) ?: return
        entry.change()
        resized(entry, encodedBytes(entry))
        dirty.add(day)
    }

    /**
     * Replaces the source and the text of [entry]. False, and nothing changed, when the store has no room for what that
     * adds.
     */
    fun replace(entry: Entry, change: Entry.() -> Unit): Boolean {
        val day = dayOf(entry) ?: return false
        val before = Entry(entry.id, entry.key, entry.packageName, entry.postedAt).also { copy(entry, it) }
        entry.change()
        val size = encodedBytes(entry)
        if (size > entry.bytes && bytes - entry.bytes + size > limits.bytes) {
            copy(before, entry)
            full = true
            return false
        }
        resized(entry, size)
        dirty.add(day)
        return true
    }

    private fun resized(entry: Entry, size: Int) {
        bytes += size - entry.bytes
        entry.bytes = size
    }

    /** What [replace] may change. */
    private fun copy(from: Entry, to: Entry) {
        to.channelId = from.channelId
        to.channelName = from.channelName
        to.parentChannelId = from.parentChannelId
        to.conversationId = from.conversationId
        to.conversation = from.conversation
        to.category = from.category
        to.title = from.title
        to.lines = from.lines
    }

    /** Removes what [predicate] matches and says how many went. */
    fun remove(predicate: (Entry) -> Boolean): Int {
        val current = loaded ?: return 0
        var removed = 0
        for ((day, entries) in current.days) {
            val before = entries.size
            entries.removeAll { entry -> predicate(entry).also { if (it) bytes -= entry.bytes } }
            if (entries.size != before) {
                removed += before - entries.size
                dirty.add(day)
                full = false
            }
        }
        return removed
    }

    /** True when a day has nothing left and its key is still to be deleted. */
    fun emptied(): Boolean = loaded?.let { current -> dirty.any { current.days[it].isNullOrEmpty() } } == true

    private fun dayOf(entry: Entry): Long? = loaded?.days?.entries?.firstOrNull { (_, list) -> list.any { it === entry } }?.key

    /** Writes the changed days; a day with nothing left loses its key and then its file. False when a write failed. */
    fun flush(): Boolean {
        val current = loaded ?: return true
        for (day in dirty.toList()) {
            val entries = current.days[day].orEmpty()
            val done = if (entries.isEmpty()) {
                dayFile(day).erase().also { if (it) current.days.remove(day) }
            } else {
                dayFile(day).save { encode(entries) }
            }
            if (done) dirty.remove(day)
        }
        writeFailed = dirty.isNotEmpty()
        if (writeFailed) log(AttentionEvent.STORE_WRITE_FAILED)
        return !writeFailed
    }

    /** Every day key before any file (ADR-017 section 2). False when something could not be removed. */
    fun erase(): Boolean {
        loaded = null
        bytes = 0
        dirty.clear()
        full = false
        writeFailed = false
        val files = dayNumbers().map { dayFile(it) } + stateFile()
        if (!files.map { it.eraseKey() }.all { it }) return false
        return files.map { it.erase() }.all { it }
    }

    private fun encodedBytes(entry: Entry) = json(entry).toString().toByteArray(Charsets.UTF_8).size

    private fun encode(entries: List<Entry>): String = JSONObject()
        .put("v", FORMAT)
        .put("entries", JSONArray(entries.map { json(it) }))
        .toString()

    private fun json(entry: Entry): JSONObject = JSONObject()
        .put("id", entry.id)
        .put("key", entry.key)
        .put("p", entry.packageName)
        .put("channel", entry.channelId)
        .put("name", entry.channelName)
        .put("parent", entry.parentChannelId)
        .put("conversation", entry.conversationId)
        .put("talk", entry.conversation)
        .put("category", entry.category)
        .put("at", entry.postedAt)
        .put("title", entry.title)
        .put("lines", JSONArray(entry.lines))
        .put("outcome", entry.outcome?.name)
        .put("reason", entry.reason.name)
        .put("onScreen", entry.onScreen)
        .put("removedAt", entry.removedAt)
        .put("withdrawn", entry.withdrawn)
        .put("opened", entry.opened)
        .put("taskMade", entry.taskMade)
        .put("pending", entry.pending)
        .put("digestedAt", entry.digestedAt)

    /** Throws [JSONException] on anything that is not a day of this format. */
    private fun decode(text: String): List<Entry> = try {
        val root = JSONObject(text)
        if (root.getInt("v") != FORMAT) throw JSONException("format")
        root.getJSONArray("entries").objects().map { json ->
            Entry(
                id = json.getString("id"),
                key = json.getString("key"),
                packageName = json.getString("p"),
                postedAt = json.getLong("at"),
            ).apply {
                channelId = json.textOrNull("channel")
                channelName = json.textOrNull("name")
                parentChannelId = json.textOrNull("parent")
                conversationId = json.textOrNull("conversation")
                conversation = json.optBoolean("talk")
                category = json.textOrNull("category")
                title = json.textOrNull("title")
                val array = json.getJSONArray("lines")
                lines = (0 until array.length()).map { array.getString(it) }
                outcome = json.textOrNull("outcome")?.let { Outcome.valueOf(it) }
                reason = Reason.valueOf(json.getString("reason"))
                onScreen = json.getBoolean("onScreen")
                removedAt = json.getLong("removedAt")
                withdrawn = json.getBoolean("withdrawn")
                opened = json.getBoolean("opened")
                // Absent in a day written before the mark existed.
                taskMade = json.optBoolean("taskMade")
                pending = json.getBoolean("pending")
                digestedAt = json.getLong("digestedAt")
                bytes = encodedBytes(this)
            }
        }
    } catch (_: IllegalArgumentException) {
        throw JSONException("entry")
    }

    private fun JSONObject.textOrNull(name: String): String? = if (isNull(name)) null else getString(name)

    private companion object {
        const val FORMAT = 1
        const val DAY_MILLIS = 86_400_000L
        const val DAY = "day_"
        const val STATE = "history_state"
        const val SALT_BYTES = 32
        val DAY_FILE = Regex("day_(\\d+)\\.(bin|tmp)")
    }
}

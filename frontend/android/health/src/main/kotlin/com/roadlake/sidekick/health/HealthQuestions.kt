package com.roadlake.sidekick.health

import com.roadlake.sidekick.today.TextStore
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.util.TimeZone

enum class QuestionSlot(val wire: String) {
    MORNING("morning"),
    MIDDAY("midday"),
    EVENING("evening"),
    ;

    companion object {
        fun of(wire: String?): QuestionSlot? = entries.firstOrNull { it.wire == wire }
    }
}

/**
 * The question of one slot and the hours it may be asked in. Its wording is data that the screens pass on, with the
 * question's [instrument] and [version] so that an answer says which wording it answers. Of a pair only the first
 * question's text is here: the notification shows that and nothing else.
 */
data class HealthQuestion(
    val slot: QuestionSlot,
    val instrument: String,
    val version: Int,
    /** Minutes after midnight in the owner's zone: asked from here, and never shown from [until] on. */
    val from: Int,
    val until: Int,
    /** 1: every day; 7: once a week. */
    val everyDays: Int,
    val textSv: String,
    val textEn: String,
) {
    fun text(locale: String): String = if (locale == "en") textEn else textSv

    val valid: Boolean
        get() = INSTRUMENT.matches(instrument) && version >= 1 && from >= 0 && until in from + 1..MINUTES_PER_DAY &&
            everyDays in 1..MAX_EVERY_DAYS && listOf(textSv, textEn).all { it.isNotBlank() && it.length <= MAX_TEXT }

    private companion object {
        val INSTRUMENT = Regex("[a-z][a-z0-9_]{0,23}")
        const val MINUTES_PER_DAY = 24 * 60
        const val MAX_EVERY_DAYS = 30
        const val MAX_TEXT = 200
    }
}

/** How much is asked: silence lowers it, an answer or the owner restores it. */
enum class AskingMode(val wire: String) {
    ALL("all"),

    /** Only the last slot of the day, the evening. */
    EVENING_ONLY("evening_only"),
    PAUSED("paused"),
}

/** A question to show now: for [day], gone at [until] (epoch millis). */
data class DueQuestion(val question: HealthQuestion, val day: String, val until: Long)

/**
 * The owner's questions and when each is next to be asked. A question is shown only inside its own hours, is gone after
 * [LIFETIME_MILLIS] at most, is never shown twice and is never called missed. After [QUIET_DAYS] days on which it was
 * asked and nothing answered, only the last slot of the day is asked; after [PAUSE_DAYS] more, nothing until the owner
 * turns it on again. Holds no answer.
 */
class HealthQuestionBook(private val store: TextStore) {
    private data class Book(
        val questions: List<HealthQuestion> = emptyList(),
        /** `day|slot` that is not asked again. */
        val done: Set<String> = emptySet(),
        /** Days with a shown question and no answer, since the last answer. */
        val silent: Set<String> = emptySet(),
        val answered: String = "",
    )

    @Synchronized
    fun all(): List<HealthQuestion> = load().questions

    /**
     * Replaces every question; an empty list turns asking off. At most one per slot. Turning it on again starts the
     * count of silent days over; new wording or new hours do not.
     */
    @Synchronized
    fun replace(questions: List<HealthQuestion>) {
        if (questions.any { !it.valid } || questions.map { it.slot }.toSet().size != questions.size) {
            throw HealthException("bad_request")
        }
        val before = load()
        val silent = if (before.questions.isEmpty()) emptySet() else before.silent
        save(before.copy(questions = questions.sortedBy { it.slot }, silent = silent))
    }

    /** The owner asks to be asked again. */
    @Synchronized
    fun resume() = save(load().copy(silent = emptySet()))

    /** The question of that day's slot was shown. */
    @Synchronized
    fun shown(day: String, slot: QuestionSlot) {
        val book = load()
        val silent = if (day > book.answered) book.silent + day else book.silent
        save(book.done(day, slot).copy(silent = silent))
    }

    /** Answered in the app: not asked again, and the silence is over. */
    @Synchronized
    fun answered(day: String, slot: QuestionSlot?) {
        val book = load()
        val done = if (slot == null) book else book.done(day, slot)
        save(done.copy(silent = emptySet(), answered = maxOf(day, book.answered)))
    }

    /** Skipped in the app: not asked again, and no answer. */
    @Synchronized
    fun skipped(day: String, slot: QuestionSlot) = save(load().done(day, slot))

    @Synchronized
    fun mode(now: Long, zone: TimeZone): AskingMode = mode(load(), Days.of(now, zone))

    /** The question of [slot] that is to be shown at [now], or null. */
    @Synchronized
    fun due(slot: QuestionSlot, now: Long, zone: TimeZone): DueQuestion? {
        val book = load()
        val question = book.questions.firstOrNull { it.slot == slot } ?: return null
        val today = Days.of(now, zone)
        val asked = when (mode(book, today)) {
            AskingMode.ALL -> true
            AskingMode.EVENING_ONLY -> question == book.questions.maxBy { it.from }
            AskingMode.PAUSED -> false
        }
        if (!asked || !asks(book, question, today)) return null
        val until = at(today, question.until, zone)
        if (now < at(today, question.from, zone) || now >= until) return null
        return DueQuestion(question, today, minOf(until, now + LIFETIME_MILLIS))
    }

    /** When [slot] is next to be asked, after [now]; null when it has no question or asking is paused. */
    @Synchronized
    fun next(slot: QuestionSlot, now: Long, zone: TimeZone): Long? {
        val book = load()
        val question = book.questions.firstOrNull { it.slot == slot } ?: return null
        val today = Days.of(now, zone)
        if (mode(book, today) == AskingMode.PAUSED) return null
        return (0..2 * question.everyDays + 1).asSequence()
            .map { Days.plus(today, it) }
            .filter { asks(book, question, it) }
            .map { at(it, question.from, zone) }
            .firstOrNull { it > now }
    }

    @Synchronized
    @Throws(IOException::class)
    fun erase() = store.erase()

    private fun mode(book: Book, today: String): AskingMode {
        val silent = book.silent.count { it < today }
        return when {
            silent >= QUIET_DAYS + PAUSE_DAYS -> AskingMode.PAUSED
            silent >= QUIET_DAYS -> AskingMode.EVENING_ONLY
            else -> AskingMode.ALL
        }
    }

    private fun asks(book: Book, question: HealthQuestion, day: String) =
        Math.floorMod(Days.number(day), question.everyDays.toLong()) == 0L && "$day|${question.slot.wire}" !in book.done

    private fun at(day: String, minutes: Int, zone: TimeZone) = Days.at(day, zone, minutes / 60, minutes % 60)

    private fun Book.done(day: String, slot: QuestionSlot) = copy(done = (done + "$day|${slot.wire}").sorted().takeLast(REMEMBERED).toSet())

    private fun load(): Book = try {
        store.read()?.takeIf { it.isNotEmpty() }?.let { decode(JSONObject(it)) } ?: Book()
    } catch (_: JSONException) {
        Book()
    } catch (_: IOException) {
        throw HealthException("health_failed")
    }

    private fun save(book: Book) = try {
        val json = JSONObject()
            .put("questions", JSONArray(book.questions.map(::encode)))
            .put("done", JSONArray(book.done.toList()))
            .put("silent", JSONArray(book.silent.toList()))
            .put("answered", book.answered)
        store.write(json.toString())
    } catch (_: IOException) {
        throw HealthException("health_failed")
    }

    private fun decode(json: JSONObject): Book {
        val questions = json.getJSONArray("questions")
        val done = json.getJSONArray("done")
        val silent = json.getJSONArray("silent")
        return Book(
            (0 until questions.length()).mapNotNull { questionOf(questions.getJSONObject(it)) },
            (0 until done.length()).map(done::getString).toSet(),
            (0 until silent.length()).map(silent::getString).toSet(),
            json.getString("answered"),
        )
    }

    companion object {
        const val LIFETIME_MILLIS = 3 * 3_600_000L
        const val QUIET_DAYS = 3
        const val PAUSE_DAYS = 7
        private const val REMEMBERED = 30

        /** The same shape as the page uses (`HealthQuestion` in health-native.ts). */
        fun encode(question: HealthQuestion): JSONObject = JSONObject()
            .put("slot", question.slot.wire)
            .put("instrument", question.instrument)
            .put("version", question.version)
            .put("from", question.from)
            .put("until", question.until)
            .put("everyDays", question.everyDays)
            .put("text", JSONObject().put("sv", question.textSv).put("en", question.textEn))

        /** Null when a part is missing or of the wrong kind. */
        fun questionOf(json: JSONObject): HealthQuestion? {
            val slot = QuestionSlot.of(json.optString("slot")) ?: return null
            val text = json.optJSONObject("text") ?: return null
            return HealthQuestion(
                slot,
                json.optString("instrument"),
                json.optInt("version"),
                json.optInt("from", -1),
                json.optInt("until", -1),
                json.optInt("everyDays"),
                text.optString("sv"),
                text.optString("en"),
            ).takeIf { it.valid }
        }
    }
}

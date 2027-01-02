package com.roadlake.sidekick.attention

import android.service.notification.NotificationListenerService
import java.util.TimeZone
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

internal const val RETENTION_MILLIS = 30 * 86_400_000L
internal const val SNOOZE_MILLIS = 15 * 60_000L

/** The most a screen is given at once. */
internal const val MAX_LISTED = 200

private const val MAX_TITLE = 200
private const val MAX_TEXT = 1_000

/** The same text posted again this soon after it left the screen is the same event. */
private const val REPEAT_MILLIS = 12 * 3_600_000L
private val TIME_BOUND_CATEGORIES = setOf("event", "reminder")

/** Why a notification left the screen, as far as the history cares. */
internal enum class Removal {
    /** The source app took it back, or let it time out. */
    WITHDRAWN,
    OPENED,

    /** It comes back. */
    SNOOZED,
    DISMISSED,
    ;

    companion object {
        @Suppress("InlinedApi") // constants; an older Android never sends the newer ones
        fun of(reason: Int): Removal = when (reason) {
            NotificationListenerService.REASON_APP_CANCEL,
            NotificationListenerService.REASON_APP_CANCEL_ALL,
            NotificationListenerService.REASON_TIMEOUT,
            -> WITHDRAWN

            NotificationListenerService.REASON_CLICK -> OPENED

            NotificationListenerService.REASON_SNOOZED -> SNOOZED

            else -> DISMISSED
        }
    }
}

/**
 * The history and the digest over it (ADR-017 sections 2, 3 and 5), without Android. It only reads notifications: the
 * original always stays. A protected notification is never stored, and any doubt counts as protected: without readable
 * rules nothing is stored either, since the owner's own protected list is among them. [changed] says that the digest may
 * be due at another time or hold something else.
 */
internal class HistoryController(
    private val store: HistoryStore,
    private val preferences: HistorySettings,
    private val counting: AttentionSettings,
    private val protection: Protection,
    private val rules: () -> RuleSet?,
    private val zone: () -> TimeZone,
    private val clock: () -> Long,
    private val changed: () -> Unit,
) {
    /** The version of the rules that the stored entries were last checked against. */
    private var checkedRules: Long? = null

    /** The stored text is checked once in each process: a release may have new patterns and a longer list. */
    private var textChecked = false

    private var mac: Pair<String, Mac>? = null

    // The consent.

    val on: Boolean get() = preferences.on

    /** False when nothing was turned on: also while the rules cannot be read, and when they are found lost now. */
    @Synchronized
    fun turnOn(): Boolean {
        if (preferences.on) return true
        val told = preferences.rulesLost
        if (rules() == null || preferences.rulesLost != told) return false
        if (!erase()) return false
        preferences.since = clock()
        preferences.accessLost = false
        preferences.slotsFrom = clock()
        preferences.doneSlot = 0
        if (!preferences.turn(true)) {
            // commit() leaves what it could not write in memory.
            preferences.turn(false)
            return false
        }
        // The consent is given beside the word that the rules were lost.
        preferences.rulesLostSeen()
        changed()
        return true
    }

    /** The consent goes first, so that a deletion cut short is finished later and nothing new is stored meanwhile. */
    @Synchronized
    fun turnOff(): Boolean {
        val off = preferences.turn(false)
        val erased = erase()
        changed()
        return off && erased
    }

    /** Everything that was collected; the consent stays. */
    @Synchronized
    fun delete(): Boolean {
        preferences.since = clock()
        val erased = erase()
        changed()
        return erased
    }

    private fun erase(): Boolean {
        preferences.eraseDue = true
        preferences.snoozedUntil = 0
        checkedRules = null
        textChecked = false
        if (!store.erase()) return false
        preferences.eraseDue = false
        return true
    }

    // What the listener reports.

    @Synchronized
    fun posted(notification: Observed) {
        if (notification.otherProfile || notification.packageName.startsWith(OWN_PACKAGE)) return
        preferences.lastEventAt = clock()
        if (counting.paused || !ready()) return
        record(notification)
    }

    /** What is on screen at a connection. What is no longer there left while the listener was away. */
    @Synchronized
    fun connected(active: List<Observed>) {
        if (counting.paused || !ready()) return
        if (preferences.accessLost) {
            preferences.since = clock()
            preferences.accessLost = false
        }
        active.filterNot { it.otherProfile || it.packageName.startsWith(OWN_PACKAGE) }.forEach { record(it) }
        val present = active.mapTo(HashSet()) { hash(it.key) }
        store.entries().filter { it.onScreen && it.key !in present }.forEach { entry ->
            store.mark(entry) {
                onScreen = false
                removedAt = clock()
            }
        }
        store.flush()
        changed()
    }

    @Synchronized
    fun removed(key: String, removal: Removal) {
        if (removal == Removal.SNOOZED || !ready()) return
        val entry = latest(hash(key))?.takeIf { it.onScreen } ?: return
        store.mark(entry) {
            onScreen = false
            removedAt = clock()
            if (removal == Removal.WITHDRAWN) withdrawn = true
            if (removal == Removal.OPENED) {
                opened = true
                pending = false
            }
        }
        if (removal == Removal.WITHDRAWN || removal == Removal.OPENED) {
            store.flush()
            if (inLatestDigest(entry)) changed()
        }
    }

    /**
     * The owner changed the rules to [set]: what it protects is deleted now, so that a protection that is taken back right
     * after has still deleted what was stored.
     */
    @Synchronized
    fun rulesChanged(set: RuleSet) {
        if (!ready()) return
        if (store.remove { protectedByOwner(subjectOf(it), it.conversation, set.rules) } > 0) store.flush()
        checkedRules = null
        changed()
    }

    @Synchronized
    fun disconnected(granted: Boolean) {
        if (!granted && preferences.on) preferences.accessLost = true
        store.flush()
    }

    @Synchronized
    fun flush() {
        store.flush()
    }

    /** Finishes a deletion and lets what has expired go, for when nothing else would. */
    @Synchronized
    fun tidy() {
        if (ready()) store.flush()
        changed()
    }

    // The digest.

    /**
     * Posts the digest that is due in the [owner]'s zone, if any, through [show] with its time and the number of
     * notifications in it, never zero. They count as delivered only after [show] has said that it posted: a process that dies in between posts the
     * same time again. When [show] could not post, they wait for the next time.
     */
    @Synchronized
    fun runDigest(owner: TimeZone, show: (slot: Long, count: Int) -> Boolean) {
        if (!ready() || !store.flush() || counting.paused) return
        val slot = dueSlot(owner) ?: return
        val digestable = digestable() ?: return
        var items = digestable.filter { it.pending }
        if (items.isEmpty()) {
            preferences.doneSlot = slot.ordinal
            return
        }
        // A snoozed digest has not been seen: it is part of this one.
        if (preferences.snoozedUntil != 0L) items = (shown(digestable) + items).distinct()
        if (!show(slot.ordinal, items.size)) {
            preferences.doneSlot = slot.ordinal
            return
        }
        val now = clock()
        items.forEach { entry ->
            store.mark(entry) {
                digestedAt = now
                pending = false
            }
        }
        if (!store.flush()) return
        preferences.lastDigestAt = now
        preferences.doneSlot = slot.ordinal
        preferences.snoozedUntil = 0
    }

    /** Puts the digest off for [SNOOZE_MILLIS]; the caller takes its notification down. */
    @Synchronized
    fun snooze() {
        if (!preferences.on) return
        preferences.snoozedUntil = clock() + SNOOZE_MILLIS
        changed()
    }

    /** Posts a snoozed digest again, with what is still in it. */
    @Synchronized
    fun runSnoozeReturn(show: (slot: Long, count: Int) -> Boolean) {
        val until = snoozeEndsAt() ?: return
        // Stopped collecting: the snooze is over, or the phone would be woken for it again and again.
        if (counting.paused) {
            preferences.snoozedUntil = 0
            return
        }
        if (clock() < until || !ready()) return
        val count = digestable()?.let { shown(it).size } ?: return
        // The snooze is over also when Android would not show it: it stays in the review.
        if (count > 0) show(preferences.doneSlot, count)
        preferences.snoozedUntil = 0
    }

    /** When a snoozed digest is to come back, or null. A clock that moved back does not put it off further. */
    @Synchronized
    fun snoozeEndsAt(): Long? {
        val until = preferences.snoozedUntil.takeIf { preferences.on && it != 0L } ?: return null
        return if (until > clock() + SNOOZE_MILLIS) clock() else until
    }

    /** How many the posted digest holds now, or null when that cannot be told. */
    @Synchronized
    fun shownCount(): Int? {
        if (!preferences.on) return 0
        if (!ready()) return null
        return digestable()?.let { shown(it).size }
    }

    /** When the digest next wants to run: now for one that is due. Null while the history is off. */
    @Synchronized
    fun nextRunAt(owner: TimeZone): Long? {
        if (!preferences.on) return null
        return if (dueSlot(owner) != null) clock() else nextSlot(preferences.times, clock(), owner).at
    }

    /** The time after the present one, for the run that has just dealt with what was due. */
    @Synchronized
    fun nextTimeAt(owner: TimeZone): Long? = if (preferences.on) nextSlot(preferences.times, clock(), owner).at else null

    /** False when they could not be written: then nothing has changed. */
    @Synchronized
    fun setTimes(times: DigestTimes): Boolean {
        if (times == preferences.times) return true
        if (!preferences.choose(times)) return false
        preferences.slotsFrom = clock()
        preferences.doneSlot = 0
        changed()
        return true
    }

    val times: DigestTimes get() = preferences.times

    // What a screen reads.

    @Synchronized
    fun state(): HistoryState = when {
        ready() -> HistoryState.ON
        !preferences.on -> HistoryState.OFF
        else -> HistoryState.UNAVAILABLE
    }

    @Synchronized
    fun waiting(): Int = if (ready()) digestable()?.count { it.pending } ?: 0 else 0

    val full: Boolean get() = store.full

    val writeFailed: Boolean get() = store.writeFailed

    val lastDigestAt: Long get() = preferences.lastDigestAt

    val lastEventAt: Long get() = preferences.lastEventAt

    /** What was collected for a digest, grouped by source, newest first. Null when it cannot be read. */
    @Synchronized
    fun digest(): List<DigestGroup>? {
        if (!preferences.on) return emptyList()
        if (!ready()) return null
        val items = digestable() ?: return null
        return grouped(items.sortedByDescending { it.postedAt }.take(MAX_LISTED))
    }

    /**
     * One entry of [digest], as a group of its own, for making a task of it: empty once it is no longer in the list
     * (expired, deleted, withdrawn or protected), and null when that cannot be told. Reading it changes nothing about it.
     */
    @Synchronized
    fun entry(id: String): List<DigestGroup>? {
        if (!preferences.on) return emptyList()
        if (!ready()) return null
        val items = digestable() ?: return null
        return grouped(items.filter { it.id == id })
    }

    /**
     * Notes that the owner saved a task from the entry as it was read, by its [revision]. False, and no mark, when it is
     * no longer there or says something else by now; false too when the mark could not be written.
     */
    @Synchronized
    fun noteTaskMade(id: String, revision: String): Boolean {
        if (!ready()) return false
        val entry = store.entries().firstOrNull { it.id == id && revisionOf(it) == revision } ?: return false
        store.mark(entry) { taskMade = true }
        return store.flush()
    }

    /** The app of an entry that is still kept, for opening it; null once it has expired or been deleted. */
    @Synchronized
    fun appOf(id: String): String? = if (ready()) store.entries().firstOrNull { it.id == id }?.packageName else null

    // The inside.

    private fun grouped(entries: List<Entry>): List<DigestGroup> = entries
        .groupBy { it.packageName to it.channelId }
        .map { (source, group) ->
            DigestGroup(
                packageName = source.first,
                channelId = source.second,
                channelName = group.first().channelName,
                items = group.map { item(it) },
            )
        }

    private fun item(entry: Entry) = with(entry) {
        DigestItem(id, postedAt, title, lines, pending, onScreen, taskMade, revisionOf(this))
    }

    /** Of the words alone; only after the store is open. */
    private fun revisionOf(entry: Entry): String = hash((listOf(entry.title.orEmpty()) + entry.lines).joinToString("\u0000"))

    /** False while the history is off or cannot be read. Finishes a deletion and drops what may no longer be kept. */
    private fun ready(): Boolean {
        if (preferences.eraseDue || (!preferences.on && store.exists())) {
            if (!erase()) return false
        }
        if (!preferences.on || !store.open(clock() - RETENTION_MILLIS)) return false
        sweep()
        // The rules were found lost: the consent is gone, and what it kept goes now.
        if (!preferences.on) {
            erase()
            changed()
            return false
        }
        return true
    }

    /** Null when they cannot be read, or were just found lost: that takes the consent back. */
    private fun ownRules(): RuleSet? = rules()?.takeIf { preferences.on }

    /**
     * Expired entries, and what is protected by now: by a rule added later, or by a newer check. An expired entry is gone
     * from memory at once and from its file with the next write; a day with nothing left, and anything protected, is
     * written at once.
     */
    private fun sweep() {
        val now = clock()
        var shownGone = false
        fun removing(predicate: (Entry) -> Boolean) = store.remove { entry ->
            predicate(entry).also { if (it && inLatestDigest(entry)) shownGone = true }
        }
        removing { it.postedAt <= now - RETENTION_MILLIS }
        var protected = 0
        val current = ownRules()
        if (current != null && current.version != checkedRules) {
            protected += removing { protectedByOwner(subjectOf(it), it.conversation, current.rules) }
            checkedRules = current.version
        }
        if (!textChecked) {
            protected += removing {
                protection.protectsApp(it.packageName) || ProtectedText.matches((listOfNotNull(it.title) + it.lines).joinToString("\n"))
            }
            textChecked = true
        }
        if (protected > 0 || store.emptied()) store.flush()
        if (shownGone) changed()
    }

    /** Whether the digest that was posted last may hold it, so that its number can change. */
    private fun inLatestDigest(entry: Entry): Boolean = entry.digestedAt != 0L && entry.digestedAt >= preferences.lastDigestAt

    private fun record(notification: Observed) {
        val now = clock()
        // Without the rules it cannot be told what the owner protected.
        val set = ownRules() ?: return
        val key = hash(notification.key)
        val current = latest(key)
        val check = protection.check(notification)
        val subject = subjectOf(notification)
        if (check !is Check.Clear || protectedByOwner(subject, notification.conversation, set.rules)) {
            // An earlier notification that had the same key and has left is another one, and stays.
            if (current != null && current.onScreen && store.remove { it === current } > 0) {
                store.flush()
                if (inLatestDigest(current)) changed()
            }
            return
        }
        // A summary sums up messages that may themselves be protected.
        if (notification.groupSummary) return
        val text = check.text
        // A conversation carries earlier messages too: only those written since the history began are kept.
        val from = maxOf(preferences.since, counting.resumedAt, now - RETENTION_MILLIS)
        val messages = text.messages?.filter { it.at >= from }
        if (messages != null && messages.isEmpty()) return
        val said = messages?.mapNotNull { it.line } ?: text.lines.ifEmpty { text.body }
        val decision = decide(subject, set.rules, set.paused)
        val title = keptTitle(text)
        val lines = keptLines(said, title)
        val source = Source(notification)
        if (current != null && sameEvent(current, title, lines, now)) {
            update(current, source, decision, title, lines)
        } else if (notification.postedAt >= maxOf(preferences.since, counting.resumedAt) &&
            notification.postedAt > now - RETENTION_MILLIS
        ) {
            val entry = Entry(hash("$key|${notification.postedAt}"), key, notification.packageName, notification.postedAt).apply {
                source.applyTo(this)
                this.title = title
                this.lines = lines
                outcome = decision.outcome
                reason = decision.reason
                pending = decision.outcome == Outcome.DIGEST
            }
            store.add(epochDay(entry.postedAt, zone()), entry)
        }
    }

    private fun sameEvent(entry: Entry, title: String?, lines: List<String>, now: Long): Boolean =
        entry.onScreen || (entry.title == title && entry.lines == lines && now - entry.removedAt < REPEAT_MILLIS)

    /**
     * An update or a repeated delivery. Only a changed text makes a delivered entry wait for a digest again. Source and
     * text are taken together; when a full store has no room for them, the entry stays as it was and what was decided for
     * the new ones is not applied to it.
     */
    private fun update(entry: Entry, source: Source, decision: Decision, newTitle: String?, newLines: List<String>) {
        val textChanged = entry.title != newTitle || entry.lines != newLines
        val contentChanged = textChanged || !source.isOf(entry)
        val cameBack = entry.withdrawn
        if (!contentChanged && entry.onScreen && !cameBack && entry.outcome == decision.outcome) return
        val replaced = !contentChanged ||
            store.replace(entry) {
                source.applyTo(this)
                title = newTitle
                lines = newLines
            }
        store.mark(entry) {
            onScreen = true
            withdrawn = false
            if (replaced) {
                val collectedNow = decision.outcome == Outcome.DIGEST && outcome != Outcome.DIGEST && digestedAt == 0L
                outcome = decision.outcome
                reason = decision.reason
                if (textChanged) {
                    opened = false
                    taskMade = false
                }
                if (decision.outcome != Outcome.DIGEST) {
                    pending = false
                } else if (textChanged || collectedNow) {
                    pending = true
                }
            }
        }
        if (cameBack && inLatestDigest(entry)) changed()
    }

    /** What the digest may hold: collected by a rule then, and still by one now. Null when the rules cannot be read. */
    private fun digestable(): List<Entry>? {
        val set = ownRules() ?: return null
        return store.entries().filter {
            it.outcome == Outcome.DIGEST && !it.withdrawn && !it.opened &&
                decide(subjectOf(it), set.rules, set.paused).outcome == Outcome.DIGEST
        }
    }

    /** Those of [digestable] that the latest digest held. */
    private fun shown(digestable: List<Entry>): List<Entry> {
        val latest = maxOf(preferences.lastDigestAt, store.entries().maxOfOrNull { it.digestedAt } ?: 0)
        return if (latest == 0L) emptyList() else digestable.filter { it.digestedAt == latest }
    }

    private fun dueSlot(owner: TimeZone): Slot? {
        val slot = latestSlot(preferences.times, clock(), owner)
        if (slot.at < preferences.slotsFrom) return null
        // A time more than a day ahead of the clock comes from a clock that has since moved back.
        return slot.takeUnless { preferences.doneSlot in slot.ordinal..slot.ordinal + 2 }
    }

    private fun latest(key: String): Entry? = store.entries().lastOrNull { it.key == key }

    private fun hash(value: String): String {
        val salt = store.salt
        val current = mac?.takeIf { it.first == salt }?.second
            ?: Mac.getInstance(HMAC).apply { init(SecretKeySpec(salt.toByteArray(Charsets.UTF_8), HMAC)) }.also { mac = salt to it }
        return current.doFinal(value.toByteArray(Charsets.UTF_8)).take(HASH_BYTES).joinToString("") { "%02x".format(it) }
    }

    private fun protectedByOwner(subject: Subject, conversation: Boolean, rules: List<Rule>): Boolean {
        val decision = decide(subject, rules)
        if (decision.outcome == Outcome.PROTECT) return true
        // A channel that cannot be read may be the one the owner protected.
        if (subject.channelId == null && decision.reason == Reason.CHANNEL_UNKNOWN) return true
        // So may a conversation without an id.
        return conversation && subject.conversationId == null &&
            rules.any {
                it.outcome == RuleOutcome.PROTECT && it.selector is Selector.Conversation &&
                    it.selector.packageName == subject.packageName
            }
    }

    private fun subjectOf(notification: Observed) = Subject(
        packageName = notification.packageName,
        channelId = notification.channelId,
        conversationId = notification.conversationId,
        parentChannelId = notification.parentChannelId,
        priority = notification.important,
        timeBound = notification.category in TIME_BOUND_CATEGORIES,
    )

    private fun subjectOf(entry: Entry) = Subject(
        packageName = entry.packageName,
        channelId = entry.channelId,
        conversationId = entry.conversationId,
        parentChannelId = entry.parentChannelId,
        timeBound = entry.category in TIME_BOUND_CATEGORIES,
    )

    private fun keptTitle(text: NotificationText): String? = (text.title ?: text.names.firstOrNull())?.cut(MAX_TITLE)

    /** The newest lines that fit, within [MAX_TEXT] characters with the title. */
    private fun keptLines(said: List<String>, title: String?): List<String> {
        var room = MAX_TEXT - (title?.length ?: 0)
        val kept = ArrayDeque<String>()
        for (line in said.asReversed()) {
            if (room <= 0) break
            val part = line.cut(room)
            kept.addFirst(part)
            room -= part.length
        }
        return kept.toList()
    }

    /** At most [length] characters, never half of a pair. */
    private fun String.cut(length: Int): String = when {
        this.length <= length -> this
        length > 0 && this[length - 1].isHighSurrogate() -> substring(0, length - 1)
        else -> substring(0, length)
    }

    /** Where a notification came from, as an entry keeps it. */
    private class Source(notification: Observed) {
        private val channelId = notification.channelId?.take(MAX_CHANNEL_ID)
        private val channelName = notification.channelName?.take(MAX_CHANNEL_ID)
        private val parentChannelId = notification.parentChannelId?.take(MAX_CHANNEL_ID)
        private val conversationId = notification.conversationId?.take(MAX_CHANNEL_ID)
        private val conversation = notification.conversation
        private val category = notification.category?.take(MAX_CHANNEL_ID)

        fun isOf(entry: Entry): Boolean = entry.channelId == channelId && entry.channelName == channelName &&
            entry.parentChannelId == parentChannelId && entry.conversationId == conversationId &&
            entry.conversation == conversation && entry.category == category

        fun applyTo(entry: Entry) {
            entry.channelId = channelId
            entry.channelName = channelName
            entry.parentChannelId = parentChannelId
            entry.conversationId = conversationId
            entry.conversation = conversation
            entry.category = category
        }
    }

    private companion object {
        const val HMAC = "HmacSHA256"
        const val HASH_BYTES = 16
    }
}

package com.roadlake.sidekick.attention

import java.security.SecureRandom
import java.util.TimeZone

/** The owner's "stop collecting", kept apart from the counts so that it holds even when they cannot be read. */
interface AttentionSettings {
    var paused: Boolean

    /** When the owner last started again (epoch millis), 0 before that: nothing older is counted afterwards. */
    var resumedAt: Long
}

/** A full store counts nothing new and says so (ADR-017 section 2). */
object Bounds {
    const val SOURCES = 1_000
    const val ROWS = 20_000
    const val ACTIVE = 2_000
    const val GAPS = 100
    const val PERSONAL_CHANNELS = 2_000
    const val REPORTED_SOURCES = 40
    const val RULES = 500

    /** The changes of the rules that can be undone. */
    const val RULE_CHANGES = 100

    /** The channels opened in Android's settings that are remembered. */
    const val OPENED = 200
}

data class SourceRef(val packageName: String, val channelId: String?)

/**
 * The life of the counting, without Android: the listener reports what happens, the app asks for the report. Changes are
 * held in memory until [flush]. While the counts cannot be read, nothing is counted and nothing is overwritten.
 */
class AttentionController(
    private val store: AttentionStore,
    private val settings: AttentionSettings,
    private val protection: Protection,
    private val zone: () -> TimeZone,
    private val clock: () -> Long,
    private val log: (AttentionEvent) -> Unit,
) {
    private var loaded: Ledger? = null
    private var dirty = false
    private var writeFailed = false
    private var listening = false

    /** The listener is there, with what is on screen now. */
    @Synchronized
    fun connected(active: List<Observed>) {
        if (settings.paused) return
        listening = true
        change { it.connected(active, clock(), settings.resumedAt) }
        flush()
    }

    @Synchronized
    fun posted(notification: Observed) {
        if (!settings.paused) change { it.posted(notification, clock()) }
    }

    /** Android's ranking: when each notification on screen last made a sound or vibrated. */
    @Synchronized
    fun ranked(alerts: Map<String, Long>) {
        if (!settings.paused) changeIf { it.ranked(alerts, clock()) }
    }

    @Synchronized
    fun removed(key: String, clicked: Boolean) {
        if (!settings.paused) changeIf { it.removed(key, clicked, clock()) }
    }

    @Synchronized
    fun disconnected(granted: Boolean) {
        listening = false
        val reason = when {
            settings.paused -> GapReason.PAUSED
            !granted -> GapReason.ACCESS_OFF
            else -> GapReason.DISCONNECTED
        }
        change { it.disconnected(reason, clock()) }
        flush()
    }

    /** A sign of life: what a gap after a sudden death is measured from. */
    @Synchronized
    fun alive() {
        change { it.alive(clock()) }
        flush()
    }

    @Synchronized
    fun stop() {
        settings.paused = true
        change { it.paused(clock()) }
        flush()
    }

    @Synchronized
    fun start() {
        if (settings.paused) settings.resumedAt = clock()
        settings.paused = false
    }

    /** Counts, coverage and the key. The owner's stop stays as it is. */
    @Synchronized
    fun deleteAll(): Boolean {
        if (!store.erase()) return false
        loaded = null
        dirty = false
        writeFailed = false
        return true
    }

    @Synchronized
    fun flush() {
        val ledger = loaded ?: return
        if (!dirty) return
        if (store.save(ledger.state)) {
            dirty = false
            writeFailed = false
        } else {
            writeFailed = true
            log(AttentionEvent.STORE_WRITE_FAILED)
        }
    }

    /** Reads the counts, which takes away names that are no longer kept: for when nothing else would read them. */
    @Synchronized
    fun tidy() {
        ledger()
    }

    @Synchronized
    fun status(granted: Boolean): Status {
        noteAccess(granted)
        val ledger = ledger()
        return when {
            !granted -> if (ledger?.state?.since != null) Status.ACCESS_REVOKED else Status.ACCESS_MISSING
            settings.paused -> Status.PAUSED
            ledger?.live == true -> Status.COLLECTING
            else -> Status.CONNECTING
        }
    }

    @Synchronized
    fun report(granted: Boolean, smsPackage: String?): Report {
        noteAccess(granted)
        val ledger = ledger() ?: return Report(storeProblem = true)
        return ledger.report(clock(), zone(), smsPackage).copy(storeProblem = writeFailed)
    }

    /** The app and channel behind a [SourceReport.id], for the link to their Android settings. */
    @Synchronized
    fun sourceOf(id: String): SourceRef? {
        val ledger = ledger() ?: return null
        return ledger.state.sources.keys
            .firstOrNull { ledger.hash("source|${it.packageName}|${it.channelId}") == id }
            ?.let { SourceRef(it.packageName, it.channelId) }
    }

    /**
     * Every channel of the app that the counts know, by id, with its name if it has one: also the ones that were left out
     * of the report or have been quiet for a week. Null when the counts cannot be read.
     */
    @Synchronized
    fun channelsOf(packageName: String): Map<String, String?>? = ledger()?.state?.sources?.entries
        ?.mapNotNull { (key, info) -> key.channelId?.takeIf { key.packageName == packageName }?.let { it to info.channelName } }
        ?.toMap()

    /** What [rule] would have done to the last week, beside the other [rules]. Null when the counts cannot be read. */
    @Synchronized
    fun preview(rule: Rule, rules: List<Rule>): Preview? =
        ledger()?.preview(rule, rules, protection.protectsApp(rule.selector.packageName), clock(), zone())

    private fun noteAccess(granted: Boolean) {
        if (granted) return
        val state = ledger()?.state ?: return
        val before = state.openGap
        change { it.accessOff() }
        if (state.openGap != before) flush()
    }

    private inline fun change(action: (Ledger) -> Unit) = changeIf {
        action(it)
        true
    }

    private inline fun changeIf(action: (Ledger) -> Boolean) {
        val ledger = ledger() ?: return
        if (action(ledger)) dirty = true
    }

    /**
     * The listener is there, but the counts could not be read when it connected: its snapshot is to be taken again, or
     * nothing is counted until Android binds anew. The time in between then shows as a gap.
     */
    val needsSnapshot: Boolean
        @Synchronized get() = listening && !settings.paused && loaded?.live != true

    /** The owner's "stop collecting". Reads no counts, so it is cheap on the main thread. */
    val paused: Boolean get() = settings.paused

    private fun ledger(): Ledger? {
        loaded?.let { return it }
        val state = when (val result = store.load()) {
            is SealedFile.Loaded.Found -> result.value

            SealedFile.Loaded.Empty -> freshState()

            SealedFile.Loaded.Lost -> freshState().also { log(AttentionEvent.STORE_LOST) }

            SealedFile.Loaded.Unavailable -> {
                log(AttentionEvent.STORE_READ_FAILED)
                return null
            }
        }
        val ledger = Ledger(state, protection, zone).also { loaded = it }
        // A name that is no longer kept leaves the file at once, also while the counting is stopped.
        if (state.cleaned) {
            dirty = true
            flush()
        }
        return ledger
    }

    private fun freshState(): LedgerState {
        val salt = ByteArray(SALT_BYTES).also { SecureRandom().nextBytes(it) }
        return LedgerState(salt.joinToString("") { "%02x".format(it) })
    }

    private companion object {
        const val SALT_BYTES = 32
    }
}

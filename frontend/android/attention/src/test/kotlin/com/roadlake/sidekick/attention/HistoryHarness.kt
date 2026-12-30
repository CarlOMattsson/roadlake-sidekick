package com.roadlake.sidekick.attention

import java.io.File
import java.util.TimeZone

internal class FakeHistorySettings : HistorySettings {
    override var on = false
    override var rulesLost = false
    var failWrites = false
    override var eraseDue = false
    override var since = 0L
    override var accessLost = false
    override var times = DigestTimes()
    override var slotsFrom = 0L
    override var doneSlot = 0L
    override var snoozedUntil = 0L
    override var lastDigestAt = 0L
    override var lastEventAt = 0L

    override fun turn(on: Boolean): Boolean = written { this.on = on }

    override fun choose(times: DigestTimes): Boolean = written { this.times = times }

    override fun loseRules(): Boolean = written {
        on = false
        eraseDue = true
        rulesLost = true
    }

    override fun rulesLostSeen(): Boolean = written { rulesLost = false }

    private fun written(change: () -> Unit): Boolean {
        if (!failWrites) change()
        return !failWrites
    }
}

/** A notification as the listener would report it; [EXAMPLE] is an app with a "collect in the digest" rule. */
internal const val EXAMPLE = "com.example.news"

internal val COLLECT = Rule(Selector.Channel(EXAMPLE, "offers"), RuleOutcome.DIGEST)

/** 2027-01-15 10:00 UTC, before both digest times. */
internal const val MORNING = NOON - 2 * HOUR

internal class HistoryHarness(val directory: File, var limits: HistoryLimits = HistoryLimits()) {
    var now = MORNING
    var rules: RuleSet? = RuleSet(version = 1, rules = listOf(COLLECT))

    /** The owner's real rule book, for a test that changes rules the way the app does; [rules] is then not read. */
    var book: RuleBook? = null
    var zone: TimeZone = UTC
    val preferences = FakeHistorySettings()
    val counting = FakeSettings()
    val logged = mutableListOf<AttentionEvent>()
    var changes = 0
    val ciphers = mutableMapOf<String, FakeCipher>()

    /** Each key deletion: the key and whether every file it was asked for was still there. */
    val keyDeletions = mutableListOf<Pair<String, List<String>>>()
    var history = newProcess()

    /** A new process over the same files, keys and preferences. */
    fun newProcess(): HistoryController {
        history = HistoryController(
            store = HistoryStore(directory, ::cipher, { logged.add(it) }, limits),
            preferences = preferences,
            counting = counting,
            protection = Protection(dialerPackage = { "com.example.dialer" }, nanoTime = { 0L }),
            rules = { book?.current() ?: rules },
            zone = { UTC },
            clock = { now },
            changed = { changes++ },
        )
        return history
    }

    private fun cipher(name: String): AttentionCipher {
        val fake = ciphers.getOrPut(name) { FakeCipher() }
        return object : AttentionCipher by fake {
            override fun erase() {
                keyDeletions.add(name to files())
                fake.erase()
            }
        }
    }

    fun files(): List<String> = directory.list().orEmpty().sorted()

    fun on(): HistoryController {
        check(history.turnOn())
        return history
    }

    fun post(key: String = "one", text: String = "Half price this week", change: Long = 0, notification: Observed? = null) {
        now += change
        history.posted(notification ?: offer(key, text))
    }

    fun offer(key: String = "one", text: String = "Half price this week", title: String = "Weekend offer") = observed(
        key = key,
        packageName = EXAMPLE,
        channelId = "offers",
        channelName = "Offers",
        postedAt = now,
        names = listOf(title),
        body = listOf(text),
    )

    /** What the digest showed: time and count, one per post. */
    val shown = mutableListOf<Pair<Long, Int>>()
    var blocked = false

    fun run() = history.runDigest(zone) { slot, count ->
        if (!blocked) shown.add(slot to count)
        !blocked
    }

    /** Runs at [hours]:[minutes] UTC of the harness's day, [days] later. */
    fun runAt(hours: Int, minutes: Int = 0, days: Int = 0) {
        now = MORNING - 10 * HOUR + days * 24 * HOUR + hours * HOUR + minutes * MINUTE
        run()
    }

    fun items() = history.digest().orEmpty().flatMap { it.items }

    /** Everything on disk, as bytes and opened. */
    fun stored(): String = directory.walk().filter { it.isFile }.joinToString("\n") { file ->
        val bytes = file.readBytes()
        String(bytes, Charsets.UTF_8) + "\n" + String(ciphers.getValue(file.name.substringBefore('.')).open(bytes)!!, Charsets.UTF_8)
    }
}

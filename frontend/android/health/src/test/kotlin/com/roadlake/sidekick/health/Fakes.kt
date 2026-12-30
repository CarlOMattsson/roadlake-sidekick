package com.roadlake.sidekick.health

import com.roadlake.sidekick.companion.PairingGeneration
import com.roadlake.sidekick.today.MemoryTextStore
import java.util.TimeZone

internal val STOCKHOLM: TimeZone = TimeZone.getTimeZone("Europe/Stockholm")

/** The instant of a local time, as `at("2026-03-10", 7, 30)`. */
internal fun at(day: String, hour: Int = 0, minute: Int = 0, zone: TimeZone = STOCKHOLM): Long = Days.at(day, zone, hour, minute)

internal const val PHONE = "com.google.android.apps.fitness"
internal const val WATCH = "com.fitbit.FitbitMobile"

/** Health Connect in memory. A sum is over the records that overlap the range; overlapping records are the test's to set. */
internal class FakeRecords : HealthRecords {
    var available = HealthAvailability.AVAILABLE
    var intensity = true
    var granted: Set<String> = HealthCategory.entries.flatMap { it.permissions(true) }.toSet()
    var failing = false
    var reads = 0

    /** By metric, the day's sum and its apps, keyed by the instant the day begins. */
    val totals = HashMap<Pair<Metric, Long>, Total>()
    val appTotals = HashMap<Triple<Metric, Long, String>, Double>()
    val sleeps = mutableListOf<SleepSession>()
    val workouts = mutableListOf<Workout>()
    val heart = mutableListOf<Sample>()
    val variability = mutableListOf<Sample>()

    fun day(metric: Metric, day: String, value: Double, vararg apps: Pair<String, Double>) {
        val from = at(day)
        totals[metric to from] = Total(value, apps.map { it.first }.toSet())
        apps.forEach { appTotals[Triple(metric, from, it.first)] = it.second }
    }

    override fun availability() = available

    override fun intensitySupported() = intensity

    override suspend fun granted() = granted

    override suspend fun total(metric: Metric, range: Range, app: String?): Total? {
        read()
        val whole = totals[metric to range.from] ?: return null
        if (app == null) return whole
        return appTotals[Triple(metric, range.from, app)]?.let { Total(it, setOf(app)) }
    }

    override suspend fun sleep(range: Range) = read().let { sleeps.filter { it.end > range.from && it.start < range.to } }

    override suspend fun workouts(range: Range) = read().let { workouts.filter { it.end > range.from && it.start < range.to } }

    override suspend fun restingHeartRate(range: Range) = read().let { heart.filter { it.at >= range.from && it.at < range.to } }

    override suspend fun heartRateVariability(range: Range) = read().let { variability.filter { it.at >= range.from && it.at < range.to } }

    private fun read() {
        reads++
        if (failing) throw IllegalStateException("no answer")
    }
}

/** The server as the controller sees it; [state] is what it answers, [offline] that nothing gets through. */
internal class FakeServer : HealthServer {
    var origin: String? = "https://one.example"
    var offline = false

    /** Uploads get through, the question which consents there are does not. */
    var noState = false
    var off = false
    var held = false
    var refusal: String? = null
    var guard = Seen("instance", 1)
    val consents = HashMap<String, RemoteConsent>()
    val uploads = mutableListOf<UploadBatch>()
    val checkIns = mutableListOf<CheckIn>()
    val withdrawn = mutableListOf<String>()
    val paused = mutableListOf<Pair<String, Boolean>>()
    val seenSent = mutableListOf<Seen?>()
    private var ids = 0

    override fun identity() = origin

    override fun state(seen: Seen?): ServerState {
        seenSent.add(seen)
        // A phone that has seen more deletions than the server knows of: the server was restored, and holds the data.
        if (seen != null && seen.instanceId == guard.instanceId && seen.sequence > guard.sequence) held = true
        val answer = when {
            offline || noState -> ServerState.Unreachable
            off -> ServerState.Off
            else -> ServerState.On(consents.toMap(), held, guard)
        }
        onState?.also { onState = null }?.invoke()
        return answer
    }

    private fun answer(done: () -> String?): ServerReply = when {
        offline -> ServerReply.Unreachable
        refusal != null -> ServerReply.Refused(refusal!!)
        else -> ServerReply.Done(done(), guard)
    }

    /** Run once the answer to a state call is taken and before it arrives: something else happening meanwhile. */
    var onState: (() -> Unit)? = null

    /** Run while a check-in is on its way. */
    var onCheckIn: (() -> Unit)? = null

    fun newConsent(purpose: String): String {
        val id = "consent-${++ids}"
        // A new id keeps the state the consent had, as after a deletion.
        consents[purpose] = RemoteConsent(id, consents[purpose]?.paused ?: false)
        return id
    }

    override fun allow(purpose: String, version: Int) = answer { newConsent(purpose) }

    override fun pause(purpose: String, paused: Boolean): ServerReply = refusedWhileHeld() ?: answer {
        this.paused.add(purpose to paused)
        consents[purpose]?.also { consents[purpose] = RemoteConsent(it.consentId, paused) }?.consentId
    }

    /** Run when a withdrawal is on its way, answered or not. */
    var onWithdraw: (() -> Unit)? = null

    override fun withdraw(purpose: String): ServerReply {
        onWithdraw?.invoke()
        return answer {
            withdrawn.add(purpose)
            consents.remove(purpose)
            null
        }
    }

    override fun deleteData(category: String) = answer { newConsent(category) }

    override fun upload(batch: UploadBatch, seen: Seen?): ServerReply = refusedWhileHeld() ?: answer {
        uploads.add(batch)
        null
    }

    override fun checkIn(checkIn: CheckIn, seen: Seen?): ServerReply {
        onCheckIn?.also { onCheckIn = null }?.invoke()
        return refusedWhileHeld() ?: answer {
            checkIns.add(checkIn)
            null
        }
    }

    private fun refusedWhileHeld() = if (held && !offline) ServerReply.Refused("held") else null

    override fun deleteCheckIns(day: String) = answer { null }

    /** Keeping gives new consent ids; what the phone says it has seen is what stops the server holding again. */
    override fun answerHeld(keep: Boolean, seen: Seen?): ServerReply {
        if (offline) return ServerReply.Unreachable
        held = false
        if (keep) consents.keys.toList().forEach(::newConsent) else consents.clear()
        if (seen != null && seen.instanceId == guard.instanceId && seen.sequence > guard.sequence) guard = seen
        return ServerReply.Done(guard = guard, state = ServerState.On(consents.toMap(), held, guard))
    }
}

/** A controller over fakes; [now] and [zone] can be moved. */
internal class Phone {
    val records = FakeRecords()
    val server = FakeServer()
    val choicesText = MemoryTextStore()
    val readingsText = MemoryTextStore()
    val generation = PairingGeneration()
    var now = at("2026-03-10", 12)
    var zone: TimeZone = STOCKHOLM
    private var keys = 0

    val controller = HealthController(
        records,
        server,
        choicesText,
        readingsText,
        generation,
        { zone },
        { now },
        { "key-${++keys}" },
    )
}

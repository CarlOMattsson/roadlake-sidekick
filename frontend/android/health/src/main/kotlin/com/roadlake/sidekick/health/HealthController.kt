package com.roadlake.sidekick.health

import com.roadlake.sidekick.companion.PairingGeneration
import com.roadlake.sidekick.today.TextStore
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.io.IOException
import java.util.TimeZone
import java.util.UUID

/**
 * The phone's side of the health data (ADR-018): the owner's switches and consents, the reading, the upload queue and
 * withdrawal. Nothing is read, asked for or sent unless the server has said that the health features are on.
 *
 * Every write of local state happens under [lock] and only while the pairing it began under is current, so an answer that
 * arrives after an unpair or a withdrawal changes nothing. [remote] keeps the consent calls to the server in order: a
 * repeated withdrawal can never follow, and delete, a consent given after it, and no answer about the consents is older
 * than a change already made. [answers] sends one check-in at a time, so an older answer never lands after a newer one.
 */
class HealthController internal constructor(
    private val records: HealthRecords,
    private val server: HealthServer,
    choicesStore: TextStore,
    readingsStore: TextStore,
    private val generation: PairingGeneration,
    /** The owner's zone: every day is counted in it. */
    private val zone: () -> TimeZone,
    private val clock: () -> Long,
    private val newKey: () -> String = { UUID.randomUUID().toString() },
) {
    private val choices = Sealed(choicesStore, Choices(), ChoicesCodec::encode, ChoicesCodec::decode)
    private val readings = Sealed(readingsStore, Readings(), ReadingsCodec::encode, ReadingsCodec::decode)
    private val lock = Any()
    private val remote = Any()
    private val answers = Any()
    private val refreshing = Mutex()

    /** Counts the withdrawals of a category, so that a consent answered after one is not taken. */
    private val withdrawn = HashMap<String, Int>()

    /** The server said the health features are on. */
    fun featureOn(): Boolean = choices.load()?.feature == true

    /** Whether the daily question may be asked: the check-ins are stored and not paused. */
    fun checkInsOn(): Boolean {
        val now = choices.load() ?: return false
        return now.feature && now.storage[HealthCategory.CHECK_INS]?.paused == false
    }

    /** Whether anything is on, so that opening the app has something to do. */
    fun active(): Boolean {
        val now = choices.load() ?: return false
        return now.reading.isNotEmpty() || now.storage.isNotEmpty() || now.withdrawals.isNotEmpty()
    }

    fun withdrawalPending(): Boolean = choices.load()?.withdrawals?.isNotEmpty() == true

    /** Android's permissions to ask for when [category] is turned on; empty when there is nothing to ask. */
    suspend fun permissionsToRequest(category: HealthCategory): Set<String> {
        if (!featureOn() || records.availability() != HealthAvailability.AVAILABLE) return emptySet()
        val wanted = category.permissions(records.intensitySupported())
        return if (records.granted().containsAll(wanted)) emptySet() else wanted
    }

    /** From what the phone knows: nothing is read and nothing sent. */
    suspend fun status(): HealthStatus {
        val now = choices.load() ?: throw HealthException("health_failed")
        val kept = readings.load() ?: Readings()
        val availability = records.availability()
        val available = availability == HealthAvailability.AVAILABLE
        val granted = if (now.feature && available) grantedOrNull() ?: emptySet() else emptySet()
        val categories = HealthCategory.entries.map { category ->
            val reading = category.wire in now.reading
            val latest = kept.latest[category.wire]
            val state = when {
                !reading || !now.feature -> ReadState.OFF
                !available -> ReadState.UNAVAILABLE
                !category.isAllowed(granted, records.intensitySupported()) -> ReadState.NOT_ALLOWED
                category.wire in kept.failed -> ReadState.FAILED
                latest == null -> ReadState.NO_DATA
                else -> ReadState.READY
            }
            val shown = latest.takeIf { state == ReadState.READY || state == ReadState.FAILED }
            CategoryStatus(category, reading, storageOf(now, category.wire), state, shown)
        }
        return HealthStatus(
            feature = now.feature,
            availability = availability,
            paired = server.identity() != null,
            categories = categories,
            checkIns = storageOf(now, HealthCategory.CHECK_INS),
            deleting = now.withdrawals.sorted(),
            waiting = kept.queue.size + kept.checkIns.size,
            held = now.held,
        )
    }

    /**
     * The app was opened or the owner asked: what the server says, pending withdrawals, a read of what is allowed and the
     * upload of what is stored. Reading in the background is a later step; it would call this from a worker, with
     * Android's background permission.
     */
    suspend fun refresh(): HealthStatus = refreshing.withLock {
        val pairing = generation.current()
        val identity = server.identity()
        if (identity != null) {
            bind(pairing, identity)
            checkServer()
            retryWithdrawals()
            read(pairing)
            send(pairing)
        }
        status()
    }

    /** Asks the server whether the features are on and which consents it holds for this phone. */
    fun checkServer(): Unit = synchronized(remote) {
        val pairing = generation.current()
        val seen = choices.load()?.seen
        when (val state = generation.pinned(pairing) { server.state(seen) }) {
            ServerState.Unreachable -> Unit

            // Off: nothing is read or sent. What waits is kept for a while, for the features to come back to.
            ServerState.Off -> change(pairing) { now ->
                val since = if (now.offSince > 0) now.offSince else clock()
                if (offTooLong(since)) readings.erase()
                now.copy(feature = false, held = false, offSince = since)
            }

            is ServerState.On -> {
                change(pairing) { now ->
                    if (now.offSince > 0 && offTooLong(now.offSince)) readings.erase()
                    reconcile(now, state).copy(offSince = 0).seen(state.guard)
                }
                sendPauses(pairing)
            }
        }
    }

    private fun offTooLong(since: Long) = clock() - since >= KEEP_WHILE_OFF_MILLIS

    /** The read switch. Android's permission is asked for by the caller ([permissionsToRequest]). */
    fun setReading(category: HealthCategory, on: Boolean) {
        val pairing = generation.current()
        if (on && !featureOn()) throw HealthException("feature_off")
        val done = change(pairing) { now ->
            if (on) {
                now.copy(lastFullRead = 0, reading = now.reading + (category.wire to (now.reading[category.wire] ?: today())))
            } else {
                drop(category.wire)
                now.copy(reading = now.reading - category.wire)
            }
        }
        if (!done) throw HealthException("health_failed")
    }

    /** The owner's yes to [purpose], to the consent text of [version]. */
    fun allow(purpose: String, version: Int) {
        if (!HealthCategory.purpose(purpose) || version < 1) throw HealthException("bad_request")
        val pairing = featurePairing()
        synchronized(remote) {
            if (sendWithdrawal(pairing, purpose) != true) throw HealthException("network")
            val before = synchronized(lock) { withdrawn[purpose] ?: 0 }
            val reply = generation.pinned(pairing) { server.allow(purpose, version) }.done()
            // A consent about who reads is the server's alone; only a consent to store is kept here, with its id.
            if (!HealthCategory.storable(purpose)) return
            val consentId = reply.consentId ?: throw HealthException("health_failed")
            val done = change(pairing) { now ->
                if ((withdrawn[purpose] ?: 0) != before) return@change null
                now.copy(lastFullRead = 0, storage = now.storage + (purpose to StorageConsent(consentId, today())))
                    .seen(reply.guard)
            }
            if (!done) throw HealthException("health_failed")
        }
    }

    /**
     * Pause takes effect on the phone at once, with or without a network. Resuming needs the server to agree first, since
     * it would refuse the uploads of a category it holds as paused. A consent about who reads is paused on the server.
     */
    fun pause(purpose: String, paused: Boolean) {
        if (!HealthCategory.purpose(purpose)) throw HealthException("bad_request")
        val pairing = generation.current()
        if (paused && HealthCategory.storable(purpose)) {
            val done = change(pairing) { now ->
                val held = now.storage[purpose] ?: return@change null
                readings.load()?.let { readings.save(it.copy(queue = it.queue - purpose)) }
                now.copy(storage = now.storage + (purpose to held.copy(paused = true, pausePending = true)))
            }
            if (!done) throw HealthException("health_failed")
            sendPauses(pairing)
            return
        }
        featurePairing()
        synchronized(remote) {
            val reply = generation.pinned(pairing) { server.pause(purpose, paused) }.done()
            val done = change(pairing) { now ->
                val held = now.storage[purpose] ?: return@change null
                now.copy(lastFullRead = 0, storage = now.storage + (purpose to held.copy(paused = paused, pausePending = false)))
                    .seen(reply.guard)
            }
            if (!done) throw HealthException("health_failed")
        }
    }

    /**
     * Deletes what the server has of [category] and keeps collecting from today: the phone's queue of it goes, and no
     * earlier day is read back. Needs the server.
     */
    fun deleteData(category: String) {
        if (!HealthCategory.storable(category)) throw HealthException("bad_request")
        val pairing = featurePairing()
        synchronized(remote) {
            val reply = generation.pinned(pairing) { server.deleteData(category) }.done()
            val done = change(pairing) { now ->
                drop(category)
                val consentId = reply.consentId
                val held = now.storage[category]
                val storage = if (held == null || consentId == null) {
                    now.storage - category
                } else {
                    // The server keeps the state it has: paused only when it has had the pause.
                    now.storage + (category to held.under(consentId, held.paused && !held.pausePending, today()))
                }
                now.copy(lastFullRead = 0, storage = storage).seen(reply.guard)
            }
            if (!done) throw HealthException("health_failed")
            sendPauses(pairing)
        }
    }

    /**
     * The owner's answer about data the server holds after a restore: [keep] it and go on, or delete it. Sent with what
     * this phone has seen, or the server would hold the data again. Needs the server.
     */
    suspend fun answerHeld(keep: Boolean): Unit = refreshing.withLock {
        val pairing = featurePairing()
        synchronized(remote) {
            synchronized(answers) {
                val seen = choices.load()?.seen
                val reply = generation.pinned(pairing) { server.answerHeld(keep, seen) }.done()
                val state = reply.state ?: throw HealthException("health_failed")
                val done = change(pairing) { now ->
                    // Only what the server no longer has is erased: an answer to nothing held deletes nothing.
                    if (keep || state.consents.isNotEmpty()) {
                        kept(now, state).seen(state.guard)
                    } else {
                        readings.erase()
                        now.copy(held = false, lastFullRead = 0, storage = emptyMap(), withdrawals = emptySet()).seen(state.guard)
                    }
                }
                if (!done) throw HealthException("health_failed")
                sendPauses(pairing)
            }
        }
    }

    /**
     * The choices after held data is kept: the server has new ids for what goes on. Nothing was deleted, so each consent
     * keeps its first day, the days since are read again, and answers that wait go under the new id.
     */
    private fun kept(now: Choices, state: ServerState.On): Choices {
        var storage = now.storage
        for ((category, held) in now.storage) {
            val theirs = state.consents[category]
            storage = if (theirs == null) {
                drop(category)
                storage - category
            } else {
                storage + (category to held.under(theirs.consentId, theirs.paused, held.since))
            }
        }
        val consentId = storage[HealthCategory.CHECK_INS]?.consentId
        readings.load()?.let { before ->
            val waiting = if (consentId == null) emptyMap() else before.checkIns.mapValues { it.value.copy(consentId = consentId) }
            readings.save(before.copy(queue = emptyMap(), checkIns = waiting))
        }
        return now.copy(held = state.held, lastFullRead = 0, storage = storage)
    }

    /**
     * Records the answers of a day, sealed until the server has them. True when it has them now; false when they wait
     * for a network or for the owner's answer about restored data. Answers to other questions of the same pair stay, also
     * those that still wait here: the server merges question by question, and so does the queue.
     */
    fun recordCheckIn(instrument: String, version: Int, day: String, slot: String?, answers: Map<String, Int>): Boolean {
        val wellFormed = INSTRUMENT.matches(instrument) && version >= 1 && DAY.matches(day) &&
            (slot == null || QuestionSlot.of(slot) != null) && answers.size in 1..MAX_ANSWERS && answers.keys.all(INSTRUMENT::matches)
        if (!wellFormed) throw HealthException("bad_request")
        val pairing = featurePairing()
        val consent = choices.load()?.storage?.get(HealthCategory.CHECK_INS)?.takeIf { !it.paused }
            ?: throw HealthException("not_shared")
        val checkIn = CheckIn(consent.consentId, newKey(), instrument, version, day, slot, answers)
        val id = "$day|${slot.orEmpty()}|$instrument"
        var queued = false
        generation.runIfCurrent(pairing) {
            synchronized(lock) {
                val kept = readings.load()
                if (kept != null && choices.load()?.storage?.get(HealthCategory.CHECK_INS)?.consentId == consent.consentId) {
                    val waiting = kept.checkIns[id]?.takeIf { it.consentId == checkIn.consentId && it.instrumentVersion == version }
                    val merged = checkIn.copy(answers = waiting?.answers.orEmpty() + answers)
                    queued = readings.save(kept.copy(checkIns = latestOf(kept.checkIns + (id to merged))))
                }
            }
        }
        if (!queued) throw HealthException("health_failed")
        val refused = sendCheckIn(pairing, id)
        val waits = readings.load()?.checkIns?.containsKey(id) == true
        if (refused != null && refused != HELD && !waits) throw HealthException(refused)
        return !waits && choices.load()?.storage?.get(HealthCategory.CHECK_INS)?.consentId == consent.consentId
    }

    /** Takes back a day's answers, on the phone and on the server. Needs the server. */
    fun deleteCheckIns(day: String) {
        if (!DAY.matches(day)) throw HealthException("bad_request")
        val pairing = featurePairing()
        val reply = generation.pinned(pairing) { server.deleteCheckIns(day) }.done()
        change(pairing) { now ->
            readings.load()?.let { kept -> readings.save(kept.copy(checkIns = kept.checkIns.filterValues { it.day != day })) }
            now.seen(reply.guard)
        }
    }

    /**
     * Reading stops and the phone's queue and its key are erased at once, without a network too. The server is then asked
     * to delete, and asked again until it confirms. Allowed also while the features are off.
     */
    fun withdraw(purpose: String) {
        if (!HealthCategory.purpose(purpose)) throw HealthException("bad_request")
        val pairing = generation.current()
        val paired = server.identity() != null
        val done = change(pairing) { now ->
            withdrawn[purpose] = (withdrawn[purpose] ?: 0) + 1
            if (HealthCategory.storable(purpose)) erase(purpose)
            now.copy(
                lastFullRead = 0,
                reading = now.reading - purpose,
                storage = now.storage - purpose,
                withdrawals = if (paired) now.withdrawals + purpose else now.withdrawals,
            )
        }
        if (!done) throw HealthException("health_failed")
        retryWithdrawals()
    }

    /**
     * Before the phone is disconnected, the last moment a waiting withdrawal can be sent. What the server has not
     * confirmed that it has deleted.
     */
    fun beforeUnpair(): List<String> {
        // Read first: a pairing the server has ended takes the phone's stores with it while a withdrawal is on its way.
        // Whatever goes wrong here, the phone can still be disconnected.
        val waiting = runCatching { choices.load()?.withdrawals }.getOrNull().orEmpty()
        val confirmed = runCatching { sendWithdrawals(waiting) }.getOrDefault(emptySet())
        return (waiting - confirmed).sorted()
    }

    /** True when the server has confirmed every withdrawal. */
    fun retryWithdrawals(): Boolean {
        val pending = choices.load()?.withdrawals ?: return false
        return sendWithdrawals(pending).containsAll(pending)
    }

    /** The ones of [pending] the server confirms. A server that does not answer is waited for once, not once for each. */
    private fun sendWithdrawals(pending: Set<String>): Set<String> {
        val pairing = generation.current()
        val confirmed = mutableSetOf<String>()
        synchronized(remote) {
            for (purpose in pending) {
                val done = sendWithdrawal(pairing, purpose) ?: break
                if (done) confirmed.add(purpose)
            }
        }
        return confirmed
    }

    /** The pairing has ended: everything goes, keys included. Throws when something is still there. */
    @Throws(IOException::class)
    fun erase() = synchronized(lock) {
        readings.erase()
        choices.erase()
    }

    /** True when nothing is left to send for [purpose], null when the server did not answer. Called under [remote]. */
    private fun sendWithdrawal(pairing: Long, purpose: String): Boolean? {
        if (choices.load()?.withdrawals?.contains(purpose) != true) return true
        return when (val reply = generation.pinned(pairing) { server.withdraw(purpose) }) {
            is ServerReply.Done -> change(pairing) { it.copy(withdrawals = it.withdrawals - purpose).seen(reply.guard) }

            // Nothing shared means there is nothing on the server either.
            is ServerReply.Refused ->
                reply.code == "not_shared" && change(pairing) { it.copy(withdrawals = it.withdrawals - purpose) }

            ServerReply.Unreachable -> null
        }
    }

    private fun sendPauses(pairing: Long) = synchronized(remote) {
        for ((category, consent) in choices.load()?.storage.orEmpty()) {
            if (!consent.pausePending) continue
            val reply = generation.pinned(pairing) { server.pause(category, true) }
            if (reply !is ServerReply.Done) continue
            change(pairing) { now ->
                val held = now.storage[category]?.takeIf { it.consentId == consent.consentId } ?: return@change null
                now.copy(storage = now.storage + (category to held.copy(pausePending = false)))
            }
        }
    }

    /** Data read for one server never reaches another: a new pairing starts empty. */
    private fun bind(pairing: Long, identity: String) {
        change(pairing) { now ->
            when (now.server) {
                identity -> null

                null -> now.copy(server = identity)

                else -> {
                    readings.erase()
                    Choices(server = identity)
                }
            }
        }
    }

    /**
     * The server's consents are the truth, save for what is withdrawn or paused here and not yet told. A new id means the
     * category was deleted and is still collected: it starts again today, so that no deleted day is read back.
     */
    private fun reconcile(now: Choices, state: ServerState.On): Choices {
        var storage = now.storage
        for ((category, held) in now.storage) {
            val theirs = state.consents[category]
            storage = if (theirs == null) {
                drop(category)
                storage - category
            } else {
                val deleted = theirs.consentId != held.consentId
                if (deleted) drop(category)
                storage + (category to held.under(theirs.consentId, theirs.paused, if (deleted) today() else held.since))
            }
        }
        return now.copy(feature = true, held = state.held, storage = storage)
    }

    private suspend fun read(pairing: Long) {
        val before = choices.load() ?: return
        if (!before.feature || records.availability() != HealthAvailability.AVAILABLE) return
        val granted = grantedOrNull() ?: return
        val at = clock()
        val zone = zone()
        val today = Days.of(at, zone)
        val full = at - before.lastFullRead !in 0 until FULL_READ_EVERY_MILLIS || readings.load()?.queue?.isNotEmpty() == true
        val summaries = Summaries(records, zone, at)
        var allRead = true
        for (category in HealthCategory.entries) {
            val since = before.reading[category.wire] ?: continue
            val consent = before.storage[category.wire]
            if (consent?.paused == true || !category.isAllowed(granted, records.intensitySupported())) continue
            val from = maxOf(since, Days.plus(today, 1 - if (full) RECOMPUTE_DAYS else RECENT_DAYS))
            val found = try {
                summaries.read(category, Days.between(from, today), granted)
            } catch (_: Exception) {
                // Health Connect refused or did not answer. What it threw is not logged; nothing of this category changes.
                allRead = false
                keepReadings(pairing, category, since) { it.copy(failed = it.failed + category.wire) }
                continue
            }
            // Asked again: after a permission taken back or Health Connect going away meanwhile, nothing is concluded.
            val still = if (records.availability() ==
                HealthAvailability.AVAILABLE
            ) {
                granted intersect grantedOrNull().orEmpty()
            } else {
                emptySet()
            }
            val intensity = records.intensitySupported()
            val rows = found.rows
            keepReadings(pairing, category, since) { kept ->
                fun readable(known: Known) =
                    category.needs(known.basis) in still && (known.basis != HealthBasis.ACTIVITY_INTENSITY || intensity)
                val latest = rows.lastOrNull()
                    // Of a few days read again, none may have a value; the older last one then stands.
                    ?: kept.latest[category.wire].takeIf { !full && it != null && it.day < from }
                val held = choices.load()?.storage?.get(category.wire)
                var queue = kept.queue - category.wire
                var known = kept.known[category.wire].orEmpty()
                if (held != null && !held.paused && held.consentId == consent?.consentId) {
                    val start = maxOf(from, held.since)
                    // A value read with less than the server's was, after a permission taken back, does not replace it.
                    val sent = rows.filter { row -> row.day >= start && known[row.day]?.let(::readable) != false }
                    // A day is removed on evidence only: all it was read with is still granted, the source has nothing
                    // at all for it, and the app it came from still has other days. An absence alone says nothing.
                    val apps = rows.map { it.source }.toSet()
                    val removed = known.filter { (day, before) ->
                        day in start..today && day !in found.present && readable(before) && before.source in apps
                    }.keys.sorted()
                    if (sent.isNotEmpty() || removed.isNotEmpty()) {
                        queue = queue + (category.wire to UploadBatch(category, held.consentId, newKey(), sent, removed))
                    }
                    val oldest = Days.plus(today, 1 - RECOMPUTE_DAYS)
                    known = (known + sent.associate { it.day to Known(it.basis, it.source) }).filterKeys { it >= oldest }
                }
                kept.copy(
                    latest = if (latest == null) kept.latest - category.wire else kept.latest + (category.wire to latest),
                    queue = queue,
                    failed = kept.failed - category.wire,
                    known = if (known.isEmpty()) kept.known - category.wire else kept.known + (category.wire to known),
                )
            }
        }
        if (full && allRead) change(pairing) { it.copy(lastFullRead = at) }
    }

    private fun send(pairing: Long) {
        val waiting = readings.load() ?: return
        for ((category, batch) in waiting.queue) {
            val now = choices.load() ?: return
            // The features are off: what waits, waits.
            if (!now.feature) return
            val held = now.storage[category]
            if (held == null || held.paused || held.consentId != batch.consentId) {
                forget(pairing, batch, delivered = false)
                continue
            }
            when (val reply = generation.pinned(pairing) { server.upload(batch, now.seen) }) {
                is ServerReply.Done -> {
                    forget(pairing, batch, delivered = true)
                    change(pairing) { it.copy(held = false).seen(reply.guard) }
                }

                ServerReply.Unreachable -> return

                is ServerReply.Refused -> if (!refused(pairing, category, batch.consentId, reply.code)) {
                    // The same rows would be refused again; the next read makes new ones.
                    forget(pairing, batch, delivered = false)
                } else if (reply.code == HELD) {
                    return
                }
            }
        }
        for (id in waiting.checkIns.keys) {
            if (sendCheckIn(pairing, id) == HELD) return
        }
    }

    /**
     * Sends the check-in that waits under [id], if one still does: the newest answer, whoever asked for the sending.
     * The code the server refused it with, or null.
     */
    private fun sendCheckIn(pairing: Long, id: String): String? = synchronized(answers) {
        val checkIn = readings.load()?.checkIns?.get(id) ?: return null
        val now = choices.load() ?: return null
        val held = now.storage[HealthCategory.CHECK_INS]
        if (held == null || held.consentId != checkIn.consentId) {
            forget(pairing, id, checkIn)
            return null
        }
        // A pause, or the features off, keeps the answer until it is over.
        if (!now.feature || held.paused) return null
        when (val reply = generation.pinned(pairing) { server.checkIn(checkIn, now.seen) }) {
            is ServerReply.Done -> {
                forget(pairing, id, checkIn)
                change(pairing) { it.copy(held = false).seen(reply.guard) }
                null
            }

            ServerReply.Unreachable -> null

            is ServerReply.Refused -> {
                if (!refused(pairing, HealthCategory.CHECK_INS, checkIn.consentId, reply.code)) forget(pairing, id, checkIn)
                reply.code
            }
        }
    }

    /**
     * What a refusal of an upload means for the whole category: `held` keeps what waits, and a consent that is over drops
     * it, never to be sent later (ADR-018 section 5). The server says the latter of a paused consent too, so it is asked
     * which it is: a pause drops nothing. False when the refusal is of that one upload only.
     */
    private fun refused(pairing: Long, category: String, consentId: String, code: String): Boolean = when (code) {
        HELD -> {
            change(pairing) { it.copy(held = true) }
            true
        }

        "consent_changed", "not_shared" -> {
            val seen = choices.load()?.seen
            val state = generation.pinned(pairing) { server.state(seen) }
            // No answer about which: what waits stays, and the next check of the server settles it.
            if (state is ServerState.On) {
                val theirs = state.consents[category]
                change(pairing) { now ->
                    val held = now.storage[category]?.takeIf { it.consentId == consentId } ?: return@change null
                    if (theirs != null && theirs.consentId == consentId && theirs.paused) {
                        now.copy(storage = now.storage + (category to held.under(consentId, true, held.since)))
                    } else {
                        drop(category)
                        now.copy(storage = now.storage - category)
                    }
                }
            }
            true
        }

        else -> false
    }

    private fun forget(pairing: Long, batch: UploadBatch, delivered: Boolean) {
        val category = batch.category.wire
        keep(pairing) { kept ->
            if (kept.queue[category]?.key != batch.key) return@keep kept
            val known = kept.known[category].orEmpty() - if (delivered) batch.removed.toSet() else emptySet()
            kept.copy(
                queue = kept.queue - category,
                known = if (known.isEmpty()) kept.known - category else kept.known + (category to known),
            )
        }
    }

    private fun forget(pairing: Long, id: String, checkIn: CheckIn) {
        keep(pairing) { kept -> if (kept.checkIns[id]?.key == checkIn.key) kept.copy(checkIns = kept.checkIns - id) else kept }
    }

    private fun keep(pairing: Long, change: (Readings) -> Readings) {
        generation.runIfCurrent(pairing) {
            synchronized(lock) {
                val before = readings.load() ?: return@synchronized
                val after = change(before)
                if (after != before) readings.save(after)
            }
        }
    }

    /** The pairing to act under, when the server has said that the features are on. */
    private fun featurePairing(): Long {
        if (!featureOn()) throw HealthException("feature_off")
        val pairing = generation.current()
        bind(pairing, server.identity() ?: throw HealthException("not_paired"))
        return pairing
    }

    private fun ServerReply.done(): ServerReply.Done = when (this) {
        is ServerReply.Done -> this
        ServerReply.Unreachable -> throw HealthException("network")
        is ServerReply.Refused -> throw HealthException(code)
    }

    private fun Choices.seen(guard: Seen?): Choices {
        val before = seen
        val newer = guard != null &&
            (before == null || before.instanceId != guard.instanceId || guard.sequence > before.sequence)
        return if (newer) copy(seen = guard) else this
    }

    /**
     * Erases the readings and their key at once, and keeps what is of other purposes under a new key: answers that wait
     * cannot be read again from anywhere.
     */
    private fun erase(purpose: String) {
        val kept = readings.load()
        readings.erase()
        val rest = kept?.without(purpose) ?: return
        if (rest != Readings()) readings.save(rest)
    }

    /** Drops what was read of [category]. Called under [lock]. */
    private fun drop(category: String) {
        val kept = readings.load() ?: return
        readings.save(kept.without(category))
    }

    /** Writes what a read gave, unless the switch was turned off or withdrawn while it ran. */
    private fun keepReadings(pairing: Long, category: HealthCategory, since: String, change: (Readings) -> Readings) {
        generation.runIfCurrent(pairing) {
            synchronized(lock) {
                if (choices.load()?.reading?.get(category.wire) != since) return@synchronized
                readings.load()?.let { readings.save(change(it)) }
            }
        }
    }

    /**
     * Changes the choices, under [lock] and for the pairing [pairing] only. [action] answers null to change nothing.
     * False when the pairing is over or the store cannot be read or written.
     */
    private fun change(pairing: Long, action: (Choices) -> Choices?): Boolean {
        var done = false
        generation.runIfCurrent(pairing) {
            synchronized(lock) {
                val before = choices.load() ?: return@synchronized
                done = try {
                    val after = action(before)
                    after == null || after == before || choices.save(after)
                } catch (_: IOException) {
                    false
                }
            }
        }
        return done
    }

    private suspend fun grantedOrNull(): Set<String>? = try {
        records.granted()
    } catch (_: Exception) {
        null
    }

    private fun storageOf(now: Choices, category: String): StorageState {
        val consent = now.storage[category]
        return when {
            category in now.withdrawals -> StorageState.DELETING
            consent == null -> StorageState.OFF
            consent.paused -> StorageState.PAUSED
            else -> StorageState.ON
        }
    }

    private fun today(): String = Days.of(clock(), zone())

    private fun latestOf(checkIns: Map<String, CheckIn>): Map<String, CheckIn> =
        checkIns.entries.sortedBy { it.value.day }.takeLast(MAX_WAITING_ANSWERS).associate { it.key to it.value }

    private companion object {
        const val HELD = "held"
        const val MAX_ANSWERS = 12
        const val MAX_WAITING_ANSWERS = 30
        val INSTRUMENT = Regex("[a-z][a-z0-9_]{0,23}")
        val DAY = Regex("\\d{4}-\\d{2}-\\d{2}")

        /** How far back a read goes (ADR-018 section 2), and how far between two such reads. */
        const val RECOMPUTE_DAYS = 30
        const val RECENT_DAYS = 3
        const val FULL_READ_EVERY_MILLIS = 3_600_000L

        /** How long what waits is kept while the server has the health features off. */
        const val KEEP_WHILE_OFF_MILLIS = 7 * 24 * 3_600_000L
    }
}

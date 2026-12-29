package com.roadlake.sidekick.today

import com.roadlake.sidekick.companion.CompanionClient
import com.roadlake.sidekick.companion.CompanionException
import com.roadlake.sidekick.companion.IsoInstant
import com.roadlake.sidekick.companion.OwnerDay
import com.roadlake.sidekick.companion.OwnerZone
import com.roadlake.sidekick.companion.PairingGeneration
import org.json.JSONException
import org.json.JSONObject
import java.util.TimeZone
import java.util.UUID
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/** What the widget draws. */
sealed interface TodayState {
    /** No pairing: the widget asks the user to connect in the app. */
    data object NotPaired : TodayState

    /** Paired, but Today has not been read yet. */
    data object Loading : TodayState

    /**
     * [pendingTaskIds] are the rows whose completion is queued and not yet confirmed by the server. [undoTaskIds] are those
     * of them still inside their undo window: not sent yet, and [TodayRepository.undoCompletion] takes them back.
     * [movingTaskIds] are the rows that are on their way to another day (they may be held too).
     */
    class Ready(
        val snapshot: TodaySnapshot,
        val pendingTaskIds: Set<String>,
        val undoTaskIds: Set<String> = emptySet(),
        val movingTaskIds: Set<String> = emptySet(),
    ) : TodayState
}

enum class EnqueueResult { QUEUED, UNKNOWN_TASK, NOT_PAIRED, STORAGE_FAILED }

/** How queueing a write (a purchase, an added item, a record write) ended, and the entry that is queued when it is [EnqueueResult.QUEUED]. */
class QueuedWrite(val result: EnqueueResult, val entry: OutboxEntry?)

/** How a [TodayRepository.sync] ended; [RETRY] asks the scheduler to try again later, with back-off. */
enum class SyncResult { UPDATED, NOT_PAIRED, RETRY }

/**
 * The widget's and the app's shared Today: the cache, the outbox of completions and the two requests to the server
 * (read Today, complete a Task). The outbox also holds the shopping room's purchases and added items, and the Work room's new
 * and edited Tasks and Projects, made without a network; they are queued here ([enqueuePurchase], [enqueueShoppingAdd],
 * [enqueueRecordWrite]) and sent by the same drain, in the order they were made, with the same rules. What the user wrote in
 * the journal or shared to the library waits in a second queue ([journalOutbox]) that is encrypted at rest and drained the same way, after the first. It owns the rules; the Glance widget and the WorkManager workers only call it. It is
 * free of Android types so it is unit tested on the JVM.
 *
 * - The server is authoritative. A completion is sent with the version the row had and the key made at the tap, and
 *   again with the same key until the server answers finally. A 409 (the Task changed elsewhere) removes the row and
 *   reads Today again: the user sees the current state and decides; the widget never re-sends with a newer version.
 * - Pending is shown from the outbox, never invented: a row is pending exactly while its entry is queued.
 * - A 401 or a missing pairing clears the cache and the outbox. Nothing is left that belongs to a pairing that is gone.
 * - Reads and drains run one at a time ([sync]); enqueueing only touches the outbox and returns at once, so a tap never
 *   waits for the network.
 * - Work belongs to the pairing it began under ([PairingGeneration]): its requests are pinned to it and every write to the
 *   cache or the outbox is made only while that pairing is still the current one. An answer that arrives after an unpair
 *   or a new pairing is dropped, and the rest of a drain is not sent with the new credential.
 */
class TodayRepository(
    private val client: CompanionClient,
    private val cache: TodayCache,
    private val outbox: Outbox,
    private val journalOutbox: Outbox,
    private val clock: () -> Long,
    private val newKey: () -> String = { "widget-" + UUID.randomUUID() },
    private val generation: PairingGeneration = PairingGeneration(),
    /** The server refused a tick for good, so it has left the queue. Called by the sync, for the user to be told where they ticked. */
    private val onRefused: (OutboxEntry) -> Unit = {},
    /** The server answered a queued write and it has left the queue. Called by the sync. */
    private val onSent: (OutboxEntry) -> Unit = {},
    /** How many rows of Today are read and kept; the server's count says how many there are. */
    rows: Int = TodaySnapshot.MAX_TASKS,
) {
    // The server chooses and counts Today's rows (overdue first); the client only bounds how many it keeps.
    private val todayQuery: Map<String, List<String>> = mapOf("limit" to listOf(rows.coerceIn(1, TodaySnapshot.MAX_TASKS).toString()))
    private val syncLock = ReentrantLock()

    fun state(): TodayState {
        val captured = generation.current()
        val status = client.status()
        if (!status.paired) {
            if (cache.hasData() || outbox.hasData() || journalOutbox.hasData()) clearAllIfCurrent(captured)
            return TodayState.NotPaired
        }
        val partition = partitionOf(status.serverHost)
        val snapshot = cache.load(partition) ?: return TodayState.Loading
        val queued = outbox.pending().filter { it.kind.aTap }
        val now = clock()
        return TodayState.Ready(
            snapshot,
            queued.filter { it.kind == OutboxKind.TASK_COMPLETION }.mapTo(HashSet()) { it.subjectId },
            queued.filter { it.isHeld(now) }.mapTo(HashSet()) { it.subjectId },
            queued.filter { it.kind == OutboxKind.TASK_RESCHEDULE }.mapTo(HashSet()) { it.subjectId },
        )
    }

    /**
     * Queues the completion of a row of the cached Today. Returns before any network call. With a [holdMillis] the entry
     * is queued but not sent until then (the widget's undo window, [UNDO_WINDOW_MILLIS]); [undoCompletion] takes it back.
     */
    fun enqueueCompletion(taskId: String, holdMillis: Long = 0L): EnqueueResult =
        tapRow(taskId) { outbox.enqueue(it.id, it.version, newKey(), holdMillis) }

    /** Queues the move of a row of the cached Today to the day after the owner's today. Held and taken back as [enqueueCompletion]. */
    fun enqueueTomorrow(taskId: String, holdMillis: Long = 0L): EnqueueResult =
        tapRow(taskId) { outbox.enqueueReschedule(it.id, it.version, tomorrow(), newKey(), holdMillis) }

    /**
     * Queues the completion of a Task that need not be a row of the cached Today (a reminder names it), at the [version]
     * the caller was told and under its own [idempotencyKey]. A Task that already has a completion queued keeps that one.
     */
    fun enqueueCompletion(taskId: String, version: Int, idempotencyKey: String): EnqueueResult =
        tap(generation.current()) { outbox.enqueue(taskId, version, idempotencyKey) }

    /** Queues the move of such a Task to the day after the owner's today, under the key [keyFor] makes of that day (the day is in the body). */
    fun enqueueTomorrow(taskId: String, version: Int, keyFor: (day: String) -> String): EnqueueResult {
        val day = tomorrow()
        return tap(generation.current()) { outbox.enqueueReschedule(taskId, version, day, keyFor(day)) }
    }

    /**
     * Queues the snooze of the reminder [reminderId] as it was shown at [showing] (the server's `scheduled_for`), stamped
     * with the time of this press. Returns before any network call.
     */
    fun enqueueSnooze(reminderId: String, showing: String, idempotencyKey: String): EnqueueResult {
        val pressedAt = IsoInstant.format(clock())
        return tap(generation.current()) { outbox.enqueueSnooze(reminderId, showing, pressedAt, idempotencyKey) }
    }

    private fun tapRow(taskId: String, add: (TodayTask) -> OutboxEntry?): EnqueueResult {
        val captured = generation.current()
        val status = client.status()
        if (!status.paired) return EnqueueResult.NOT_PAIRED
        val row = cache.load(partitionOf(status.serverHost))?.tasks?.firstOrNull { it.id == taskId }
            ?: return EnqueueResult.UNKNOWN_TASK
        return tap(captured) { add(row) }
    }

    /** Queues under the pairing that was [captured]: a row of the old pairing's Today must not go to a new pairing's server. */
    private fun tap(captured: Long, add: () -> OutboxEntry?): EnqueueResult {
        if (!client.status().paired) return EnqueueResult.NOT_PAIRED
        var queued = false
        val current = generation.runIfCurrent(captured) { queued = add() != null }
        return when {
            !current -> EnqueueResult.NOT_PAIRED
            queued -> EnqueueResult.QUEUED
            else -> EnqueueResult.STORAGE_FAILED
        }
    }

    /** The day after today in the owner's zone (the one the server counts today in), or in the device's own when the server never said it. */
    private fun tomorrow(): String = OwnerDay.after(clock(), OwnerZone.zoneOf(client.status().ownerTimeZone, TimeZone.getDefault()), 1)

    /**
     * Takes back a completion that is still inside its undo window: it leaves the queue unsent, so no request is made and
     * nothing has to be re-opened on the server. False when the window has ended (the completion is, or is about to be,
     * sent) or when there is nothing to take back.
     */
    fun undoCompletion(taskId: String): Boolean {
        val captured = generation.current()
        if (!client.status().paired) return false
        var undone = false
        generation.runIfCurrent(captured) { undone = outbox.undoHeld(taskId) }
        return undone
    }

    /** When the earliest held completion may be sent, or null when none is held: the time a sync must come back. */
    fun nextSendAtMillis(): Long? = if (client.status().paired) outbox.nextSendAtMillis() else null

    /**
     * Queues a shopping purchase the page could not send (no network, or no answer): the item, the version it was
     * written against, the asked state and the page's own idempotency key, which the first attempt already carried, so
     * the server replays rather than repeats a write it did receive. Returns at once; [sync] sends it. [queuedPurchase]
     * is the entry that is queued (an earlier one for the same item wins).
     *
     * [underGeneration] is the pairing the failed attempt began under ([pairingGeneration], read when that request
     * started), not the one at this moment: a late network error after an unpair and a new pairing must not put the
     * old pairing's purchase in the new pairing's queue. [about] names the item, see [Outbox.enqueuePurchase].
     */
    fun enqueuePurchase(
        underGeneration: Long,
        itemId: String,
        version: Int,
        purchased: Boolean,
        idempotencyKey: String,
        about: String? = null,
    ): QueuedWrite {
        val captured = underGeneration
        if (!client.status().paired) return QueuedWrite(EnqueueResult.NOT_PAIRED, null)
        var entry: OutboxEntry? = null
        val current = generation.runIfCurrent(captured) {
            val tried = client.mayHaveReached(idempotencyKey)
            entry = outbox.enqueuePurchase(itemId, version, purchased, idempotencyKey, about, tried)
        }
        return when {
            !current -> QueuedWrite(EnqueueResult.NOT_PAIRED, null)
            entry != null -> QueuedWrite(EnqueueResult.QUEUED, entry)
            else -> QueuedWrite(EnqueueResult.STORAGE_FAILED, null)
        }
    }

    /**
     * Takes back a purchase: one that has not been sent leaves the queue and nothing was requested ([TakeBack.REMOVED]); one
     * that is being sent or has been tried (the server may have it) gets the opposite purchase queued behind it
     * ([TakeBack.UNDO_QUEUED]), which [sync] sends. [TakeBack.NONE] when none waits.
     */
    fun takeBackPurchase(itemId: String): TakeBack {
        val captured = generation.current()
        if (!client.status().paired) return TakeBack.NONE
        var taken = TakeBack.NONE
        generation.runIfCurrent(captured) { taken = outbox.takeBackPurchase(itemId) }
        return taken
    }

    /**
     * Queues items the page could not add (no network, or no answer): the list, the request body it built
     * (`{ items, merge_duplicates }`) and the key its first attempt carried, so the server replays rather than repeats an
     * add it did receive. [underGeneration] binds it to the pairing the failed attempt began under, as for
     * [enqueuePurchase]. The same key queued twice is one add.
     */
    fun enqueueShoppingAdd(underGeneration: Long, listId: String, bodyJson: String, idempotencyKey: String): QueuedWrite {
        if (!client.status().paired) return QueuedWrite(EnqueueResult.NOT_PAIRED, null)
        var entry: OutboxEntry? = null
        val current = generation.runIfCurrent(underGeneration) {
            entry = outbox.enqueueShoppingAdd(listId, bodyJson, idempotencyKey)
        }
        return when {
            !current -> QueuedWrite(EnqueueResult.NOT_PAIRED, null)
            entry != null -> QueuedWrite(EnqueueResult.QUEUED, entry)
            else -> QueuedWrite(EnqueueResult.STORAGE_FAILED, null)
        }
    }

    /**
     * Queues a record write the page could not send (no network, or no answer): a new Task, an edit of a Task or a
     * Project, a journal entry written or edited, or something shared to the library. [bodyJson] is the request body the page built and [idempotencyKey]
     * the key its first attempt carried, so the server replays rather than repeats a write it did receive. A journal write
     * and a library capture go to the encrypted queue, the others to the outbox. [underGeneration] binds it to the pairing the failed
     * attempt began under, as for [enqueuePurchase]. For an edit, [subjectId] is the row and [version] the one it rests on;
     * a creation has neither ([Outbox.NEW_SUBJECT], 0).
     */
    fun enqueueRecordWrite(
        underGeneration: Long,
        kind: OutboxKind,
        subjectId: String,
        version: Int,
        bodyJson: String,
        idempotencyKey: String,
    ): QueuedWrite {
        if (!client.status().paired) return QueuedWrite(EnqueueResult.NOT_PAIRED, null)
        var entry: OutboxEntry? = null
        val current = generation.runIfCurrent(underGeneration) {
            val tried = client.mayHaveReached(idempotencyKey)
            entry = boxOf(kind).enqueueRecordWrite(kind, subjectId, version, bodyJson, idempotencyKey, tried)
        }
        return when {
            !current -> QueuedWrite(EnqueueResult.NOT_PAIRED, null)
            entry != null -> QueuedWrite(EnqueueResult.QUEUED, entry)
            else -> QueuedWrite(EnqueueResult.STORAGE_FAILED, null)
        }
    }

    private fun boxOf(kind: OutboxKind) = if (kind.isEncrypted) journalOutbox else outbox

    /** The pairing generation now. The plugin binds a call to it when the call arrives ([PairingGeneration.bindNow]); [enqueuePurchase] takes that one. */
    fun pairingGeneration(): Long = generation.current()

    /** The purchases waiting to be sent, oldest first. Empty without a pairing. */
    fun queuedPurchases(): List<OutboxEntry> = if (client.status().paired) pendingOf(OutboxKind.SHOPPING_PURCHASE) else emptyList()

    /** The added items waiting to be sent, oldest first. Empty without a pairing. */
    fun queuedShoppingAdds(): List<OutboxEntry> = if (client.status().paired) pendingOf(OutboxKind.SHOPPING_ADD) else emptyList()

    /** The record writes waiting to be sent (new and edited Tasks and Projects, journal writes), oldest first. Empty without a pairing. */
    fun queuedRecordWrites(): List<OutboxEntry> = if (client.status().paired) {
        (outbox.pending() + journalOutbox.pending())
            .filter { it.kind.sendsPayload && !it.kind.aTap && it.kind != OutboxKind.SHOPPING_ADD }
    } else {
        emptyList()
    }

    /** The Task completions waiting to be sent (from the widget or the app), oldest first. */
    fun queuedCompletions(): List<OutboxEntry> = pendingOf(OutboxKind.TASK_COMPLETION)

    /** The writes that failed (expired or refused) and wait for the user, oldest first. Empty without a pairing. */
    fun failedWrites(): List<OutboxEntry> = if (client.status().paired) {
        (outbox.failed() + journalOutbox.failed()).filter {
            !it.kind.aTap
        }
    } else {
        emptyList()
    }

    /**
     * Whether a failed write may be sent again: its key is still within the server's idempotency window, and it is not an
     * undo that lost its purchase. Otherwise it can only be removed.
     */
    fun canRetryFailedWrite(entry: OutboxEntry): Boolean = entry.after == null && entry.keyStillSafe(clock())

    /** Puts a failed write back in the queue under its own key. False when there is no such failed write or it could not be saved. */
    fun retryFailedWrite(idempotencyKey: String): Boolean =
        client.status().paired && (outbox.retryFailed(idempotencyKey) || journalOutbox.retryFailed(idempotencyKey))

    /** Removes a failed write for good. */
    fun discardFailedWrite(idempotencyKey: String): Boolean =
        client.status().paired && (outbox.discardFailed(idempotencyKey) || journalOutbox.discardFailed(idempotencyKey))

    /**
     * What this phone holds that the server has not taken, for the owner who is about to switch phones. Null without a
     * pairing, and when either queue cannot be read: what waits is then not known. No network.
     */
    fun leftOnPhone(): LeftOnPhone? {
        if (!client.status().paired) return null
        val plain = outbox.tally() ?: return null
        val sealed = journalOutbox.tally() ?: return null
        return LeftOnPhone(
            waiting = plain.waiting + sealed.waiting,
            failed = plain.failed + sealed.failed,
            lostTaps = plain.lostTaps + sealed.lostTaps,
            damaged = plain.damaged || sealed.damaged,
        )
    }

    /** The owner has seen [seen] of the lost taps on a Task ([LeftOnPhone.lostTaps]). */
    fun forgetLostTaps(seen: Int): Boolean = client.status().paired && outbox.forgetLostTaps(seen)

    private fun pendingOf(kind: OutboxKind) = outbox.pending().filter { it.kind == kind }

    /** True when there is a write to send. */
    fun hasPending(): Boolean = outbox.pending().isNotEmpty() || journalOutbox.pending().isNotEmpty()

    /** Sends the queued completions, then reads Today again. The one entry point of the workers. */
    fun sync(): SyncResult = syncLock.withLock {
        // Read before anything else: the work is tied to the pairing that exists now, and to no later one.
        val captured = generation.current()
        generation.pinned(captured) {
            val drained = drain(captured)
            if (drained.pairingLost) return@pinned SyncResult.NOT_PAIRED
            val fetched = fetch(captured, drained.notice)
            // The expired count stays until a read has stored the notice, so a failed read tells the user on the next run.
            if (fetched == SyncResult.UPDATED && drained.expired) generation.runIfCurrent(captured) { outbox.clearExpired() }
            when {
                fetched == SyncResult.NOT_PAIRED -> SyncResult.NOT_PAIRED
                fetched == SyncResult.RETRY || drained.retryLater -> SyncResult.RETRY
                else -> SyncResult.UPDATED
            }
        }
    }

    /** Like [sync] but does nothing when Today was read less than [maxAgeMillis] ago and nothing is queued. */
    fun syncIfStale(maxAgeMillis: Long): SyncResult? {
        val status = client.status()
        if (status.paired && !hasPending() && outbox.expiredCount() == 0) {
            val snapshot = cache.load(partitionOf(status.serverHost))
            if (snapshot != null && clock() - snapshot.syncedAtMillis in 0 until maxAgeMillis) return null
        }
        return sync()
    }

    /** Ends everything this phone keeps of Today. */
    fun clearAll() {
        cache.clear()
        outbox.clear()
        journalOutbox.clear()
    }

    /** Like [clearAll], but only while [captured] is the current pairing: a new pairing's data is not ours to delete. */
    private fun clearAllIfCurrent(captured: Long) {
        generation.runIfCurrent(captured, ::clearAll)
    }

    /** A drain that began under a pairing that has ended or been replaced: its answers belong to nobody. */
    private fun endedPairing() = Drain(null, retryLater = false, pairingLost = true)

    private class Drain(val notice: TodayNotice?, val retryLater: Boolean, val pairingLost: Boolean, val expired: Boolean = false)

    private fun drain(captured: Long): Drain {
        // Completions dropped for age are told to the user, unless a final answer below has something more specific to say.
        val expired = outbox.expiredCount() > 0
        var notice: TodayNotice? = if (expired) TodayNotice.EXPIRED else null
        var skipped = false
        for (box in listOf(outbox, journalOutbox)) {
            // A completion still in its undo window is queued but not sent: the Undo of the widget may yet take it back.
            for (queued in box.pending().filterNot { it.isHeld(clock()) }) {
                // An undo is read again: its purchase has been answered since, so it has a new version or is not to be sent.
                val entry = if (queued.after == null) {
                    queued
                } else {
                    box.pending().firstOrNull { it.idempotencyKey == queued.idempotencyKey } ?: continue
                }
                // An edit folded into this entry since it was read: the entry there now is sent by the next run.
                if (!box.claim(entry)) {
                    skipped = true
                    continue
                }
                try {
                    if (!generation.runIfCurrent(captured) { box.recordAttempt(entry.subjectId, entry.idempotencyKey) }) {
                        return endedPairing()
                    }
                    val result = try {
                        client.request(
                            method = "POST",
                            path = entry.path,
                            query = null,
                            bodyJson = entry.bodyJson(),
                            idempotencyKey = entry.idempotencyKey,
                        )
                    } catch (e: CompanionException) {
                        if (e.code == "not_paired") {
                            clearAllIfCurrent(captured)
                            return endedPairing()
                        }
                        if (e.code in REFUSED_BEFORE_SEND) {
                            // The request itself was refused on the phone: it can never be sent, so it must not hold up the queue.
                            if (!generation.runIfCurrent(captured) { settle(box, entry) }) return endedPairing()
                            continue
                        }
                        if (generation.current() != captured) return endedPairing()
                        return Drain(notice, retryLater = true, pairingLost = false, expired = expired)
                    }
                    when {
                        result.status in 200..299 -> {
                            val applied = appliedVersion(entry, result.body)
                            if (!generation.runIfCurrent(captured) { finish(box, entry, applied) }) return endedPairing()
                        }

                        result.status == 401 -> {
                            // The client has already removed the pairing, which cleared the cache and the outbox.
                            clearAllIfCurrent(captured)
                            return endedPairing()
                        }

                        result.status == 408 || result.status == 429 || result.status >= 500 -> {
                            if (generation.current() != captured) return endedPairing()
                            return Drain(notice, retryLater = true, pairingLost = false, expired = expired)
                        }

                        else -> {
                            // 409 (changed elsewhere), 404/410 (gone) and the other refusals are final: no automatic rebase.
                            if (!generation.runIfCurrent(captured) { settle(box, entry) }) return endedPairing()
                            // Any other write has no row in Today: it stays in its queue as failed, and the app tells the user.
                            if (!entry.kind.onTask) continue
                            val outcome = when {
                                result.status == 409 || result.status == 404 || result.status == 410 -> TodayNotice.CONFLICT
                                entry.kind == OutboxKind.TASK_RESCHEDULE -> TodayNotice.MOVE_REJECTED
                                else -> TodayNotice.REJECTED
                            }
                            if (notice != TodayNotice.CONFLICT) notice = outcome
                        }
                    }
                } finally {
                    box.release(entry)
                }
            }
        }
        return Drain(notice, retryLater = skipped, pairingLost = false, expired = expired)
    }

    /** The server has answered finally: the entry leaves its queue, and the row of a Task that is done or moved leaves the cached Today. */
    private fun finish(box: Outbox, entry: OutboxEntry, appliedVersion: Int?) {
        box.remove(entry.subjectId, entry.idempotencyKey, appliedVersion)
        if (entry.kind.onTask) dropRow(entry.subjectId)
        onSent(entry)
    }

    /**
     * The version [entry]'s purchase left the item at, when the answer proves that it was this write that changed it: the
     * server did not find the item already as asked (`unchanged`), and nothing has touched it since (one bump from the
     * version sent; a replayed answer reads the item as it is now). Null for every other write and answer, also one that
     * does not say: somebody else's change is then never undone.
     */
    private fun appliedVersion(entry: OutboxEntry, body: String): Int? {
        if (entry.kind != OutboxKind.SHOPPING_PURCHASE) return null
        return try {
            val answer = JSONObject(body)
            val item = answer.getJSONObject("item")
            val applied = !answer.getBoolean("unchanged") && item.getBoolean("purchased") == entry.purchased
            item.getInt("version").takeIf { applied && it == entry.version + 1 }
        } catch (_: JSONException) {
            null
        }
    }

    /**
     * A final refusal: a tap leaves the queue and is told (one on a Task is counted as lost); any other write stays as
     * failed, for the user to retry or remove.
     */
    private fun settle(box: Outbox, entry: OutboxEntry) {
        if (entry.kind.aTap) {
            box.dropRefusedTap(entry.subjectId, entry.idempotencyKey)
            if (entry.kind.onTask) dropRow(entry.subjectId)
            onRefused(entry)
        } else {
            box.markRejected(entry.subjectId, entry.idempotencyKey)
        }
    }

    private fun fetch(captured: Long, notice: TodayNotice?): SyncResult {
        val status = client.status()
        if (!status.paired) return SyncResult.NOT_PAIRED
        val partition = partitionOf(status.serverHost)
        val response = try {
            client.request("GET", TODAY_PATH, todayQuery, null, null)
        } catch (e: CompanionException) {
            if (e.code == "not_paired") {
                clearAllIfCurrent(captured)
                return SyncResult.NOT_PAIRED
            }
            keepFailure(captured, partition, notice)
            return SyncResult.RETRY
        }
        if (response.status == 401) {
            clearAllIfCurrent(captured)
            return SyncResult.NOT_PAIRED
        }
        if (response.status != 200) {
            keepFailure(captured, partition, notice)
            return SyncResult.RETRY
        }
        val fresh = try {
            TodayCodec.fromToday(response.body, partition, clock())
        } catch (_: CompanionException) {
            keepFailure(captured, partition, notice)
            return SyncResult.RETRY
        }
        // Dropped when the pairing changed while the answer was on its way; the new pairing reads Today for itself.
        var written = false
        val current = generation.runIfCurrent(captured) {
            written = cache.save(fresh.withNotice(notice))
        }
        // A cache that could not be written is a failed run (the widget still shows the old list), so WorkManager retries.
        return when {
            !current -> SyncResult.NOT_PAIRED
            written -> SyncResult.UPDATED
            else -> SyncResult.RETRY
        }
    }

    /**
     * A read that failed still shows the user what the failed completion did to the list, and that the list is as old as
     * its sync time says ([TodaySnapshot.offline]).
     */
    private fun keepFailure(captured: Long, partition: String, notice: TodayNotice?) {
        generation.runIfCurrent(captured) {
            cache.load(partition)?.let {
                cache.save(
                    it.withOffline(true).let { kept ->
                        if (notice !=
                            null
                        ) {
                            kept.withNotice(notice)
                        } else {
                            kept
                        }
                    },
                )
            }
        }
    }

    /**
     * A refresh found no network at all, so no request was made: the cached Today is marked as offline so the widget says
     * so instead of staying silent. The next read that gets through clears it.
     */
    fun markOffline() {
        val captured = generation.current()
        val status = client.status()
        if (!status.paired) return
        val partition = partitionOf(status.serverHost)
        generation.runIfCurrent(captured) { cache.load(partition)?.let { if (!it.offline) cache.save(it.withOffline(true)) } }
    }

    private fun dropRow(taskId: String) {
        val status = client.status()
        if (!status.paired) return
        val partition = partitionOf(status.serverHost)
        cache.load(partition)?.let { cache.save(it.without(taskId)) }
    }

    /** The cache belongs to one server: its host as the pairing reports it. */
    private fun partitionOf(serverHost: String?): String = serverHost ?: ""

    companion object {
        /** How long a ticked row waits in the widget for Undo before its completion may be sent. */
        const val UNDO_WINDOW_MILLIS = 5_000L

        /** Refusals of the phone's own request policy: the entry can never be sent as it is. */
        private val REFUSED_BEFORE_SEND = setOf("bad_request", "path_refused")

        private const val TODAY_PATH = "/companion/v1/work/today"
    }
}

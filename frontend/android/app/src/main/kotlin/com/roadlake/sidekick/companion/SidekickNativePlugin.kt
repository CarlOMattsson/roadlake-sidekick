package com.roadlake.sidekick.companion

import android.content.Intent
import android.graphics.BitmapFactory
import android.net.Uri
import android.util.Base64
import androidx.core.content.IntentCompat
import androidx.fragment.app.FragmentActivity
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.roadlake.sidekick.SidekickRuntime
import com.roadlake.sidekick.SystemLinks
import com.roadlake.sidekick.push.PushChannels
import com.roadlake.sidekick.share.SharedContent
import com.roadlake.sidekick.share.SharedPictures
import com.roadlake.sidekick.share.SharedStream
import com.roadlake.sidekick.today.KeptText
import com.roadlake.sidekick.today.Outbox
import com.roadlake.sidekick.today.OutboxKind
import com.roadlake.sidekick.today.SyncResult
import com.roadlake.sidekick.today.TakeBack
import com.roadlake.sidekick.today.TodaySyncRun
import com.roadlake.sidekick.widget.TodaySync
import com.roadlake.sidekick.widget.WidgetLocale
import com.roadlake.sidekick.widget.WidgetLocaleStore
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import org.json.JSONTokener
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

/**
 * The Capacitor plugin `SidekickNative` (frontend/src/mobile/sidekick-native.ts is its TypeScript contract). It only
 * converts between the bridge's types and [CompanionClient], which holds the rules. Methods run on their own small
 * thread pool: Capacitor's shared plugin thread must not wait on the network.
 *
 * Nothing is logged here, and a rejection carries only a closed code, never a message built from request or response
 * content.
 *
 * Event `pairingLost`: the server refused the stored credential (401), here or in the widget's background work. The
 * credential is already removed, and so are the Today cache and the widget's outbox.
 *
 * The home-screen widget (com.roadlake.sidekick.widget) shares this plugin's [CompanionClient] through [SidekickRuntime]. The
 * page tells the widget that Today changed with `widgetRefresh`; the plugin also notices a completed or reopened Task
 * in `request` itself and when the app comes to the foreground. `setLocale` gives it the app's language.
 *
 * Offline (the shopping room in a shop without coverage): `request` answers a shopping, Agenda or Task detail read that got no answer from the
 * offline copy, with `cachedAt`; `queuePurchase` and `queueShoppingAdd` put a purchase, or items to add, that got no
 * answer in the shared outbox, which the widget's sync sends; event `queueChanged` fires after every run of that sync, so the page reads again.
 * A write that expired or that the server refused stays in its queue as failed (`queuedWrites().failed`); the page shows it
 * and the user retries it (`retryQueuedWrite`) or removes it (`removeQueuedWrite`).
 *
 * Offline writes of records: `queueRecordWrite` puts a new Task, an edit of a Task or a Project, a journal entry written
 * or edited, or a link or text saved to the library from the share sheet, that got no answer in a queue (`queuedWrites().records`
 * lists them). What the user wrote in the journal, and what was saved to the library, waits in
 * a queue that is encrypted at rest with a Keystore key; it reaches the page only through `queuedWrites`, to be drawn as
 * waiting, and is erased when the server has taken it and when the phone is unpaired. Nothing of it is logged.
 *
 * Share to Sidekick (an `ACTION_SEND` of `text/plain`, or of one or several pictures, from another app): the text is
 * parsed ([SharedContent]), or the pictures' addresses ([SharedPictures]), and held here, in memory only, until the page
 * takes it with `takeShare` (once); event `shareReceived` fires when one arrives while the app runs. A picture's bytes are
 * read only when the page asks (`readSharedPicture`). Nothing is stored and nothing is sent: the page asks the owner what
 * to make of it and writes through `request` or `uploadJournalPhoto`.
 */
@CapacitorPlugin(name = "SidekickNative")
class SidekickNativePlugin : Plugin() {
    private lateinit var client: CompanionClient
    private var executor: ExecutorService? = null

    /** One send at a time, on a thread of its own: a server that does not answer never holds up a count or a disconnect. */
    private var sender: ExecutorService? = null
    private val pendingShare = AtomicReference<Shared?>()

    /**
     * The pictures the page has taken, by the id it was given: what `readSharedPicture` may read. Every share is kept, as
     * one may wait its turn while another is being added.
     */
    private val takenPictures = ConcurrentHashMap<Int, SharedPictures>()
    private val takenCount = AtomicInteger()
    private val onPairingLost: () -> Unit = { notifyListeners(EVENT_PAIRING_LOST, JSObject()) }
    private val onOutboxRan: () -> Unit = { notifyListeners(EVENT_QUEUE_CHANGED, JSObject()) }

    override fun load() {
        val runtime = SidekickRuntime.get(context)
        client = runtime.client
        runtime.addPairingLostListener(onPairingLost)
        runtime.addOutboxListener(onOutboxRan)
        executor = Executors.newFixedThreadPool(THREADS) { task ->
            Thread(task, "sidekick-native").apply { isDaemon = true }
        }
        sender = Executors.newSingleThreadExecutor { task -> Thread(task, "sidekick-send").apply { isDaemon = true } }
        // A cold start by a share: the intent that started the activity.
        holdShare(activity.intent)
    }

    // A share while the app runs (the activity is single-task, so it arrives here).
    override fun handleOnNewIntent(intent: Intent) {
        super.handleOnNewIntent(intent)
        if (holdShare(intent)) notifyListeners(EVENT_SHARE_RECEIVED, JSObject())
    }

    override fun handleOnResume() {
        super.handleOnResume()
        // Push: a distributor may have been installed or the endpoint lost since the last time.
        SidekickRuntime.get(context).ensurePush()
        // Read Today again for the widget unless it was read a moment ago.
        TodaySync.onAppForeground(context)
    }

    override fun handleOnDestroy() {
        SidekickRuntime.get(context).removePairingLostListener(onPairingLost)
        SidekickRuntime.get(context).removeOutboxListener(onOutboxRan)
        executor?.shutdownNow()
        sender?.shutdownNow()
        super.handleOnDestroy()
    }

    @PluginMethod
    fun request(call: PluginCall) = runBound(call) { generation ->
        val query = queryOf(call)
        val body = objectArgument(call, "body")?.toString()
        val method = call.getString("method")
        val path = call.getString("path")
        // The pairing the page called under (fixed when the call arrived, see runBound): a failure without an answer
        // hands it to the page (see queuePurchase), and the request is refused if the pairing changed while it waited.
        val answer = try {
            SidekickRuntime.get(context).offlineReads.request(
                method = method,
                path = path,
                query = query,
                bodyJson = body,
                idempotencyKey = call.getString("idempotencyKey"),
            )
        } catch (e: CompanionException) {
            throw if (e.code == "network" || e.code == "timeout") CompanionException(e.code, e.beforeSend, generation) else e
        }
        val response = answer.response
        if (method == "POST" && path != null && TASK_WRITE.matches(path) && response.status in 200..299) {
            TodaySync.requestSync(context)
        }
        val result = JSObject().put("status", response.status).put("body", parseJson(response.body))
        answer.cachedAtMillis?.let { result.put("cachedAt", it) }
        result
    }

    /**
     * Adds a photo to a journal day: `{ journalDate, photo, thumbnail, altText?, idempotencyKey }` with the two JPEG files
     * as base64 (the page has shrunk them). The multipart form is built in [CompanionClient.uploadJournalPhoto]; the
     * answer is the server's, as for `request`. Not queued: a photo needs the network, and the page keeps the file and
     * its key. Nothing in the call is logged.
     */
    @PluginMethod
    fun uploadJournalPhoto(call: PluginCall) = runBound(call) { generation ->
        val answer = try {
            client.uploadJournalPhoto(
                journalDate = call.getString("journalDate"),
                photo = decodeBase64(call.getString("photo")),
                thumbnail = decodeBase64(call.getString("thumbnail")),
                caption = call.getString("altText"),
                idempotencyKey = call.getString("idempotencyKey"),
            )
        } catch (e: CompanionException) {
            throw if (e.code == "network" || e.code == "timeout") CompanionException(e.code, e.beforeSend, generation) else e
        }
        JSObject().put("status", answer.status).put("body", parseJson(answer.body))
    }

    /** The bytes of a base64 text the page sent, or `bad_request` when it is none. */
    private fun decodeBase64(text: String?): ByteArray {
        if (text == null) throw CompanionException("bad_request")
        return try {
            Base64.decode(text, Base64.NO_WRAP)
        } catch (_: IllegalArgumentException) {
            throw CompanionException("bad_request")
        }
    }

    /**
     * Queues a shopping purchase the page could not send: `{ itemId, version, purchased, idempotencyKey }` (the key of
     * the attempt that got no answer) and the `generation` that attempt's rejection carried: the purchase is queued only
     * while that pairing is still the current one, so a late failure from before an unpair never reaches the queue of a
     * new pairing. Resolves `{ queued, purchased? }`: `purchased` is the state that will be sent (an
     * entry already queued for the item wins). The queue is sent as soon as a network exists, also with the app closed.
     * The item's `name` and `listId` may come with it: they are kept with the purchase and not sent, and
     * `queuedWrites().failed` gives them back if the server refuses it.
     */
    @PluginMethod
    fun queuePurchase(call: PluginCall) = run(call) {
        val itemId = call.getString("itemId")?.lowercase()
        val version = call.getInt("version")
        val purchased = call.getBoolean("purchased")
        val key = RequestPolicy.checkIdempotencyKey(call.getString("idempotencyKey"))
        val generation = call.data.optLong("generation", -1L)
        if (itemId == null || !UUID.matches(itemId) || version == null || version < 1 || purchased == null || key == null ||
            generation < 0
        ) {
            throw CompanionException("bad_request")
        }
        val about = JSONObject()
        call.getString("name")?.trim()?.takeIf { it.isNotEmpty() }?.let { about.put("title", it) }
        call.getString("listId")?.lowercase()?.takeIf { UUID.matches(it) }?.let { about.put("listId", it) }
        val queued = SidekickRuntime.get(context).today.enqueuePurchase(
            generation,
            itemId,
            version,
            purchased,
            key,
            about.takeIf { it.length() > 0 }?.toString(),
        )
        val entry = queued.entry
        if (entry == null) {
            JSObject().put("queued", false)
        } else {
            TodaySync.requestSync(context)
            JSObject().put("queued", true).put("purchased", entry.purchased)
        }
    }

    /**
     * Takes back a purchase that waits in the outbox: `{ itemId }`. Resolves `{ takenBack, undoQueued }`. `takenBack`: it left
     * the queue unsent (nothing was requested). `undoQueued`: it was being sent or had been tried (the server may have it), so
     * the opposite purchase is queued behind it and a sync is requested; the row then waits with the other state. Both false
     * when none waits or the phone is not paired.
     */
    @PluginMethod
    fun takeBackPurchase(call: PluginCall) = run(call) {
        val itemId = call.getString("itemId")?.lowercase()
        if (itemId == null || !UUID.matches(itemId)) throw CompanionException("bad_request")
        val taken = SidekickRuntime.get(context).today.takeBackPurchase(itemId)
        if (taken == TakeBack.UNDO_QUEUED) TodaySync.requestSync(context)
        JSObject().put("takenBack", taken == TakeBack.REMOVED).put("undoQueued", taken == TakeBack.UNDO_QUEUED)
    }

    /**
     * Queues items the page could not add: `{ listId, body: { items, merge_duplicates? }, idempotencyKey }` (the key of the
     * attempt that got no answer) and the `generation` that attempt's rejection carried, bound as for [queuePurchase].
     * Resolves `{ queued }`; the same key queued again is the same add.
     */
    @PluginMethod
    fun queueShoppingAdd(call: PluginCall) = run(call) {
        val listId = call.getString("listId")?.lowercase()
        val body = objectArgument(call, "body")
        val key = RequestPolicy.checkIdempotencyKey(call.getString("idempotencyKey"))
        val generation = call.data.optLong("generation", -1L)
        val items = body?.optJSONArray("items")
        if (listId == null || !UUID.matches(
                listId,
            ) || body == null || items == null || items.length() < 1 || items.length() > MAX_ADD_ITEMS ||
            key == null || generation < 0
        ) {
            throw CompanionException("bad_request")
        }
        val queued = SidekickRuntime.get(context).today.enqueueShoppingAdd(generation, listId, body.toString(), key)
        if (queued.entry == null) {
            JSObject().put("queued", false)
        } else {
            TodaySync.requestSync(context)
            JSObject().put("queued", true)
        }
    }

    /**
     * Queues a record write the page could not send: `{ kind, subjectId?, version?, body, idempotencyKey }` with `kind` the
     * name of the tool (`create_task`, `update_task`, `update_project`, `write_journal_entry`, `update_journal_entry`,
     * `capture_to_library`), the
     * `body` the page built for the route (an edit's carries its `version`), the key of the attempt that got no answer and the
     * `generation` that attempt's rejection carried, bound as for [queuePurchase]. An edit names the row (`subjectId`, a
     * UUID) and the `version` it rests on. A journal write and a library capture are kept encrypted. Resolves `{ queued }`; the same key queued again
     * is the same write. `queued: false` also when the row already has a different edit waiting that cannot be folded in.
     */
    @PluginMethod
    fun queueRecordWrite(call: PluginCall) = run(call) {
        val kind = OutboxKind.ofWire(call.getString("kind"))?.takeIf { it in RECORD_KINDS } ?: throw CompanionException("bad_request")
        val key = RequestPolicy.checkIdempotencyKey(call.getString("idempotencyKey"))
        val generation = call.data.optLong("generation", -1L)
        val body = objectArgument(call, "body")
        val subject = if (kind.keyed) Outbox.NEW_SUBJECT else call.getString("subjectId")?.lowercase()
        val version = if (kind.keyed) 0 else call.getInt("version")
        val validEdit = kind.keyed || (subject != null && UUID.matches(subject) && version != null && version >= 1)
        if (body == null || key == null || generation < 0 || subject == null || !validEdit) throw CompanionException("bad_request")
        val queued = SidekickRuntime.get(context).today.enqueueRecordWrite(generation, kind, subject, version ?: 0, body.toString(), key)
        if (queued.entry == null) {
            JSObject().put("queued", false)
        } else {
            TodaySync.requestSync(context)
            JSObject().put("queued", true)
        }
    }

    /**
     * The text the page kept in `slot` with [keepText]: `{ text }`, or `{}` when there is none. The text is opaque here
     * (the page owns its shape: journal drafts, open writes, an AI plan's review). It is read from a file encrypted with a
     * Keystore key, so a Keystore that cannot answer rejects the call (it is not "no text"). Nothing of it is logged.
     */
    @PluginMethod
    fun readText(call: PluginCall) = runBound(call) { generation ->
        val text = keptSlot(call).read(generation)
        if (text == null) JSObject() else JSObject().put("text", text)
    }

    /**
     * Keeps `{ text }` in `slot`, encrypted on the phone and erased with the pairing's data; it replaces the slot's earlier
     * text. Empty text erases it and its key. Resolves `{ kept }`: false when the text is over the size limit (the earlier
     * text is then untouched), the write failed, or the pairing the call arrived under has ended since. Bound like
     * [queueRecordWrite]: a keep that waited in the pool never writes the file, or makes its key, again after the pairing's
     * data was erased. Nothing of the text is logged.
     */
    @PluginMethod
    fun keepText(call: PluginCall) = runBound(call) { generation ->
        val text = call.getString("text") ?: throw CompanionException("bad_request")
        JSObject().put("kept", keptSlot(call).keep(text, generation))
    }

    /** The slot the call names; one that does not exist is a bad request. */
    private fun keptSlot(call: PluginCall): KeptText {
        val slot = SidekickRuntime.get(context).keptTexts.slot(call.getString("slot") ?: "")
        return slot ?: throw CompanionException("bad_request")
    }

    /**
     * The writes waiting in the queue: `{ purchases: [{ itemId, purchased }], adds: [{ listId, key, queuedAt, items,
     * mergeDuplicates }], failed: [{ key, kind: "add" | "purchase", reason: "expired" | "rejected", queuedAt, listId? / items? for
     * an add, itemId? / purchased? / title? / listId? for a purchase }] }`. `failed` are the writes that will not be sent unless the user retries
     * them ([retryQueuedWrite]) or removes them ([removeQueuedWrite]). `completions: [{ taskId, queuedAt }]` are the Task
     * ticks (from the widget or the app) not yet sent, so a room can draw those Tasks as done. No network.
     */
    @PluginMethod
    fun queuedWrites(call: PluginCall) = run(call) {
        val today = SidekickRuntime.get(context).today
        val purchases = JSONArray()
        for (entry in today.queuedPurchases()) {
            purchases.put(JSObject().put("itemId", entry.subjectId).put("purchased", entry.purchased))
        }
        val adds = JSONArray()
        for (entry in today.queuedShoppingAdds()) {
            val body = try {
                JSONObject(entry.payload ?: continue)
            } catch (_: JSONException) {
                continue // not ours to show; the drain still sends it and the server decides
            }
            adds.put(
                JSObject()
                    .put("listId", entry.subjectId)
                    .put("key", entry.idempotencyKey)
                    .put("queuedAt", entry.createdAtMillis)
                    .put("items", body.optJSONArray("items") ?: JSONArray())
                    .put("mergeDuplicates", body.optBoolean("merge_duplicates", false)),
            )
        }
        val failed = JSONArray()
        for (entry in today.failedWrites()) failed.put(failedRow(entry, today.canRetryFailedWrite(entry)))
        val records = JSONArray()
        for (entry in today.queuedRecordWrites()) {
            val body = bodyOf(entry) ?: continue // not ours to show; the drain still sends it and the server decides
            val row = JSObject()
                .put("key", entry.idempotencyKey)
                .put("kind", entry.kind.wire)
                .put("queuedAt", entry.createdAtMillis)
                .put("body", body)
            if (!entry.kind.keyed) row.put("subjectId", entry.subjectId)
            records.put(row)
        }
        val completions = JSONArray()
        for (entry in today.queuedCompletions()) {
            completions.put(JSObject().put("taskId", entry.subjectId).put("queuedAt", entry.createdAtMillis))
        }
        JSObject().put("purchases", purchases).put("adds", adds).put("failed", failed).put("completions", completions)
            .put("records", records)
    }

    /** Puts a failed write (by its `key`) back in the queue to be sent again; resolves `{ retried }`. */
    @PluginMethod
    fun retryQueuedWrite(call: PluginCall) = run(call) {
        val key = RequestPolicy.checkIdempotencyKey(call.getString("key")) ?: throw CompanionException("bad_request")
        val retried = SidekickRuntime.get(context).today.retryFailedWrite(key)
        if (retried) TodaySync.requestSync(context)
        JSObject().put("retried", retried)
    }

    /** Removes a failed write (by its `key`) for good; resolves `{ removed }`. */
    @PluginMethod
    fun removeQueuedWrite(call: PluginCall) = run(call) {
        val key = RequestPolicy.checkIdempotencyKey(call.getString("key")) ?: throw CompanionException("bad_request")
        JSObject().put("removed", SidekickRuntime.get(context).today.discardFailedWrite(key))
    }

    /**
     * What this phone holds that the server has not taken, by kind and count and without its content: `{ waiting: { <kind>: n },
     * failed: { <kind>: n }, lostTaps, damaged }` ([LeftOnPhone]); `damaged` also when a text the page kept cannot be read.
     * Rejects with "unavailable" when a queue or a kept text cannot be read now: that is not the same as nothing. No network.
     */
    @PluginMethod
    fun leftOnPhone(call: PluginCall) = run(call) { leftOnPhone() }

    /**
     * Sends what waits now, with the same run as the sync worker, and resolves [leftOnPhone] as it is afterwards with
     * `answered`: whether the server answered every request of the run. False when it could not be reached or asked to be
     * tried later; what waits is then still there and the worker goes on trying. Calls queue behind each other ([sender]).
     */
    @PluginMethod
    fun sendWaiting(call: PluginCall) = submit(call, sender) {
        val runtime = SidekickRuntime.get(context)
        val outcome = TodaySyncRun(runtime.renewal, runtime.today, staleAfterMillis = 0L)
            .run(onlyIfStale = false) { TodaySync.scheduleRenewalRetry(context) }
        runtime.outboxRan()
        TodaySync.redraw(context)
        leftOnPhone().put("answered", outcome == SyncResult.UPDATED)
    }

    private fun leftOnPhone(): JSObject {
        val runtime = SidekickRuntime.get(context)
        val queued = runtime.today.leftOnPhone() ?: throw CompanionException("unavailable")
        val left = try {
            queued.withTexts(runtime.keptTexts)
        } catch (_: IOException) {
            throw CompanionException("unavailable")
        }
        return JSObject(left.toJson().toString())
    }

    /** The owner has seen `{ seen }` of the lost ticks and moves; resolves `{ forgotten }`. */
    @PluginMethod
    fun forgetLostTaps(call: PluginCall) = run(call) {
        val seen = call.getInt("seen")?.takeIf { it > 0 } ?: throw CompanionException("bad_request")
        JSObject().put("forgotten", SidekickRuntime.get(context).today.forgetLostTaps(seen))
    }

    /**
     * Resolves `{ share: { title, text, link? } }` for the text another app shared, or `{ pictures: { id, count, left } }`
     * for shared pictures, and clears it, or `{}` when there is none. The page takes it once it is ready to ask the owner
     * (after pairing), so a share that arrives first waits.
     */
    @PluginMethod
    fun takeShare(call: PluginCall) = run(call) {
        val result = JSObject()
        when (val shared = pendingShare.getAndSet(null)) {
            is Shared.Text -> {
                val share = JSObject().put("title", shared.content.title).put("text", shared.content.text)
                shared.content.link?.let { share.put("link", it) }
                result.put("share", share)
            }

            is Shared.Pictures -> {
                val id = takenCount.incrementAndGet()
                takenPictures[id] = shared.pictures
                val pictures = JSObject().put("id", id).put("count", shared.pictures.addresses.size)
                result.put("pictures", pictures.put("left", shared.pictures.left))
            }

            null -> Unit
        }
        result
    }

    /**
     * Resolves `{ data }`, the base64 of picture `index` of the taken share `id`. Rejects with "not_found" for a share
     * the page was never given, "too_large" for more than [SharedPictures.MAX_PIXELS] pixels and "bad_request" for a
     * picture that cannot be read or whose file is too large.
     */
    @PluginMethod
    fun readSharedPicture(call: PluginCall) = run(call) {
        val held = call.getInt("id")?.let { takenPictures[it] } ?: throw CompanionException("not_found")
        val address = call.getInt("index")?.let { held.addresses.getOrNull(it) } ?: throw CompanionException("bad_request")
        val bytes = context.contentResolver.openInputStream(Uri.parse(address))?.use {
            SharedPictures.readBounded(it, SharedPictures.MAX_BYTES)
        } ?: throw CompanionException("bad_request")
        val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, size)
        if (SharedPictures.tooManyPixels(size.outWidth, size.outHeight)) throw CompanionException("too_large")
        JSObject().put("data", Base64.encodeToString(bytes, Base64.NO_WRAP))
    }

    /**
     * Keeps the share in [intent], if it is one, and takes it out of the activity's intent so that a restore of the
     * activity does not offer the same thing again. Returns whether a share was kept.
     */
    private fun holdShare(intent: Intent?): Boolean {
        if (intent == null || SharedContent.isReplay(intent.action, intent.flags, restored = false)) return false
        val shared = sharedText(intent) ?: sharedPictures(intent) ?: return false
        pendingShare.set(shared)
        activity.intent = Intent()
        return true
    }

    private fun sharedText(intent: Intent): Shared? = SharedContent.parse(
        intent.action,
        intent.type,
        (intent.getStringExtra(Intent.EXTRA_SUBJECT) ?: intent.getStringExtra(Intent.EXTRA_TITLE)),
        intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString(),
    )?.let(Shared::Text)

    private fun sharedPictures(intent: Intent): Shared? {
        val uris = if (intent.action == SharedPictures.ACTION_SEND_MULTIPLE) {
            IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
        } else {
            listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
        }
        val streams = uris.map { SharedStream(it.scheme, it.authority, it.toString()) }
        return SharedPictures.parse(intent.action, intent.type, streams, context.packageName)?.let(Shared::Pictures)
    }

    private sealed interface Shared {
        data class Text(val content: SharedContent) : Shared
        data class Pictures(val pictures: SharedPictures) : Shared
    }

    /**
     * Asks the owner for their fingerprint, or the screen lock, before a decision the page guards (`reason`: send,
     * approve, run, erase or revoke; [DecisionConfirmation]). Resolves `{ confirmed: true }` or `{ confirmed: false,
     * reason: "canceled" | "no_lock" }`. A check on this phone only: nothing is sent to the server and nothing is stored.
     */
    @PluginMethod
    fun confirmDecision(call: PluginCall) {
        val reason = ConfirmReason.parse(call.getString("reason"))
        val host = activity as? FragmentActivity
        if (reason == null) {
            call.reject("bad_request", "bad_request")
        } else if (host == null) {
            call.reject("unavailable", "unavailable")
        } else {
            val texts = WidgetLocale.localized(host, WidgetLocaleStore(host).get())
            bridge.executeOnMainThread {
                DecisionConfirmation.ask(host, texts, reason) { answer ->
                    call.resolve(
                        when (answer) {
                            Confirmation.Confirmed -> JSObject().put("confirmed", true)
                            is Confirmation.Declined -> JSObject().put("confirmed", false).put("reason", answer.reason)
                        },
                    )
                }
            }
        }
    }

    /** The page says Today changed. Never fails: the widget is a convenience, not part of the page's work. */
    @PluginMethod
    fun widgetRefresh(call: PluginCall) {
        TodaySync.requestSync(context)
        call.resolve()
    }

    /**
     * The app's language ("sv" or "en", its own setting) for the widget's texts. Saved, then the widget is redrawn. Any
     * other tag is a bad request and changes nothing.
     */
    @PluginMethod
    fun setLocale(call: PluginCall) {
        val tag = WidgetLocale.parse(call.getString("tag"))
        if (tag == null) {
            call.reject("bad_request", "bad_request")
            return
        }
        WidgetLocaleStore(context).set(tag)
        PushChannels.create(context)
        TodaySync.redraw(context)
        call.resolve()
    }

    @PluginMethod
    fun pair(call: PluginCall) = run(call) {
        val status = statusObject(client.pair(call.getString("serverUrl"), call.getString("pairingSecret")))
        SidekickRuntime.get(context).ensurePush()
        status
    }

    /** Whether push can work: a distributor (the ntfy app) is installed, the server has the endpoint, the permission. */
    @PluginMethod
    fun pushStatus(call: PluginCall) = run(call) {
        val push = SidekickRuntime.get(context).push.status()
        JSObject()
            .put("distributor", push.distributor)
            .put("registered", push.registered)
            .put("permission", push.permission.name.lowercase())
    }

    /** Opens Android's notification settings for Sidekick (the permission was refused, so only the owner can turn it on). */
    @PluginMethod
    fun openNotificationSettings(call: PluginCall) = onMainThread(call) { SystemLinks.openNotificationSettings(it) }

    /** Asks for the notification permission and the distributor's endpoint again (the question is still open). */
    @PluginMethod
    fun requestNotificationPermission(call: PluginCall) {
        SidekickRuntime.get(context).ensurePush()
        call.resolve()
    }

    /** Opens the ntfy app's store page: the market app first, F-Droid's page in a browser as the fallback. */
    @PluginMethod
    fun openNtfyInstall(call: PluginCall) = onMainThread(call) {
        SystemLinks.openStore(it, SystemLinks.NTFY_PACKAGE, SystemLinks.NTFY_FALLBACK_URI)
    }

    /**
     * Hands `text` (an instruction the owner pressed for) to Claude's app, else to the share sheet; nothing is sent by it.
     * `{ opened }` says which of the two came up: `claude | list`.
     */
    @PluginMethod
    fun shareToClaude(call: PluginCall) {
        val text = call.getString("text")
        if (text == null || !SystemLinks.isShareable(text)) {
            call.reject("bad_request", "bad_request")
            return
        }
        bridge.executeOnMainThread {
            val opened = SystemLinks.shareToClaude(activity ?: context, text)
            if (opened == null) call.reject("unavailable", "unavailable") else call.resolve(JSObject().put("opened", opened.wire))
        }
    }

    /**
     * The device as the phone knows it: `{ paired, name?, pairedAt?, expiresAt?, enabledRooms?, ownerTimeZone?, pushEnabled? }` (ISO 8601). Read locally and refreshed
     * from `GET /device` when the server answers; without a network the stored values are returned.
     */
    @PluginMethod
    fun deviceStatus(call: PluginCall) = run(call) {
        val device = client.deviceStatus()
        val result = JSObject().put("paired", device.paired)
        device.name?.let { result.put("name", it) }
        device.pairedAt?.let { result.put("pairedAt", it) }
        device.expiresAt?.let { result.put("expiresAt", it) }
        device.enabledRooms?.let { result.put("enabledRooms", JSONArray(it)) }
        device.ownerTimeZone?.let { result.put("ownerTimeZone", it) }
        device.pushEnabled?.let { result.put("pushEnabled", it) }
        result
    }

    /**
     * Asks the server to push a test reminder to this phone: `{ outcome, retryAfterSeconds? }` with outcome one of
     * `queued | rate_limited | no_subscription | disabled | offline | unpaired`. Never rejects for those cases.
     */
    @PluginMethod
    fun sendTestPush(call: PluginCall) = runBound(call) {
        val result = client.sendTestPush()
        val answer = JSObject().put("outcome", result.outcome.wire)
        result.retryAfterSeconds?.let { answer.put("retryAfterSeconds", it) }
        answer
    }

    @PluginMethod
    fun status(call: PluginCall) = run(call) { statusObject(client.status()) }

    @PluginMethod
    fun unpair(call: PluginCall) = run(call) {
        // While the pairing still stands: the last moment a waiting deletion of health data can reach the server.
        val healthLeft = SidekickRuntime.get(context).health.beforeUnpair().isNotEmpty()
        JSObject().put("serverRevoked", client.unpair()).put("healthLeft", healthLeft)
    }

    private fun run(call: PluginCall, work: () -> JSObject) = submit(call, work = work)

    /**
     * Like [run], for a call that uses the pairing's credential: the pairing generation is fixed here, when the call
     * arrives, and [work] runs pinned to it. A call that waited in the pool while the phone was unpaired and paired
     * again is refused with `not_paired` rather than sent with the new pairing; [work] gets the generation.
     */
    private fun runBound(call: PluginCall, work: (Long) -> JSObject) {
        submit(call, work = SidekickRuntime.get(context).generation.bindNow(work))
    }

    private fun submit(call: PluginCall, pool: ExecutorService? = executor, work: () -> JSObject) {
        if (pool == null) {
            call.reject("unavailable", "unavailable")
            return
        }
        pool.execute {
            try {
                call.resolve(work())
            } catch (e: CompanionException) {
                val generation = e.generation
                if (generation ==
                    null
                ) {
                    call.reject(e.code, e.code)
                } else {
                    call.reject(e.code, e.code, JSObject().put("generation", generation))
                }
            } catch (_: Exception) {
                call.reject("internal", "internal")
            }
        }
    }

    /** Starts an activity on the main thread; rejects with "unavailable" when no app could open it. */
    private fun onMainThread(call: PluginCall, open: (android.content.Context) -> Boolean) {
        bridge.executeOnMainThread {
            if (open(activity ?: context)) call.resolve() else call.reject("unavailable", "unavailable")
        }
    }

    private fun objectArgument(call: PluginCall, name: String): JSObject? {
        if (!call.data.has(name) || call.data.isNull(name)) return null
        return call.getObject(name) ?: throw CompanionException("bad_request")
    }

    /** `query`: strings or lists of strings by key; anything else is a bad request. */
    private fun queryOf(call: PluginCall): Map<String, List<String>>? {
        val raw = objectArgument(call, "query") ?: return null
        val query = LinkedHashMap<String, List<String>>()
        for (key in raw.keys()) {
            query[key] = when (val value = raw.opt(key)) {
                is String -> listOf(value)
                is JSONArray -> List(value.length()) { value.opt(it) as? String ?: throw CompanionException("bad_request") }
                else -> throw CompanionException("bad_request")
            }
        }
        return query
    }

    private fun parseJson(text: String): Any = if (text.isBlank()) {
        JSONObject.NULL
    } else {
        try {
            JSONTokener(text).nextValue() ?: JSONObject.NULL
        } catch (_: JSONException) {
            JSONObject.NULL
        }
    }

    private fun statusObject(status: PairingStatus): JSObject {
        val result = JSObject().put("paired", status.paired)
        status.serverHost?.let { result.put("serverHost", it) }
        status.deviceLabel?.let { result.put("deviceLabel", it) }
        status.enabledRooms?.let { result.put("enabledRooms", JSONArray(it)) }
        status.ownerTimeZone?.let { result.put("ownerTimeZone", it) }
        return result
    }

    private companion object {
        const val EVENT_PAIRING_LOST = "pairingLost"
        const val EVENT_QUEUE_CHANGED = "queueChanged"
        const val EVENT_SHARE_RECEIVED = "shareReceived"

        val UUID = Regex("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
        const val THREADS = 4

        /** The writes `queueRecordWrite` takes. */
        val RECORD_KINDS = setOf(
            OutboxKind.TASK_CREATE,
            OutboxKind.TASK_EDIT,
            OutboxKind.PROJECT_EDIT,
            OutboxKind.JOURNAL_CREATE,
            OutboxKind.JOURNAL_EDIT,
            OutboxKind.LIBRARY_CAPTURE,
        )

        /** The server takes at most 50 items per add (`AddItemsBody`). */
        const val MAX_ADD_ITEMS = 50

        /** A completion or reopening of one Task, which changes what Today lists. */
        val TASK_WRITE = Regex("/companion/v1/tasks/[A-Za-z0-9_-]{1,64}/(complete|reopen)")
    }
}

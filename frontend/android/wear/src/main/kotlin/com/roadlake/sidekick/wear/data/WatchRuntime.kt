package com.roadlake.sidekick.wear.data

import android.app.KeyguardManager
import android.content.Context
import android.os.Build
import android.os.SystemClock
import android.util.Log
import com.roadlake.sidekick.companion.CompanionClient
import com.roadlake.sidekick.companion.KeystorePairingStore
import com.roadlake.sidekick.companion.PairingGeneration
import com.roadlake.sidekick.companion.PairingRequests
import com.roadlake.sidekick.companion.RenewalApi
import com.roadlake.sidekick.companion.TokenRenewal
import com.roadlake.sidekick.companion.UrlConnectionTransport
import com.roadlake.sidekick.companion.networkCheck
import com.roadlake.sidekick.today.AesGcmCipher
import com.roadlake.sidekick.today.ClearingPairingStore
import com.roadlake.sidekick.today.EncryptedTextStore
import com.roadlake.sidekick.today.FileTextStore
import com.roadlake.sidekick.today.KeystoreAesKeys
import com.roadlake.sidekick.today.OfflineReads
import com.roadlake.sidekick.today.Outbox
import com.roadlake.sidekick.today.TextStore
import com.roadlake.sidekick.today.TodayCache
import com.roadlake.sidekick.today.TodayRepository
import com.roadlake.sidekick.today.TodayState
import com.roadlake.sidekick.today.TodaySyncRun
import com.roadlake.sidekick.today.runAllOrThrow
import com.roadlake.sidekick.wear.BuildConfig
import com.roadlake.sidekick.wear.glance.Glance
import com.roadlake.sidekick.wear.glance.GlanceUpdates
import com.roadlake.sidekick.wear.pair.PairingFlow
import com.roadlake.sidekick.wear.pair.PairingSecret
import com.roadlake.sidekick.wear.pair.WatchPairing
import com.roadlake.sidekick.wear.sync.WatchSync
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.util.UUID

/** Where the watch stands with the server. */
enum class Connection {
    /** Not known yet: the stored pairing is being read. */
    UNKNOWN,
    UNPAIRED,
    PAIRED,
}

/**
 * The one set of objects the watch app, its worker, its Tile and its complication share: the same client, cache, outbox and
 * renewal as the phone app (:companion-core), over a pairing of the watch's own. The watch talks to the server itself;
 * nothing goes through the phone.
 *
 * Everything that could be read (the titles of Today, the copy of the shopping lists) is encrypted at rest with Keystore
 * keys, and erased with its key at every end of a pairing. The outbox holds ids, versions and days, no words.
 */
class WatchRuntime private constructor(context: Context) {
    private val app = context.applicationContext
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val generation = PairingGeneration()
    private val hasNetwork = networkCheck(app)
    private val http = UrlConnectionTransport(hasNetwork = hasNetwork)

    private fun file(name: String): TextStore = FileTextStore(File(app.noBackupFilesDir, "watch/$name"), onDeleteFailure = {
        Log.w(TAG, it)
    })

    private fun encrypted(name: String): TextStore {
        val keys = KeystoreAesKeys("sidekick_watch_$name")
        return EncryptedTextStore(file("$name.enc"), AesGcmCipher(keys, "sidekick.watch.$name".toByteArray(Charsets.UTF_8)), keys)
    }

    private val cache = TodayCache(encrypted("today"))
    private val outbox = Outbox(
        file("outbox.json"),
        onQuarantine = { Log.w(TAG, "outbox file could not be parsed; moved aside") },
        clock = System::currentTimeMillis,
    )

    /** The repository's second queue, for what is written in words. Nothing on the watch writes one yet. */
    private val words = Outbox(encrypted("words"), eraseWhenEmpty = true, clock = System::currentTimeMillis)

    private val pairings = ClearingPairingStore(
        delegate = KeystorePairingStore(app),
        clearLocalData = {
            runAllOrThrow(cache::erase, outbox::erase, words::erase, reads::erase, renewal::clearLocal, { WatchSync.cancel(app) })
        },
        changed = ::onPairingChanged,
        generation = generation,
        onLost = ::publish,
        onFailure = { Log.w(TAG, it) },
        marker = file("pairing-disconnected"),
    )

    val client: CompanionClient = CompanionClient(
        store = pairings,
        http = http,
        allowLocalCleartext = BuildConfig.DEBUG,
        onPairingLost = ::publish,
        generation = generation,
    )

    private val reads: OfflineReads = OfflineReads(client, encrypted("lists"), System::currentTimeMillis, generation)

    private val renewal: TokenRenewal = TokenRenewal(
        store = pairings,
        api = RenewalApi { client.renew() },
        retryState = file("renewal.json"),
        generation = generation,
        now = System::currentTimeMillis,
    )

    val repository = TodayRepository(
        client,
        cache,
        outbox,
        words,
        System::currentTimeMillis,
        newKey = ::newKey,
        generation = generation,
        rows = ROWS,
    )

    val shopping = WatchShopping(reads, repository, ::newKey)

    val syncRun = TodaySyncRun(renewal, repository, STALE_AFTER_MILLIS)

    val settings = WatchSettings(app)

    private val glances = GlanceUpdates(app)

    val pairing: PairingFlow = WatchPairing(
        requests = PairingRequests(http, BuildConfig.DEBUG),
        claim = { server, secret -> client.pair(server, secret) },
        isDeviceSecure = { app.getSystemService(KeyguardManager::class.java).isDeviceSecure },
        label = PairingSecret.label(Build.MANUFACTURER, Build.MODEL),
        newSecret = PairingSecret::create,
        allowLocalCleartext = BuildConfig.DEBUG,
        now = SystemClock::elapsedRealtime,
        wait = ::delay,
        io = { withContext(Dispatchers.IO) { it() } },
    )

    private val connectionState = MutableStateFlow(Connection.UNKNOWN)
    private val todayState = MutableStateFlow<WatchToday?>(null)
    private val syncedState = MutableStateFlow(0)
    private val refusedState = MutableStateFlow(false)

    val connection: StateFlow<Connection> = connectionState.asStateFlow()
    val today: StateFlow<WatchToday?> = todayState.asStateFlow()

    /** Counts the syncs that have ended; a screen that shows something else than Today reads it again when it changes. */
    val synced: StateFlow<Int> = syncedState.asStateFlow()

    /** A tick in a shopping list was refused since the user last saw it said. */
    val shoppingRefused: StateFlow<Boolean> = refusedState.asStateFlow()

    /** Reads what is stored (files and Keystore, so never on the main thread) and shows it. */
    fun publish() {
        scope.launch { show(repository.state()) }
    }

    /** What the Tile and the complication may show now. Reads files and the Keystore. */
    fun glance(): Glance = Glance.of(repository.state(), settings.hideTitles.value)

    fun setHideTitles(hide: Boolean) {
        settings.setHideTitles(hide)
        publish()
    }

    private fun show(state: TodayState) {
        glances.show(Glance.of(state, settings.hideTitles.value))
        todayState.value = WatchToday.of(state)
        connectionState.value = if (state == TodayState.NotPaired) Connection.UNPAIRED else Connection.PAIRED
    }

    /** Runs [work] off the main thread and shows what came of it. */
    fun act(work: WatchRuntime.() -> Unit) {
        scope.launch {
            work()
            show(repository.state())
        }
    }

    /** The app was opened: say at once when there is no network, and read Today again unless it was read a moment ago. */
    fun onForeground() = act {
        if (hasNetwork()) WatchSync.refresh(app) else repository.markOffline()
    }

    /** A worker has sent the queue and read Today. */
    fun onSynced() {
        if (shopping.dropRefused()) refusedState.value = true
        show(repository.state())
        syncedState.value++
    }

    fun shoppingRefusalSeen() {
        refusedState.value = false
    }

    private fun onPairingChanged() {
        publish()
        WatchSync.onPairingChanged(app)
    }

    companion object {
        private const val TAG = "SidekickWatch"

        /** The watch keeps ten rows of Today and no more; the rest is a count. */
        private const val ROWS = 10
        private const val STALE_AFTER_MILLIS = 60_000L

        private fun newKey() = "watch-" + UUID.randomUUID()

        @Volatile
        private var instance: WatchRuntime? = null

        fun get(context: Context): WatchRuntime =
            instance ?: synchronized(this) { instance ?: WatchRuntime(context).also { instance = it } }
    }
}

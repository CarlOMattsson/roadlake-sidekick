package com.roadlake.sidekick.attention

import android.annotation.SuppressLint
import android.app.NotificationManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.provider.Settings
import android.provider.Telephony
import android.service.notification.NotificationListenerService
import android.telecom.TelecomManager
import java.io.File
import java.util.TimeZone

/** What the app's screen is told. [report] is null on a phone that is too old. */
class Overview(val supported: Boolean, val status: Status, val report: Report?)

/**
 * The module's API for :app. One per process, shared with [AttentionListenerService]. Nothing here reaches the network,
 * and nothing acts on another app's notification. What touches the files is for a background thread.
 *
 * Android 10 and later: before that the ranking does not say when a notification made a sound, which is the number this
 * is about.
 */
class Attention private constructor(private val context: Context) {
    private val preferences = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)

    private val directory = File(context.noBackupFilesDir, "attention")

    private val protection = Protection(
        dialerPackage = { context.getSystemService(TelecomManager::class.java)?.defaultDialerPackage },
        rules = { rules.current()?.rules },
    )

    /**
     * The owner's rules. The protecting ones are part of the protection check, the collecting ones fill the digest and the
     * others only say what is suggested. Nothing acts on a notification.
     */
    val rules: RuleBook = RuleBook(
        directory,
        KeystoreAttentionCipher("rules"),
        { System.currentTimeMillis() },
        AttentionLog::event,
        // A protection deletes what is stored of it at once. A change of the rules is made off the main thread.
        changed = { history.rulesChanged(it) },
        // Without its protection no text may be kept. Called under the book's lock, so what was kept is deleted by the worker.
        losing = {
            historySettings.loseRules().also {
                worker.post { runCatching { history.tidy() }.onFailure { AttentionLog.event(AttentionEvent.CALLBACK_FAILED) } }
            }
        },
    )

    private val historySettings = PreferencesHistorySettings(preferences)

    private val settings = object : AttentionSettings {
        override var paused: Boolean
            get() = preferences.getBoolean(PAUSED, false)

            // commit(): "stop" must hold even if the process dies right after.
            @SuppressLint("ApplySharedPref")
            set(value) {
                preferences.edit().putBoolean(PAUSED, value).commit()
            }

        override var resumedAt: Long
            get() = preferences.getLong(RESUMED_AT, 0)

            @SuppressLint("ApplySharedPref")
            set(value) {
                preferences.edit().putLong(RESUMED_AT, value).commit()
            }
    }

    internal val controller = AttentionController(
        store = AttentionStore(directory, KeystoreAttentionCipher("counts")),
        settings = settings,
        protection = protection,
        zone = { TimeZone.getDefault() },
        clock = { System.currentTimeMillis() },
        log = AttentionLog::event,
    )

    internal val history: HistoryController = HistoryController(
        store = HistoryStore(File(directory, "history"), { KeystoreAttentionCipher(it) }, AttentionLog::event),
        preferences = historySettings,
        counting = settings,
        protection = protection,
        rules = { rules.current() },
        zone = { TimeZone.getDefault() },
        clock = { System.currentTimeMillis() },
        // :app schedules the digest and draws it: it hears this through its receiver of [DIGEST_CHANGED].
        changed = { context.sendBroadcast(Intent(DIGEST_CHANGED).setPackage(context.packageName)) },
    )

    /** What the owner can do about a source. */
    val guidance = Guidance(
        controller = controller,
        rules = rules,
        opened = OpenedSettings(directory, KeystoreAttentionCipher("opened"), { System.currentTimeMillis() }, AttentionLog::event),
        // What is on screen now is looked at again, or a tap on one that has just become protected would be counted.
        protectionAdded = { listener?.resync() },
    )

    /** Events are counted and written off the main thread, in the order they came. */
    internal val worker = Handler(HandlerThread("sidekick-attention").apply { start() }.looper)

    /** The listener Android has bound, while it is bound. */
    @Volatile
    internal var listener: AttentionListenerService? = null

    private val component = ComponentName(context, AttentionListenerService::class.java)

    val supported: Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q

    fun overview(): Overview {
        if (!supported) return Overview(false, Status.ACCESS_MISSING, null)
        val granted = accessGranted()
        val status = controller.status(granted)
        return Overview(true, status, controller.report(granted, Telephony.Sms.getDefaultSmsPackage(context)))
    }

    /**
     * Asks Android to bind the listener again when it should be there and is not (an app update, memory), and takes its
     * snapshot again when the counts could not be read at the connection. While stopped, only tidies what is stored.
     */
    fun reconnect() {
        if (!supported) return
        // Also finishes a deletion, lets expired entries go and has the digest scheduled.
        worker.post { runCatching { history.tidy() }.onFailure { AttentionLog.event(AttentionEvent.CALLBACK_FAILED) } }
        if (controller.paused) return tidy()
        if (!accessGranted()) return history.disconnected(granted = false)
        val bound = listener
        if (bound == null) {
            NotificationListenerService.requestRebind(component)
        } else if (controller.needsSnapshot) {
            bound.resync()
        }
    }

    /** Off the main thread: reading the counts opens the key store. */
    internal fun tidy() {
        worker.post { runCatching { controller.tidy() }.onFailure { AttentionLog.event(AttentionEvent.CALLBACK_FAILED) } }
    }

    /** Stops collecting without taking back Android's access. */
    fun stop() {
        controller.stop()
        listener?.requestUnbind()
    }

    fun start() {
        controller.start()
        if (!supported || !accessGranted()) return
        val bound = listener
        if (bound == null) NotificationListenerService.requestRebind(component) else bound.resync()
    }

    /**
     * What was collected: the counts, the history and their keys. The owner's rules and the list of opened settings stay. False
     * when something could not be removed.
     */
    fun deleteCollected(): Boolean {
        val historyDeleted = history.delete()
        val deleted = controller.deleteAll() && historyDeleted
        // Count from now on: what is on screen is remembered, so that it is not counted as new.
        listener?.resync()
        return deleted
    }

    /**
     * Everything (ADR-017 section 2): what was collected, and the owner's rules and opened settings with their keys. The
     * history is off afterwards, and before the rules go: they hold what the owner protected.
     */
    fun deleteCollectedAndRules(): Boolean {
        val off = history.turnOff()
        val collected = deleteCollected()
        return off && guidance.erase() && collected
    }

    // The history and the digest (ADR-017 section 2), for the screens.

    val historyOn: Boolean get() = history.on

    /** Turning it off deletes what was collected. False when something could not be removed or removed first. */
    fun setHistory(on: Boolean): Boolean = if (on) supported && history.turnOn() else history.turnOff()

    /** What was collected; the history stays on. */
    fun deleteHistory(): Boolean = history.delete()

    val digestTimes: DigestTimes get() = history.times

    /** False when they could not be saved. */
    fun setDigestTimes(times: DigestTimes): Boolean = history.setTimes(times)

    /** The owner has read that the rules were lost. */
    fun rulesLostSeen(): Boolean = historySettings.rulesLostSeen()

    /** What was collected for a digest, grouped by source. Null when it cannot be read now. */
    fun digest(): List<DigestGroup>? = history.digest()

    /** One kept entry, to make a task of: empty once it is gone, null when it cannot be read now. */
    fun collectedEntry(id: String): List<DigestGroup>? = history.entry(id)

    /** Notes that the owner saved a task from the entry, if it still says what was read. */
    fun noteTaskMade(id: String, revision: String): Boolean = history.noteTaskMade(id, revision)

    /** The package of a collected notification that is still kept, to open its app; null once it is gone. */
    fun appOf(id: String): String? = history.appOf(id)

    fun digestStatus(): DigestStatus {
        val granted = supported && accessGranted()
        val report = if (supported) controller.report(granted, null) else null
        val today = epochDay(System.currentTimeMillis(), TimeZone.getDefault())
        return DigestStatus(
            supported = supported,
            accessGranted = granted,
            listener = if (supported) controller.status(granted) else Status.ACCESS_MISSING,
            history = history.state(),
            lastEventAt = history.lastEventAt,
            lastDigestAt = history.lastDigestAt,
            waiting = history.waiting(),
            gaps = report?.gaps.orEmpty().filter { it.to == null || epochDay(it.to, TimeZone.getDefault()) == today },
            rulesPaused = rules.current()?.paused == true,
            rulesLost = historySettings.rulesLost,
            full = history.full,
            storeProblem = history.writeFailed || report?.storeProblem == true,
            times = history.times,
        )
    }

    // The digest's notification and its timing, which :app owns.

    /** Posts the digest that is due through [show]; see [HistoryController.runDigest]. The [owner]'s zone comes from :app. */
    fun runDigest(owner: TimeZone, show: (slot: Long, count: Int) -> Boolean) {
        history.runDigest(owner, show)
        history.runSnoozeReturn(show)
    }

    fun nextDigestRunAt(owner: TimeZone): Long? = history.nextRunAt(owner)

    fun nextDigestTimeAt(owner: TimeZone): Long? = history.nextTimeAt(owner)

    fun snoozeDigest() = history.snooze()

    fun digestSnoozeEndsAt(): Long? = history.snoozeEndsAt()

    fun shownDigestCount(): Int? = history.shownCount()

    /** The app and channel of a source in the report, or null when it is not known. */
    fun sourceOf(id: String): SourceRef? = controller.sourceOf(id)

    /** Android's own screen where notification access is given and taken back. */
    fun accessSettings(): Intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
            .putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, component.flattenToString())
    } else {
        Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
    }

    fun accessGranted(): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
        context.getSystemService(NotificationManager::class.java).isNotificationListenerAccessGranted(component)

    companion object {
        /** Sent within the app when the digest may be due at another time or hold something else. No extras. */
        const val DIGEST_CHANGED = "com.roadlake.sidekick.attention.DIGEST_CHANGED"

        private const val PREFERENCES = "sidekick_attention"
        private const val PAUSED = "paused"
        private const val RESUMED_AT = "resumed_at"

        @SuppressLint("StaticFieldLeak") // the application context only
        @Volatile
        private var instance: Attention? = null

        fun get(context: Context): Attention = instance ?: synchronized(this) {
            instance ?: Attention(context.applicationContext).also { instance = it }
        }
    }
}

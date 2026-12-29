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
 * and nothing acts on another app's notification.
 *
 * Android 10 and later: before that the ranking does not say when a notification made a sound, which is the number this
 * is about.
 */
class Attention private constructor(private val context: Context) {
    private val preferences = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)

    private val directory = File(context.noBackupFilesDir, "attention")

    /** The owner's rules. They are only tried on the counts: nothing acts on a notification. */
    val rules = RuleBook(directory, KeystoreAttentionCipher("rules"), { System.currentTimeMillis() }, AttentionLog::event)

    internal val controller = AttentionController(
        store = AttentionStore(directory, KeystoreAttentionCipher("counts")),
        settings = object : AttentionSettings {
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
        },
        protection = Protection(dialerPackage = { context.getSystemService(TelecomManager::class.java)?.defaultDialerPackage }),
        zone = { TimeZone.getDefault() },
        clock = { System.currentTimeMillis() },
        log = AttentionLog::event,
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
        if (controller.paused) return tidy()
        if (!accessGranted()) return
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

    /** What [rule] would have done to the last week. Null when the counts or the rules cannot be read. */
    fun preview(rule: Rule): Preview? = rules.current()?.let { controller.preview(rule, it.rules) }

    /** The counts and their key; the rules stay. False when something could not be removed. */
    fun deleteAll(): Boolean {
        val deleted = controller.deleteAll()
        // Count from now on: what is on screen is remembered, so that it is not counted as new.
        listener?.resync()
        return deleted
    }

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

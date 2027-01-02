package com.roadlake.sidekick.interruptions

import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.roadlake.sidekick.R
import com.roadlake.sidekick.attention.Attention
import com.roadlake.sidekick.attention.SourceRef
import com.roadlake.sidekick.widget.WidgetLocale
import com.roadlake.sidekick.widget.WidgetLocaleStore
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * The Capacitor plugin `SidekickAttention` (frontend/src/mobile/attention-native.ts is its TypeScript contract): the
 * screen's window on the `:attention` module (ADR-017). It is apart from `SidekickNative` because nothing here has
 * anything to do with the server: no request, no credential. Nothing is logged, and a rejection carries only a code.
 * [Handles] are read and written on the plugin's one thread only.
 */
@CapacitorPlugin(name = "SidekickAttention")
class SidekickAttentionPlugin : Plugin() {
    private lateinit var attention: Attention
    private val apps = AppNames(::unknownApp, ::appLabel)
    private lateinit var guidance: GuidanceJson
    private var executor: ExecutorService? = null

    override fun load() {
        attention = Attention.get(context)
        guidance = GuidanceJson(attention.guidance, apps)
        executor = Executors.newSingleThreadExecutor { task -> Thread(task, "sidekick-attention-ui").apply { isDaemon = true } }
        // Each start of the app checks the access and, if the listener should be there, asks for it (ADR-017 section 9).
        background { attention.reconnect() }
    }

    override fun handleOnDestroy() {
        executor?.shutdown()
        super.handleOnDestroy()
    }

    @PluginMethod
    fun overview(call: PluginCall) = answer(call) {
        attention.reconnect()
        val overview = guidance.addTo(overviewJson(attention.overview(), apps, guidance::source))
        JSObject(overview.put("digest", digestStatus()).toString())
    }

    @PluginMethod
    fun stop(call: PluginCall) = answer(call) {
        attention.stop()
        JSObject()
    }

    @PluginMethod
    fun start(call: PluginCall) = answer(call) {
        attention.start()
        JSObject()
    }

    @PluginMethod
    fun deleteAll(call: PluginCall) = answer(call) { JSObject().put("deleted", attention.deleteCollected()) }

    /** The counts, the history, the rules, the list of opened settings and all their keys. */
    @PluginMethod
    fun deleteEverything(call: PluginCall) = answer(call) { JSObject().put("deleted", attention.deleteCollectedAndRules()) }

    /** The owner's yes to keeping text, or taking it back, which deletes what was kept. */
    @PluginMethod
    fun setHistory(call: PluginCall) {
        val on = call.getBoolean("on")
        done(call) { on != null && attention.setHistory(on) }
    }

    /** What was kept so far; the history stays on. */
    @PluginMethod
    fun deleteHistory(call: PluginCall) = done(call) { attention.deleteHistory() }

    /** Minutes after midnight, the earlier one first. */
    @PluginMethod
    fun setDigestTimes(call: PluginCall) {
        val times = digestTimes(call.getInt("first"), call.getInt("second"))
        done(call) { times != null && attention.setDigestTimes(times) }
    }

    /** The owner has read that the rules were lost. */
    @PluginMethod
    fun rulesLostSeen(call: PluginCall) = done(call) { attention.rulesLostSeen() }

    /** While what was collected shows, Android 13 and newer draw no picture of the app among the recent ones. */
    @PluginMethod
    fun hideFromRecents(call: PluginCall) {
        val on = call.getBoolean("on") == true
        activity.runOnUiThread {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) activity.setRecentsScreenshotEnabled(!on)
            call.resolve()
        }
    }

    /** What was collected, with its text: the page shows it and sends it nowhere. */
    @PluginMethod
    fun digest(call: PluginCall) = answer(call) { JSObject(digestJson(attention.digest(), apps).toString()) }

    /**
     * One collected notification read again, as `digest` would show it, when the owner wants a task of it: no group once
     * it is gone. The page puts it in its own task form and nowhere else.
     */
    @PluginMethod
    fun collectedEntry(call: PluginCall) {
        val id = call.getString("id")
        answer(call) {
            val groups = if (id == null) emptyList() else attention.collectedEntry(id)
            JSObject(digestJson(groups, apps).toString())
        }
    }

    /**
     * The owner saved a task from it: the review says so, unless the text has changed since it was read. Nothing else
     * about the entry changes.
     */
    @PluginMethod
    fun noteTaskMade(call: PluginCall) {
        val id = call.getString("id")
        val revision = call.getString("revision")
        done(call) { id != null && revision != null && attention.noteTaskMade(id, revision) }
    }

    /** The app that a collected notification came from. The notification's own target is not kept. */
    @PluginMethod
    fun openCollected(call: PluginCall) {
        val id = call.getString("id")
        answer(call) {
            val app = id?.let { attention.appOf(it) }?.let { context.packageManager.getLaunchIntentForPackage(it) }
            if (app == null) JSObject().put("opened", false) else open(app)
        }
    }

    /** Android's screen where the owner gives or takes back notification access. */
    @PluginMethod
    fun openAccessSettings(call: PluginCall) = answer(call) {
        open(attention.accessSettings(), Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
    }

    /** The app's info page, where "Allow restricted settings" is for an APK installed outside a store. */
    @PluginMethod
    fun openAppInfo(call: PluginCall) = answer(call) {
        open(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null)))
    }

    /**
     * Android's settings for the channel of one source, or for its app when the source has no channel. What was opened is
     * noted, so that there is a way back; `entry` is that note.
     */
    @PluginMethod
    fun openSourceSettings(call: PluginCall) {
        val id = call.getString("id")
        answer(call) {
            val source = id?.let { attention.sourceOf(it) } ?: return@answer JSObject().put("opened", false)
            val result = open(*sourceSettings(source))
            if (result.getBool("opened") == true) {
                attention.guidance.noteOpened(source)?.let { result.put("entry", guidance.entryId(it)) }
            }
            result
        }
    }

    /** The same settings again, from the list of what was opened. */
    @PluginMethod
    fun openAgain(call: PluginCall) {
        val id = call.getString("id")
        answer(call) {
            val entry = guidance.openedAgain(id) ?: return@answer JSObject().put("opened", false)
            open(*sourceSettings(SourceRef(entry.packageName, entry.channelId)))
        }
    }

    /** Takes one entry out of that list. */
    @PluginMethod
    fun forgetOpened(call: PluginCall) {
        val id = call.getString("id")
        done(call) { guidance.forget(id) }
    }

    /** The rule the owner could confirm for a source, tried on the last week. It changes nothing. */
    @PluginMethod
    fun previewRule(call: PluginCall) {
        val source = call.getString("source")
        val whole = call.getBoolean("whole") == true
        val outcome = call.getString("outcome")
        answer(call) { JSObject(guidance.preview(source, whole, outcome).toString()) }
    }

    /** The rule of a preview, and no other. */
    @PluginMethod
    fun confirmRule(call: PluginCall) {
        val id = call.getString("id")
        done(call) { guidance.confirm(id) }
    }

    @PluginMethod
    fun removeRule(call: PluginCall) {
        val id = call.getString("id")
        done(call) { guidance.remove(id) }
    }

    /** Takes back the latest change of a rule. */
    @PluginMethod
    fun undoRule(call: PluginCall) = done(call) { attention.guidance.undo() }

    @PluginMethod
    fun pauseRules(call: PluginCall) {
        val paused = call.getBoolean("paused")
        done(call) { paused != null && attention.guidance.pause(paused) }
    }

    /** The rules, their history and the list of opened settings. The counts stay. */
    @PluginMethod
    fun deleteRules(call: PluginCall) = done(call) { attention.guidance.erase() }

    /** One plain notification of Sidekick's own, to see whether it reaches the watch. The listener ignores it. */
    @PluginMethod
    fun sendTestNotification(call: PluginCall) = answer(call) { JSObject().put("sent", AttentionTestNotification.send(context)) }

    private fun digestStatus() = digestStatusJson(
        attention.digestStatus(),
        nextAt = attention.nextDigestTimeAt(DigestSync.ownerZone(context)),
        allowed = DigestNotification.allowed(context),
    )

    private fun sourceSettings(source: SourceRef): Array<Intent> {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return emptyArray()
        val app = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, source.packageName)
        val channel = source.channelId ?: return arrayOf(app)
        val one = Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
            .putExtra(Settings.EXTRA_APP_PACKAGE, source.packageName)
            .putExtra(Settings.EXTRA_CHANNEL_ID, channel)
        return arrayOf(one, app)
    }

    /** The first of [intents] that the phone can open. */
    private fun open(vararg intents: Intent): JSObject {
        for (intent in intents) {
            try {
                context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                return JSObject().put("opened", true)
            } catch (_: ActivityNotFoundException) {
                // The next one.
            } catch (_: SecurityException) {
                // A settings screen this phone does not let an app open.
            }
        }
        return JSObject().put("opened", false)
    }

    private fun unknownApp(): String =
        WidgetLocale.localized(context, WidgetLocaleStore(context).get()).getString(R.string.attention_unknown_app)

    private fun appLabel(packageName: String): String? = try {
        val manager = context.packageManager
        manager.getApplicationLabel(manager.getApplicationInfo(packageName, 0)).toString()
    } catch (_: PackageManager.NameNotFoundException) {
        null
    }

    private fun done(call: PluginCall, block: () -> Boolean) = answer(call) { JSObject().put("done", block()) }

    private fun answer(call: PluginCall, block: () -> JSObject) {
        background {
            try {
                call.resolve(block())
            } catch (_: Exception) {
                call.reject("attention_failed", "attention_failed")
            }
        }
    }

    private fun background(block: () -> Unit) {
        executor?.execute(block)
    }
}

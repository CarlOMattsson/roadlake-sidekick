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
 */
@CapacitorPlugin(name = "SidekickAttention")
class SidekickAttentionPlugin : Plugin() {
    private lateinit var attention: Attention
    private var executor: ExecutorService? = null

    override fun load() {
        attention = Attention.get(context)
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
        JSObject(overviewJson(attention.overview(), unknownApp(), ::appLabel).toString())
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
    fun deleteAll(call: PluginCall) = answer(call) { JSObject().put("deleted", attention.deleteAll()) }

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

    /** Android's settings for the channel of one source, or for its app when the source has no channel. */
    @PluginMethod
    fun openSourceSettings(call: PluginCall) {
        val id = call.getString("id")
        answer(call) {
            val source = id?.let { attention.sourceOf(it) } ?: return@answer JSObject().put("opened", false)
            open(*sourceSettings(source))
        }
    }

    /** One plain notification of Sidekick's own, to see whether it reaches the watch. The listener ignores it. */
    @PluginMethod
    fun sendTestNotification(call: PluginCall) = answer(call) { JSObject().put("sent", AttentionTestNotification.send(context)) }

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

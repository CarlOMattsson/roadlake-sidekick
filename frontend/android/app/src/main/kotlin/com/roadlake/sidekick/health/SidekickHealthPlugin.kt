package com.roadlake.sidekick.health

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Build
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContract
import androidx.activity.result.contract.ActivityResultContracts
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.roadlake.sidekick.SidekickRuntime
import com.roadlake.sidekick.companion.CompanionException
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * The Capacitor plugin `SidekickHealth` (frontend/src/mobile/health-native.ts is its TypeScript contract): the screens'
 * window on the `:health` module (ADR-018). Nothing is logged, a value only goes to the page to be drawn, and a
 * rejection carries only a closed code.
 */
@CapacitorPlugin(name = "SidekickHealth")
class SidekickHealthPlugin : Plugin() {
    private lateinit var runtime: SidekickRuntime
    private var executor: ExecutorService? = null

    override fun load() {
        runtime = SidekickRuntime.get(context)
        executor = Executors.newSingleThreadExecutor { task -> Thread(task, "sidekick-health-ui").apply { isDaemon = true } }
    }

    override fun handleOnDestroy() {
        executor?.shutdown()
        super.handleOnDestroy()
    }

    @PluginMethod
    fun status(call: PluginCall) = answer(call) { statusJson() }

    @PluginMethod
    fun refresh(call: PluginCall) = answer(call) {
        runBlocking { runtime.health.refresh() }
        followUp()
        statusJson()
    }

    /**
     * Turning categories on asks Android for their permissions, all in one question; a switch stands whatever the answer,
     * and says so.
     */
    @PluginMethod
    fun setReading(call: PluginCall) {
        val categories = categoriesOf(call.getArray("categories"))
        val on = call.getBoolean("on")
        background(call) {
            if (categories == null || on == null) throw HealthException("bad_request")
            categories.forEach { runtime.health.setReading(it, on) }
            val wanted =
                if (on) runBlocking { categories.flatMap { runtime.health.permissionsToRequest(it) }.toSet() } else emptySet()
            if (wanted.isEmpty()) {
                call.resolve(statusJson())
            } else {
                ask(call, HealthConnect.permissionContract(), wanted) { answer(call) { statusJson() } }
            }
        }
    }

    @PluginMethod
    fun allow(call: PluginCall) {
        val purpose = call.getString("purpose")
        val version = call.getInt("version")
        changed(call) {
            if (purpose == null || version == null) throw HealthException("bad_request")
            runtime.health.allow(purpose, version)
        }
    }

    @PluginMethod
    fun pause(call: PluginCall) {
        val purpose = call.getString("purpose")
        val paused = call.getBoolean("paused")
        changed(call) {
            if (purpose == null || paused == null) throw HealthException("bad_request")
            runtime.health.pause(purpose, paused)
        }
    }

    @PluginMethod
    fun withdraw(call: PluginCall) {
        val purpose = call.getString("purpose")
        changed(call) { runtime.health.withdraw(purpose ?: throw HealthException("bad_request")) }
    }

    @PluginMethod
    fun deleteData(call: PluginCall) {
        val category = call.getString("category")
        changed(call) { runtime.health.deleteData(category ?: throw HealthException("bad_request")) }
    }

    /** The owner's answer about data the server holds after a restore. */
    @PluginMethod
    fun answerHeld(call: PluginCall) {
        val answer = call.getString("answer")
        changed(call) {
            if (answer != "keep" && answer != "delete") throw HealthException("bad_request")
            runBlocking { runtime.health.answerHeld(answer == "keep") }
        }
    }

    @PluginMethod
    fun recordCheckIn(call: PluginCall) {
        val instrument = call.getString("instrument")
        val version = call.getInt("version")
        val day = call.getString("day")
        val slot = call.getString("slot")
        val given = call.getObject("answers")
        answer(call) {
            val answers = answersOf(given)
            if (instrument == null || version == null || day == null || answers == null) throw HealthException("bad_request")
            val sent = runtime.health.recordCheckIn(instrument, version, day, slot, answers)
            questionDone(day, QuestionSlot.of(slot), skipped = false)
            JSObject().put("sent", sent)
        }
    }

    @PluginMethod
    fun deleteCheckIns(call: PluginCall) {
        val day = call.getString("day")
        answer(call) {
            runtime.health.deleteCheckIns(day ?: throw HealthException("bad_request"))
            JSObject()
        }
    }

    @PluginMethod
    fun questions(call: PluginCall) = answer(call) { questionsJson() }

    @PluginMethod
    fun setQuestions(call: PluginCall) {
        val given = call.getArray("questions")
        background(call) {
            val questions = questionsOf(given) ?: throw HealthException("bad_request")
            if (questions.isNotEmpty() && !runtime.health.featureOn()) throw HealthException("feature_off")
            runtime.healthQuestions.replace(questions)
            HealthQuestionSync.refresh(context)
            val mayAsk = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                questions.isNotEmpty() && !HealthQuestionNotification.allowed(context)
            if (mayAsk) {
                ask(call, ActivityResultContracts.RequestPermission(), Manifest.permission.POST_NOTIFICATIONS) {
                    answer(call) { questionsJson() }
                }
            } else {
                call.resolve(questionsJson())
            }
        }
    }

    @PluginMethod
    fun questionAnswered(call: PluginCall) {
        val day = call.getString("day")
        val slot = QuestionSlot.of(call.getString("slot"))
        val skipped = call.getBoolean("skipped") == true
        answer(call) {
            if (day == null || !DAY.matches(day) || slot == null) throw HealthException("bad_request")
            questionDone(day, slot, skipped)
            JSObject()
        }
    }

    /** The owner wants to be asked again after the questions paused themselves. */
    @PluginMethod
    fun resumeQuestions(call: PluginCall) = answer(call) {
        runtime.healthQuestions.resume()
        HealthQuestionSync.refresh(context)
        questionsJson()
    }

    @PluginMethod
    fun openSettings(call: PluginCall) = answer(call) {
        val intent = HealthConnect.settingsIntent(context)
        JSObject().put("opened", intent != null && open(intent))
    }

    private fun questionDone(day: String, slot: QuestionSlot?, skipped: Boolean) {
        val book = runtime.healthQuestions
        if (skipped && slot != null) book.skipped(day, slot) else book.answered(day, slot)
        if (slot != null) HealthQuestionNotification.cancel(context, slot)
        HealthQuestionSync.refresh(context)
    }

    private fun open(intent: Intent): Boolean = try {
        context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    } catch (_: ActivityNotFoundException) {
        false
    } catch (_: SecurityException) {
        false
    }

    /** The question's times and the repeated withdrawals follow every change. */
    private fun followUp() {
        HealthQuestionSync.refresh(context)
        if (runtime.health.withdrawalPending()) HealthWithdrawals.schedule(context)
    }

    private fun changed(call: PluginCall, block: () -> Unit) = answer(call) {
        try {
            block()
        } finally {
            followUp()
        }
        statusJson()
    }

    /** Android's own permission question; [after] runs on the plugin's thread when the owner has answered. */
    private fun <I, O> ask(call: PluginCall, contract: ActivityResultContract<I, O>, input: I, after: () -> Unit) {
        val host = activity as? ComponentActivity ?: return call.reject("health_failed", "health_failed")
        host.runOnUiThread {
            var launcher: ActivityResultLauncher<I>? = null
            val registered = host.activityResultRegistry.register(PERMISSION_KEY, contract) {
                launcher?.unregister()
                after()
            }
            launcher = registered
            try {
                registered.launch(input)
            } catch (_: ActivityNotFoundException) {
                registered.unregister()
                call.reject("health_failed", "health_failed")
            }
        }
    }

    private fun statusJson(): JSObject {
        val status = runBlocking { runtime.health.status() }
        val categories = JSONArray()
        for (category in status.categories) {
            val json = JSONObject()
                .put("category", category.category.wire)
                .put("reading", category.reading)
                .put("storage", category.storage.wire)
                .put("state", category.state.wire)
            category.latest?.let { json.put("latest", HealthJson.day(it)) }
            categories.put(json)
        }
        val json = JSONObject()
            .put("feature", if (status.feature) "on" else "off")
            .put("availability", status.availability.wire)
            .put("paired", status.paired)
            .put("categories", categories)
            .put("checkIns", JSONObject().put("storage", status.checkIns.wire))
            .put("deleting", JSONArray(status.deleting))
            .put("waiting", status.waiting)
            .put("held", status.held)
        return JSObject(json.toString())
    }

    private fun questionsJson(): JSObject {
        val questions = JSArray()
        runtime.healthQuestions.all().forEach { questions.put(HealthQuestionBook.encode(it)) }
        return JSObject()
            .put("questions", questions)
            .put("mode", runtime.healthQuestions.mode(System.currentTimeMillis(), runtime.ownerZone()).wire)
            .put("notificationsAllowed", HealthQuestionNotification.allowed(context))
    }

    private fun questionsOf(given: JSArray?): List<HealthQuestion>? {
        if (given == null || given.length() > QuestionSlot.entries.size) return null
        return (0 until given.length()).map { at ->
            given.optJSONObject(at)?.let(HealthQuestionBook::questionOf) ?: return null
        }
    }

    /** Null when the list is missing, empty or names something else than a category. */
    private fun categoriesOf(given: JSArray?): List<HealthCategory>? {
        if (given == null || given.length() == 0) return null
        return (0 until given.length()).map { HealthCategory.of(given.optString(it)) ?: return null }
    }

    private fun answersOf(given: JSObject?): Map<String, Int>? {
        if (given == null) return null
        return given.keys().asSequence().associateWith { given.opt(it) as? Int ?: return null }
    }

    private fun answer(call: PluginCall, block: () -> JSObject) = background(call) { call.resolve(block()) }

    private fun background(call: PluginCall, block: () -> Unit) {
        executor?.execute {
            try {
                block()
            } catch (e: HealthException) {
                call.reject(e.code, e.code)
            } catch (e: CompanionException) {
                call.reject(e.code, e.code)
            } catch (_: Exception) {
                call.reject("health_failed", "health_failed")
            }
        }
    }

    private companion object {
        const val PERMISSION_KEY = "sidekick-health-permission"
        val DAY = Regex("\\d{4}-\\d{2}-\\d{2}")
    }
}

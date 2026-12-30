package com.roadlake.sidekick.health

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import com.roadlake.sidekick.SidekickRuntime
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/** The app was opened: read and upload, when anything is on. Reading in the background is not done (ADR-018). */
object HealthRefresh {
    private val executor = Executors.newSingleThreadExecutor { task -> Thread(task, "sidekick-health").apply { isDaemon = true } }

    fun onAppOpened(context: Context) {
        val app = context.applicationContext
        executor.execute {
            try {
                val runtime = SidekickRuntime.get(app)
                if (!runtime.health.active()) return@execute
                runBlocking { runtime.health.refresh() }
                HealthQuestionSync.refresh(app)
                if (runtime.health.withdrawalPending()) HealthWithdrawals.schedule(app)
            } catch (_: Exception) {
                // Nothing is logged; the next time the app is opened tries again.
            }
        }
    }
}

/** Repeats a withdrawal made without a network until the server has confirmed that it has deleted. */
object HealthWithdrawals {
    private const val NAME = "sidekick-health-withdrawal"

    fun schedule(context: Context) {
        val request = OneTimeWorkRequestBuilder<WithdrawalWorker>()
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 1, TimeUnit.MINUTES)
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(NAME, ExistingWorkPolicy.REPLACE, request)
    }

    fun cancel(context: Context) {
        WorkManager.getInstance(context).cancelUniqueWork(NAME)
    }

    class WithdrawalWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
        override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
            if (SidekickRuntime.get(applicationContext).health.retryWithdrawals()) Result.success() else Result.retry()
        }
    }
}

/**
 * Wakes the daily question at the owner's times with WorkManager, which keeps the work over a restart of the phone and
 * asks for no exact-alarm permission: a sleeping phone may run it late, and a run too late asks nothing
 * ([HealthQuestionBook]). Nothing goes through a push service.
 */
object HealthQuestionSync {
    private const val SLOT = "slot"

    private fun name(slot: QuestionSlot) = "sidekick-health-question-${slot.wire}"

    private fun goneName(slot: QuestionSlot) = "sidekick-health-question-gone-${slot.wire}"

    /** After a change of the questions, the consent, the zone or the clock, and when the app is opened. */
    fun refresh(context: Context) {
        val runtime = SidekickRuntime.get(context)
        val work = WorkManager.getInstance(context)
        val on = runtime.health.checkInsOn()
        for (slot in QuestionSlot.entries) {
            val now = System.currentTimeMillis()
            val zone = runtime.ownerZone()
            // One that is due and not yet shown, the phone having slept, is asked at once.
            val at = when {
                !on -> null
                runtime.healthQuestions.due(slot, now, zone) != null -> now
                else -> runtime.healthQuestions.next(slot, now, zone)
            }
            if (at == null) {
                work.cancelUniqueWork(name(slot))
                HealthQuestionNotification.cancel(context, slot)
            } else {
                queue(work, slot, at, ExistingWorkPolicy.REPLACE)
            }
        }
    }

    fun cancel(context: Context) {
        val work = WorkManager.getInstance(context)
        for (slot in QuestionSlot.entries) {
            work.cancelUniqueWork(name(slot))
            work.cancelUniqueWork(goneName(slot))
            HealthQuestionNotification.cancel(context, slot)
        }
    }

    private fun queue(work: WorkManager, slot: QuestionSlot, at: Long, policy: ExistingWorkPolicy) {
        val request = OneTimeWorkRequestBuilder<QuestionWorker>()
            .setInitialDelay((at - System.currentTimeMillis()).coerceAtLeast(0), TimeUnit.MILLISECONDS)
            .setInputData(workDataOf(SLOT to slot.wire))
            .build()
        work.enqueueUniqueWork(name(slot), policy, request)
    }

    class QuestionWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
        override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
            val context = applicationContext
            val slot = QuestionSlot.of(inputData.getString(SLOT)) ?: return@withContext Result.success()
            val runtime = SidekickRuntime.get(context)
            // The server may have turned the features off since the app was last open; without an answer the last one holds.
            runtime.health.checkServer()
            if (!runtime.health.checkInsOn()) return@withContext Result.success()
            val now = System.currentTimeMillis()
            val zone = runtime.ownerZone()
            val work = WorkManager.getInstance(context)
            runtime.healthQuestions.due(slot, now, zone)?.let { due ->
                HealthQuestionNotification.show(context, due, now)
                // Counted as asked only if Android would show it.
                if (HealthQuestionNotification.allowed(context)) runtime.healthQuestions.shown(due.day, slot)
                // Before Android 8 a notification has no lifetime of its own.
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) removeLater(work, slot, due.until - now)
            }
            // Appended: replacing the work by this name would cancel the run that is queuing it.
            runtime.healthQuestions.next(slot, now, zone)?.let { queue(work, slot, it, ExistingWorkPolicy.APPEND_OR_REPLACE) }
            Result.success()
        }

        private fun removeLater(work: WorkManager, slot: QuestionSlot, delay: Long) {
            val request = OneTimeWorkRequestBuilder<GoneWorker>()
                .setInitialDelay(delay, TimeUnit.MILLISECONDS)
                .setInputData(workDataOf(SLOT to slot.wire))
                .build()
            work.enqueueUniqueWork(goneName(slot), ExistingWorkPolicy.REPLACE, request)
        }
    }

    class GoneWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
        override suspend fun doWork(): Result {
            QuestionSlot.of(inputData.getString(SLOT))?.let { HealthQuestionNotification.cancel(applicationContext, it) }
            return Result.success()
        }
    }
}

/** Android's word that the zone or the clock changed. Not exported: only the system and this app reach it. */
class HealthClockReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_TIMEZONE_CHANGED && intent.action != Intent.ACTION_TIME_CHANGED) return
        val pending = goAsync()
        thread(name = "sidekick-health-clock") {
            try {
                HealthQuestionSync.refresh(context.applicationContext)
            } catch (_: RuntimeException) {
                // The next change or opening of the app tries again.
            } finally {
                pending.finish()
            }
        }
    }
}

package com.roadlake.sidekick.wear.sync

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import com.roadlake.sidekick.companion.TokenRenewal
import com.roadlake.sidekick.today.SyncResult
import com.roadlake.sidekick.wear.data.WatchRuntime
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.concurrent.TimeUnit

/**
 * When the watch uses the network: when the app is opened, after something was ticked, when a glance (the Tile) finds the list
 * old, and every half hour while it is paired. There is no socket and no push to the watch. Every run is WorkManager's, so a
 * tick made without coverage is sent when there is some, also after the app was closed.
 */
object WatchSync {
    private const val SEND = "watch-send"
    private const val REFRESH = "watch-refresh"
    private const val PERIODIC = "watch-periodic"
    private const val RENEWAL_RETRY = "watch-renewal-retry"
    private const val KEY_ONLY_IF_STALE = "only_if_stale"
    private const val PERIOD_MINUTES = 30L

    private val needsNetwork = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
    private val spareTheBattery = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).setRequiresBatteryNotLow(true).build()

    /**
     * Sends the queue [delayMillis] from now. Each tap puts the time off again, so a few ticks in a row become one run. A run
     * that is already going finishes its requests: the queue itself decides what may be sent, not the worker.
     */
    fun send(context: Context, delayMillis: Long) {
        val request = once(onlyIfStale = false).setInitialDelay(delayMillis, TimeUnit.MILLISECONDS).build()
        WorkManager.getInstance(context).enqueueUniqueWork(SEND, ExistingWorkPolicy.REPLACE, request)
    }

    /** Reads Today again unless it was read a moment ago. */
    fun refresh(context: Context) {
        WorkManager.getInstance(context).enqueueUniqueWork(REFRESH, ExistingWorkPolicy.REPLACE, once(onlyIfStale = true).build())
    }

    /** A pairing began or ended. */
    fun onPairingChanged(context: Context) {
        val paired = WatchRuntime.get(context).client.status().paired
        val work = WorkManager.getInstance(context)
        if (!paired) return
        val periodic = PeriodicWorkRequestBuilder<Worker>(PERIOD_MINUTES, TimeUnit.MINUTES)
            .setConstraints(spareTheBattery)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 1, TimeUnit.MINUTES)
            .build()
        work.enqueueUniquePeriodicWork(PERIODIC, ExistingPeriodicWorkPolicy.KEEP, periodic)
        send(context, 0)
    }

    /** Drops everything that was planned for the pairing that ended. */
    fun cancel(context: Context) {
        val work = WorkManager.getInstance(context)
        listOf(SEND, REFRESH, PERIODIC, RENEWAL_RETRY).forEach(work::cancelUniqueWork)
    }

    private fun once(onlyIfStale: Boolean) = OneTimeWorkRequestBuilder<Worker>()
        .setConstraints(needsNetwork)
        .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS)
        .setInputData(workDataOf(KEY_ONLY_IF_STALE to onlyIfStale))

    /** As on the phone: a renewal that may have reached the server is asked again while the old credential still works. */
    private fun retryRenewal(context: Context) {
        val request = once(onlyIfStale = true).setInitialDelay(TokenRenewal.QUICK_RETRY_DELAY_MILLIS, TimeUnit.MILLISECONDS).build()
        WorkManager.getInstance(context).enqueueUniqueWork(RENEWAL_RETRY, ExistingWorkPolicy.REPLACE, request)
    }

    class Worker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
        override suspend fun doWork(): Result {
            val runtime = WatchRuntime.get(applicationContext)
            val outcome = withContext(Dispatchers.IO) {
                val ended = runtime.syncRun.run(inputData.getBoolean(KEY_ONLY_IF_STALE, false)) { retryRenewal(applicationContext) }
                runtime.onSynced()
                // A run that came before an undo window ended leaves that tick in the queue: come back for it.
                runtime.repository.nextSendAtMillis()?.let { send(applicationContext, (it - System.currentTimeMillis()).coerceAtLeast(0L)) }
                ended
            }
            return if (outcome == SyncResult.RETRY) Result.retry() else Result.success()
        }
    }
}

package com.roadlake.sidekick.interruptions

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import com.roadlake.sidekick.SidekickRuntime
import com.roadlake.sidekick.attention.Attention
import com.roadlake.sidekick.companion.OwnerZone
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.TimeZone
import java.util.concurrent.TimeUnit

/**
 * Wakes the digest at the owner's times with WorkManager, which keeps the work over a restart and asks for no alarm
 * permission: a phone that is asleep may run it late, and `:attention` then posts the one that is due. It needs no network.
 * What a run queues is in [DigestChain].
 */
object DigestSync {
    /** The input of a queued run that says which name it runs under. */
    private const val NAME = "name"

    /** After a change of anything: the times, the zone, the clock, the history or what the digest holds. */
    fun refresh(context: Context) {
        val attention = Attention.get(context)
        val work = WorkManager.getInstance(context)
        val at = attention.nextDigestRunAt(ownerZone(context))
        work.cancelAllWorkByTag(DigestChain.TIMES)
        work.cancelAllWorkByTag(DigestChain.SNOOZE)
        if (at == null) {
            DigestNotification.cancel(context)
            return
        }
        queue(work, DigestChain.TIMES, DigestChain.name(DigestChain.TIMES), at)
        attention.digestSnoozeEndsAt()?.let { queue(work, DigestChain.SNOOZE, DigestChain.name(DigestChain.SNOOZE), it) }
        attention.shownDigestCount()?.let { DigestNotification.update(context, it) }
    }

    private fun queue(work: WorkManager, tag: String, name: String, at: Long) {
        val request = OneTimeWorkRequestBuilder<DigestWorker>()
            .setInitialDelay((at - System.currentTimeMillis()).coerceAtLeast(0), TimeUnit.MILLISECONDS)
            .setInputData(workDataOf(NAME to name))
            .addTag(tag)
            .build()
        work.enqueueUniqueWork(name, ExistingWorkPolicy.REPLACE, request)
    }

    internal fun ownerZone(context: Context): TimeZone =
        OwnerZone.zoneOf(SidekickRuntime.get(context).client.status().ownerTimeZone, TimeZone.getDefault())

    class DigestWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
        override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
            val context = applicationContext
            val attention = { Attention.get(context) }
            DigestChain.run(
                running = inputData.getString(NAME),
                now = System::currentTimeMillis,
                digest = { attention().runDigest(ownerZone(context)) { slot, count -> DigestNotification.show(context, slot, count) } },
                nextTime = { attention().nextDigestTimeAt(ownerZone(context)) },
                snoozeEnd = { attention().digestSnoozeEndsAt() },
                stopped = { isStopped },
                cancel = { WorkManager.getInstance(context).cancelUniqueWork(it) },
                queue = { tag, name, at -> queue(WorkManager.getInstance(context), tag, name, at) },
            )
            Result.success()
        }
    }
}

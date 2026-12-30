package com.roadlake.sidekick.health

import android.annotation.SuppressLint
import android.content.Context
import android.health.connect.AggregateRecordsRequest
import android.health.connect.AggregateRecordsResponse
import android.health.connect.HealthConnectException
import android.health.connect.HealthConnectManager
import android.health.connect.TimeInstantRangeFilter
import android.health.connect.datatypes.ActivityIntensityRecord
import android.health.connect.datatypes.DataOrigin
import android.os.Build
import android.os.OutcomeReceiver
import android.os.ext.SdkExtensions
import kotlinx.coroutines.suspendCancellableCoroutine
import java.time.Duration
import java.time.Instant
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/**
 * Activity intensity, read from the platform's own Health Connect: the stable library does not have the type yet. It is
 * there from Android 16, and on Android 14 and 15 with system extension 16.
 */
internal object ActivityIntensity {
    private const val EXTENSION = 16

    fun supported(): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.BAKLAVA ||
        (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
                SdkExtensions.getExtensionVersion(Build.VERSION_CODES.UPSIDE_DOWN_CAKE) >= EXTENSION
            )

    @SuppressLint("NewApi") // supported() is checked by the caller; lint does not follow the extension version.
    suspend fun total(context: Context, range: Range, app: String?): Total? {
        val manager = context.getSystemService(HealthConnectManager::class.java) ?: return null
        val filter = TimeInstantRangeFilter.Builder()
            .setStartTime(Instant.ofEpochMilli(range.from))
            .setEndTime(Instant.ofEpochMilli(range.to))
            .build()
        val type = ActivityIntensityRecord.DURATION_TOTAL
        val request = AggregateRecordsRequest.Builder<Duration>(filter).addAggregationType(type)
        if (app != null) request.addDataOriginsFilter(DataOrigin.Builder().setPackageName(app).build())
        val response = suspendCancellableCoroutine { waiting ->
            val receiver = object : OutcomeReceiver<AggregateRecordsResponse<Duration>, HealthConnectException> {
                override fun onResult(result: AggregateRecordsResponse<Duration>) = waiting.resume(result)

                override fun onError(error: HealthConnectException) = waiting.resumeWithException(error)
            }
            manager.aggregate(request.build(), { it.run() }, receiver)
        }
        val sum = response.get(type) ?: return null
        return Total(sum.toMillis().toDouble(), response.getDataOrigins(type).map { it.packageName }.toSet())
    }
}

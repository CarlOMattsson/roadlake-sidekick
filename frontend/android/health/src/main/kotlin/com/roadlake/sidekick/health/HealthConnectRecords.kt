package com.roadlake.sidekick.health

import android.annotation.SuppressLint
import android.content.Context
import android.os.Build
import androidx.annotation.RequiresApi
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.aggregate.AggregateMetric
import androidx.health.connect.client.records.DistanceRecord
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.HeartRateVariabilityRmssdRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.RestingHeartRateRecord
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.metadata.DataOrigin
import androidx.health.connect.client.request.AggregateRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import java.time.Duration
import java.time.Instant
import kotlin.reflect.KClass

/**
 * [HealthRecords] over Health Connect. Below Android 9 it answers `old_android` without loading the library, whose own
 * minimum is above the app's. Only what a summary needs is taken from a record: its times, its app, and the stage or
 * kind; never its id, title, notes or route.
 */
internal class HealthConnectRecords(context: Context) : HealthRecords {
    private val appContext = context.applicationContext

    @get:RequiresApi(Build.VERSION_CODES.P)
    private val client by lazy { HealthConnectClient.getOrCreate(appContext) }

    override fun availability(): HealthAvailability {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return HealthAvailability.OLD_ANDROID
        return when (HealthConnectClient.getSdkStatus(appContext)) {
            HealthConnectClient.SDK_AVAILABLE -> HealthAvailability.AVAILABLE
            HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> HealthAvailability.NEEDS_UPDATE
            else -> HealthAvailability.MISSING
        }
    }

    override fun intensitySupported(): Boolean = ActivityIntensity.supported()

    override suspend fun granted(): Set<String> =
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) emptySet() else client.permissionController.getGrantedPermissions()

    override suspend fun total(metric: Metric, range: Range, app: String?): Total? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return null
        return when (metric) {
            Metric.STEPS -> aggregate(StepsRecord.COUNT_TOTAL, range, app) { it.toDouble() }

            Metric.DISTANCE_METRES -> aggregate(DistanceRecord.DISTANCE_TOTAL, range, app) { it.inMeters }

            Metric.EXERCISE_MILLIS ->
                aggregate(ExerciseSessionRecord.EXERCISE_DURATION_TOTAL, range, app) { it.toMillis().toDouble() }

            Metric.INTENSITY_MILLIS -> if (ActivityIntensity.supported()) ActivityIntensity.total(appContext, range, app) else null
        }
    }

    @RequiresApi(Build.VERSION_CODES.P)
    private suspend fun <T : Any> aggregate(metric: AggregateMetric<T>, range: Range, app: String?, value: (T) -> Double): Total? {
        val result = client.aggregate(
            AggregateRequest(setOf(metric), filter(range), app?.let { setOf(DataOrigin(it)) } ?: emptySet()),
        )
        val sum = result[metric] ?: return null
        return Total(value(sum), result.dataOrigins.map { it.packageName }.toSet())
    }

    @SuppressLint("NewApi") // [all] returns before it touches a record below Android 9.
    override suspend fun sleep(range: Range): List<SleepSession> = all(SleepSessionRecord::class, range) { record ->
        SleepSession(
            record.startTime.toEpochMilli(),
            record.endTime.toEpochMilli(),
            record.metadata.dataOrigin.packageName,
            record.stages.map { SleepStage(it.startTime.toEpochMilli(), it.endTime.toEpochMilli(), asleepStage(it.stage)) },
        )
    }

    @SuppressLint("NewApi") // [all] returns before it touches a record below Android 9.
    override suspend fun workouts(range: Range): List<Workout> = all(ExerciseSessionRecord::class, range) { record ->
        Workout(
            record.startTime.toEpochMilli(),
            record.endTime.toEpochMilli(),
            record.metadata.dataOrigin.packageName,
            kindOf(record.exerciseType),
        )
    }

    @SuppressLint("NewApi") // [all] returns before it touches a record below Android 9.
    override suspend fun restingHeartRate(range: Range): List<Sample> = all(RestingHeartRateRecord::class, range) { record ->
        Sample(record.time.toEpochMilli(), record.beatsPerMinute.toDouble(), record.metadata.dataOrigin.packageName)
    }

    @SuppressLint("NewApi") // [all] returns before it touches a record below Android 9.
    override suspend fun heartRateVariability(range: Range): List<Sample> = all(HeartRateVariabilityRmssdRecord::class, range) { record ->
        Sample(record.time.toEpochMilli(), record.heartRateVariabilityMillis, record.metadata.dataOrigin.packageName)
    }

    private suspend fun <T : Record, R> all(type: KClass<T>, range: Range, take: (T) -> R): List<R> {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return emptyList()
        val found = ArrayList<R>()
        var page: String? = null
        do {
            val response = client.readRecords(ReadRecordsRequest(type, filter(range), pageToken = page))
            response.records.forEach { found.add(take(it)) }
            page = response.pageToken
        } while (!page.isNullOrEmpty())
        return found
    }

    @RequiresApi(Build.VERSION_CODES.O)
    private fun filter(range: Range) = TimeRangeFilter.between(Instant.ofEpochMilli(range.from), Instant.ofEpochMilli(range.to))

    companion object {
        /** Null for a stage that says neither asleep nor awake. */
        fun asleepStage(stage: Int): Boolean? = when (stage) {
            SleepSessionRecord.STAGE_TYPE_SLEEPING,
            SleepSessionRecord.STAGE_TYPE_LIGHT,
            SleepSessionRecord.STAGE_TYPE_DEEP,
            SleepSessionRecord.STAGE_TYPE_REM,
            -> true

            SleepSessionRecord.STAGE_TYPE_AWAKE,
            SleepSessionRecord.STAGE_TYPE_AWAKE_IN_BED,
            SleepSessionRecord.STAGE_TYPE_OUT_OF_BED,
            -> false

            else -> null
        }

        fun kindOf(type: Int): ExerciseKind = when (type) {
            ExerciseSessionRecord.EXERCISE_TYPE_WALKING, ExerciseSessionRecord.EXERCISE_TYPE_HIKING -> ExerciseKind.WALK

            ExerciseSessionRecord.EXERCISE_TYPE_RUNNING, ExerciseSessionRecord.EXERCISE_TYPE_RUNNING_TREADMILL -> ExerciseKind.RUN

            ExerciseSessionRecord.EXERCISE_TYPE_BIKING, ExerciseSessionRecord.EXERCISE_TYPE_BIKING_STATIONARY -> ExerciseKind.CYCLE

            ExerciseSessionRecord.EXERCISE_TYPE_STRENGTH_TRAINING,
            ExerciseSessionRecord.EXERCISE_TYPE_WEIGHTLIFTING,
            ExerciseSessionRecord.EXERCISE_TYPE_CALISTHENICS,
            -> ExerciseKind.STRENGTH

            ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_POOL,
            ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_OPEN_WATER,
            -> ExerciseKind.SWIM

            else -> ExerciseKind.OTHER
        }
    }
}

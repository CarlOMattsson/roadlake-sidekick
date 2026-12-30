package com.roadlake.sidekick.health

import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.SleepSessionRecord
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** What the module asks of Android, and what it must not do with what it reads. */
class HealthBoundaryTest {
    private val manifest = File("src/main/AndroidManifest.xml").readText()
    private val sources = File("src/main/kotlin").walk().filter { it.extension == "kt" }.map { it.readText() }.joinToString()

    @Test
    fun `the manifest asks for exactly the read permissions that are used`() {
        val declared = Regex("android\\.permission\\.health\\.[A-Z_]+").findAll(manifest).map { it.value }.toSet()
        val used = HealthCategory.entries.flatMap { it.permissions(true) }.toSet()
        assertEquals(used, declared)
        assertTrue(declared.all { ".READ_" in it })
    }

    @Test
    fun `nothing is logged and no Google Play services are used`() {
        for (banned in listOf("android.util.Log", "println(", "printStackTrace", "java.util.logging", "com.google.android.gms")) {
            assertTrue(banned, banned !in sources)
        }
    }

    @Test
    fun `stages and exercise types map to the closed lists`() {
        assertEquals(true, HealthConnectRecords.asleepStage(SleepSessionRecord.STAGE_TYPE_DEEP))
        assertEquals(false, HealthConnectRecords.asleepStage(SleepSessionRecord.STAGE_TYPE_AWAKE_IN_BED))
        assertNull(HealthConnectRecords.asleepStage(SleepSessionRecord.STAGE_TYPE_UNKNOWN))
        assertEquals(ExerciseKind.WALK, HealthConnectRecords.kindOf(ExerciseSessionRecord.EXERCISE_TYPE_HIKING))
        assertEquals(ExerciseKind.STRENGTH, HealthConnectRecords.kindOf(ExerciseSessionRecord.EXERCISE_TYPE_WEIGHTLIFTING))
        assertEquals(ExerciseKind.OTHER, HealthConnectRecords.kindOf(ExerciseSessionRecord.EXERCISE_TYPE_OTHER_WORKOUT))
    }
}

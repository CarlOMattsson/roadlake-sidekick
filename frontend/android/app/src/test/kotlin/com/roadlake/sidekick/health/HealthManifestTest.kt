package com.roadlake.sidekick.health

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** The parts of the app that Android opens for the health features, and who may open them. */
class HealthManifestTest {
    private val manifest = File("src/main/AndroidManifest.xml").readText()

    private fun element(tag: String, name: String): String =
        Regex("<$tag\\b[^>]*android:name=\"$name\".*?</$tag>", RegexOption.DOT_MATCHES_ALL).find(manifest)!!.value

    @Test
    fun `the permission usage entry can be opened by the system only`() {
        val alias = element("activity-alias", "\\.health\\.ViewPermissionUsageActivity")
        assertTrue("android:permission=\"android.permission.START_VIEW_PERMISSION_USAGE\"" in alias)
        assertTrue("android.intent.category.HEALTH_PERMISSIONS" in alias)
        assertTrue("androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE" in element("activity", "\\.health\\.PermissionsRationaleActivity"))
    }

    @Test
    fun `the clock receiver is not exported`() {
        assertTrue("android:exported=\"false\"" in element("receiver", "\\.health\\.HealthClockReceiver"))
    }

    @Test
    fun `no exact alarm and no background reading is asked for`() {
        for (banned in listOf("SCHEDULE_EXACT_ALARM", "USE_EXACT_ALARM", "READ_HEALTH_DATA_IN_BACKGROUND")) {
            assertTrue(banned, banned !in manifest)
        }
    }
}

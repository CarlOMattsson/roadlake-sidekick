package com.roadlake.sidekick.attention

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * NB-01, NB-02 and NB-09, read from the sources: the module has no way to the network and one way to the log, and
 * neither it nor the app has a call that could touch another app's notification.
 */
class ModuleBoundaryTest {
    private fun sources(directory: String): List<File> {
        val files = File(directory).walk().filter { it.extension == "kt" || it.extension == "java" }.toList()
        assertTrue("no sources in $directory", files.isNotEmpty())
        return files
    }

    private fun offences(files: List<File>, pattern: Regex): List<String> = files.flatMap { file ->
        file.readLines().withIndex()
            .filter { pattern.containsMatchIn(it.value) }
            .map { "${file.name}:${it.index + 1}" }
    }

    /** NotificationListenerService's ways to remove, snooze, mark, silence or change. */
    private val touching = Regex(
        "cancelNotifications?\\b|cancelAllNotifications|snoozeNotification|setNotificationsShown|requestListenerHints|" +
            "requestInterruptionFilter|setInterruptionFilter|updateNotificationChannel|migrateNotificationFilter|setOnNotificationPostedTrim",
    )

    @Test
    fun `nothing can remove, snooze or silence a notification`() {
        assertEquals(emptyList<String>(), offences(sources("src/main") + sources("../app/src/main"), touching))
    }

    @Test
    fun `the pattern would catch such a call`() {
        for (call in listOf("cancelNotification(sbn.key)", "service.cancelAllNotifications()", "snoozeNotification(key, 1)")) {
            assertTrue(call, touching.containsMatchIn(call))
        }
    }

    @Test
    fun `the module imports nothing that reaches the network, the companion or a web view`() {
        val forbidden = Regex(
            "^\\s*import\\s+(java\\.net\\.|javax\\.net\\.|android\\.net\\.|android\\.webkit\\.|android\\.bluetooth\\.|okhttp3\\.|" +
                "com\\.getcapacitor\\.|com\\.roadlake\\.sidekick\\.(companion|core|today|push|widget)\\b)|\\bjava\\.net\\.",
        )
        assertEquals(emptyList<String>(), offences(sources("src/main"), forbidden))
    }

    @Test
    fun `only the coded logger logs or prints`() {
        val logging = Regex("\\bLog\\.[a-z]+\\(|\\bprintln\\(|\\bprint\\(|System\\.(out|err)|printStackTrace|android\\.util\\.Log")
        val files = sources("src/main").filter { it.name != "AttentionLog.kt" }
        assertEquals(emptyList<String>(), offences(files, logging))
    }

    @Test
    fun `the listener asks for the binding permission and no other`() {
        val manifest = File("src/main/AndroidManifest.xml").readText()
        assertTrue("uses-permission" !in manifest)
        assertTrue("android:permission=\"android.permission.BIND_NOTIFICATION_LISTENER_SERVICE\"" in manifest)
        assertTrue("android:exported=\"false\"" in manifest)
    }

    @Test
    fun `the counts stay in the no-backup directory and backups stay off`() {
        assertTrue("noBackupFilesDir" in File("src/main/kotlin/com/roadlake/sidekick/attention/Attention.kt").readText())
        assertTrue("android:allowBackup=\"false\"" in File("../app/src/main/AndroidManifest.xml").readText())
    }

    @Test
    fun `gradle knows that these tests read the app's sources, so a change there runs them again`() {
        assertTrue("inputs.dir(\"../app/src/main\")" in File("build.gradle").readText())
    }
}

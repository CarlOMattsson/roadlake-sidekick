package com.roadlake.sidekick.health

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.activity.result.contract.ActivityResultContract
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import com.roadlake.sidekick.companion.CompanionClient
import com.roadlake.sidekick.companion.PairingGeneration
import com.roadlake.sidekick.today.AesGcmCipher
import com.roadlake.sidekick.today.EncryptedTextStore
import com.roadlake.sidekick.today.FileTextStore
import com.roadlake.sidekick.today.KeystoreAesKeys
import com.roadlake.sidekick.today.TextStore
import java.io.File
import java.util.TimeZone

/** What the app needs of this module to put it together and to show Android's own screens. */
object HealthConnect {
    private const val PROVIDER = "com.google.android.apps.healthdata"

    /**
     * The controller over Health Connect, with its choices and readings sealed under Keystore keys in the no-backup
     * directory, each with a key of its own: a withdrawal destroys the readings' key and keeps the owner's switches.
     */
    fun controller(context: Context, client: CompanionClient, generation: PairingGeneration, zone: () -> TimeZone): HealthController =
        HealthController(
            HealthConnectRecords(context),
            CompanionHealthServer(client),
            sealed(context, "choices"),
            sealed(context, "readings"),
            generation,
            zone,
            System::currentTimeMillis,
        )

    /** The question times. They are settings, not health data, and are kept without a key. */
    fun questions(context: Context): HealthQuestionBook = HealthQuestionBook(plain(context, "questions.json"))

    /** Android's own permission screen for Health Connect's read permissions. */
    fun permissionContract(): ActivityResultContract<Set<String>, Set<String>> =
        PermissionController.createRequestPermissionResultContract()

    /** Health Connect's screen for the app's access, or where to get or update Health Connect; null below Android 9. */
    fun settingsIntent(context: Context): Intent? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return null
        return if (HealthConnectClient.getSdkStatus(context) == HealthConnectClient.SDK_AVAILABLE) {
            HealthConnectClient.getHealthConnectManageDataIntent(context)
        } else {
            Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$PROVIDER"))
        }
    }

    private fun plain(context: Context, name: String): TextStore =
        FileTextStore(File(context.applicationContext.noBackupFilesDir, "health/$name"))

    private fun sealed(context: Context, name: String): TextStore {
        val keys = KeystoreAesKeys("sidekick_health_${name}_v1")
        val cipher = AesGcmCipher(keys, "sidekick.health.$name.v1".toByteArray(Charsets.UTF_8))
        return EncryptedTextStore(plain(context, "$name.enc"), cipher, keys)
    }
}

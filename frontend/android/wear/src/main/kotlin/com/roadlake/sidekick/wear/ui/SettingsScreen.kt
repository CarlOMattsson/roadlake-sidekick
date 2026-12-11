package com.roadlake.sidekick.wear.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.wear.compose.material3.AlertDialog
import androidx.wear.compose.material3.AlertDialogDefaults
import androidx.wear.compose.material3.SwitchButton
import androidx.wear.compose.material3.Text
import com.roadlake.sidekick.wear.BuildConfig
import com.roadlake.sidekick.wear.R
import com.roadlake.sidekick.wear.data.WatchRuntime
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
fun SettingsRoute(runtime: WatchRuntime) {
    val hideTitles by runtime.settings.hideTitles.collectAsStateWithLifecycle()
    var host by remember { mutableStateOf("") }
    LaunchedEffect(Unit) { host = withContext(Dispatchers.IO) { runtime.client.status().serverHost.orEmpty() } }
    SettingsScreen(
        hideTitles = hideTitles,
        host = host,
        onHideTitles = runtime::setHideTitles,
        // The watch is cleared whatever the server answers; a device the server did not hear about is revoked there.
        onUnpair = { runtime.act { client.unpair() } },
    )
}

@Composable
fun SettingsScreen(hideTitles: Boolean, host: String, onHideTitles: (Boolean) -> Unit, onUnpair: () -> Unit) {
    var asking by remember { mutableStateOf(false) }
    WatchList {
        heading { stringResource(R.string.settings) }
        item {
            SwitchButton(
                checked = hideTitles,
                onCheckedChange = onHideTitles,
                modifier = rowModifier(),
                transformation = rowTransformation(),
                secondaryLabel = { Text(stringResource(R.string.hide_titles_detail)) },
                label = { Text(stringResource(R.string.hide_titles)) },
            )
        }
        action(onClick = { asking = true }) { stringResource(R.string.unpair) }
        if (host.isNotEmpty()) line { stringResource(R.string.paired_with, host) }
        line { stringResource(R.string.version, BuildConfig.VERSION_NAME) }
    }
    AlertDialog(
        visible = asking,
        onDismissRequest = { asking = false },
        title = { Text(stringResource(R.string.unpair_question), textAlign = TextAlign.Center) },
        text = { Text(stringResource(R.string.unpair_detail), textAlign = TextAlign.Center) },
        confirmButton = {
            AlertDialogDefaults.ConfirmButton(
                onClick = {
                    asking = false
                    onUnpair()
                },
            )
        },
        dismissButton = { AlertDialogDefaults.DismissButton(onClick = { asking = false }) },
    )
}

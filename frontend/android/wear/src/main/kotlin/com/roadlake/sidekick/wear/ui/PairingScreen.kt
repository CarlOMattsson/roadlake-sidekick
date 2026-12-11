package com.roadlake.sidekick.wear.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.CompactButton
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.Text
import com.roadlake.sidekick.wear.R
import com.roadlake.sidekick.wear.data.WatchRuntime
import com.roadlake.sidekick.wear.pair.PairingProblem
import com.roadlake.sidekick.wear.pair.PairingState
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

private const val MAX_ADDRESS = 200

@Composable
fun PairingRoute(runtime: WatchRuntime) {
    val scope = rememberCoroutineScope()
    var state by remember { mutableStateOf<PairingState>(PairingState.Enter()) }
    var attempt by remember { mutableStateOf<Job?>(null) }
    var address by rememberSaveable { mutableStateOf("") }
    PairingScreen(
        state = state,
        address = address,
        onAddress = { address = it.take(MAX_ADDRESS) },
        onPair = {
            attempt?.cancel()
            attempt = scope.launch { runtime.pairing.run(address) { state = it } }
        },
        onCancel = {
            attempt?.cancel()
            state = PairingState.Enter()
        },
    )
}

@Composable
fun PairingScreen(state: PairingState, address: String, onAddress: (String) -> Unit, onPair: () -> Unit, onCancel: () -> Unit) {
    when (state) {
        is PairingState.Enter -> AddressScreen(state.problem, address, onAddress, onPair)
        is PairingState.ShowCode -> CodeScreen(state, onCancel)
        is PairingState.Asking, is PairingState.Connecting, PairingState.Paired -> LoadingScreen()
    }
}

@Composable
private fun AddressScreen(problem: PairingProblem?, address: String, onAddress: (String) -> Unit, onPair: () -> Unit) {
    val focus = LocalFocusManager.current
    WatchList {
        heading { stringResource(R.string.pair_title) }
        problem?.let { line(spoken = true) { problemText(it) } }
        item {
            val label = stringResource(R.string.pair_address)
            BasicTextField(
                value = address,
                onValueChange = onAddress,
                singleLine = true,
                textStyle = MaterialTheme.typography.bodyMedium.copy(
                    color = MaterialTheme.colorScheme.onSurface,
                    textAlign = TextAlign.Center,
                ),
                cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
                keyboardOptions = KeyboardOptions(
                    capitalization = KeyboardCapitalization.None,
                    autoCorrectEnabled = false,
                    keyboardType = KeyboardType.Uri,
                    imeAction = ImeAction.Done,
                ),
                keyboardActions = KeyboardActions(onDone = { focus.clearFocus() }),
                modifier = Modifier.fillMaxWidth().semantics { contentDescription = label },
                decorationBox = { field ->
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 48.dp)
                            .background(MaterialTheme.colorScheme.surfaceContainer, MaterialTheme.shapes.large)
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                    ) {
                        if (address.isEmpty()) {
                            Text(
                                stringResource(R.string.pair_address_hint),
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                style = MaterialTheme.typography.bodyMedium,
                            )
                        }
                        field()
                    }
                },
            )
        }
        action(main = true, enabled = address.isNotBlank(), onClick = onPair) { stringResource(R.string.pair) }
        line { stringResource(R.string.pair_help) }
    }
}

/** The code, large, and the server it was asked of. The screen stays lit: the owner is reading it at the computer. */
@Composable
private fun CodeScreen(state: PairingState.ShowCode, onCancel: () -> Unit) {
    val view = LocalView.current
    DisposableEffect(Unit) {
        view.keepScreenOn = true
        onDispose { view.keepScreenOn = false }
    }
    ScreenScaffold {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically),
            modifier = Modifier.fillMaxSize().padding(start = 20.dp, top = 20.dp, end = 20.dp),
        ) {
            Text(stringResource(R.string.pair_code_title), style = MaterialTheme.typography.titleSmall, textAlign = TextAlign.Center)
            Text(
                state.code,
                style = MaterialTheme.typography.displaySmall.copy(fontFamily = FontFamily.Monospace),
                color = MaterialTheme.colorScheme.primary,
                maxLines = 1,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            )
            Text(
                state.host,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
                maxLines = 2,
            )
            CompactButton(onClick = onCancel, colors = ButtonDefaults.filledTonalButtonColors()) { Text(stringResource(R.string.cancel)) }
        }
    }
}

@Composable
private fun problemText(problem: PairingProblem): String = stringResource(
    when (problem) {
        PairingProblem.BAD_ADDRESS -> R.string.pair_bad_address
        PairingProblem.NO_SCREEN_LOCK -> R.string.pair_no_screen_lock
        PairingProblem.OFFLINE -> R.string.pair_offline
        PairingProblem.CLOSED -> R.string.pair_closed
        PairingProblem.NOT_SUPPORTED -> R.string.pair_not_supported
        PairingProblem.BUSY -> R.string.pair_busy
        PairingProblem.REFUSED -> R.string.pair_refused
        PairingProblem.EXPIRED -> R.string.pair_expired
        PairingProblem.STORAGE -> R.string.pair_storage
        PairingProblem.FAILED -> R.string.pair_failed
    },
)

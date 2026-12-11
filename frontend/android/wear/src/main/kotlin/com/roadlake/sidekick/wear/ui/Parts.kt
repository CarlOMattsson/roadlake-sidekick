package com.roadlake.sidekick.wear.ui

import android.text.format.DateFormat
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.wear.compose.foundation.lazy.TransformingLazyColumn
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnItemScope
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnScope
import androidx.wear.compose.foundation.lazy.rememberTransformingLazyColumnState
import androidx.wear.compose.material3.Button
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.CircularProgressIndicator
import androidx.wear.compose.material3.ListHeader
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.SurfaceTransformation
import androidx.wear.compose.material3.Text
import androidx.wear.compose.material3.lazy.TransformationSpec
import androidx.wear.compose.material3.lazy.rememberTransformationSpec
import androidx.wear.compose.material3.lazy.transformedHeight
import com.roadlake.sidekick.wear.R
import java.util.Date

/** How a row shrinks as it nears the curved edge of the glass; one for the whole list ([WatchList]). */
private val LocalRowShape = staticCompositionLocalOf<TransformationSpec> { error("a row belongs in a WatchList") }

/** The width and the height of a row, shrinking towards the edge of the glass. Every row of a [WatchList] has it. */
@Composable
fun TransformingLazyColumnItemScope.rowModifier(): Modifier = Modifier.fillMaxWidth().transformedHeight(this, LocalRowShape.current)

/** The same for the surface of the row and what is written on it. */
@Composable
fun TransformingLazyColumnItemScope.rowTransformation(): SurfaceTransformation = SurfaceTransformation(LocalRowShape.current)

/** Every screen of the app is one list: it scrolls with the crown and keeps its ends off the curve of the glass. */
@Composable
fun WatchList(content: TransformingLazyColumnScope.() -> Unit) {
    val state = rememberTransformingLazyColumnState()
    ScreenScaffold(scrollState = state, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 28.dp)) { padding ->
        CompositionLocalProvider(LocalRowShape provides rememberTransformationSpec()) {
            TransformingLazyColumn(
                state = state,
                contentPadding = padding,
                verticalArrangement = Arrangement.spacedBy(4.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                modifier = Modifier.fillMaxSize(),
                content = content,
            )
        }
    }
}

fun TransformingLazyColumnScope.heading(text: @Composable () -> String) = item {
    ListHeader(modifier = rowModifier(), transformation = rowTransformation()) {
        Text(text(), textAlign = TextAlign.Center, maxLines = 4, overflow = TextOverflow.Ellipsis)
    }
}

/** A line of text between the rows. A [spoken] one is read out when it appears: it tells what just happened. */
fun TransformingLazyColumnScope.line(spoken: Boolean = false, text: @Composable () -> String) = item {
    Text(
        text(),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        textAlign = TextAlign.Center,
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 4.dp)
            .semantics { if (spoken) liveRegion = LiveRegionMode.Polite },
    )
}

/** A row that does one thing, its name in the middle. A [main] one stands out; a screen has at most one. */
fun TransformingLazyColumnScope.action(
    main: Boolean = false,
    enabled: Boolean = true,
    onClick: () -> Unit,
    text: @Composable () -> String,
) = item {
    Button(
        onClick = onClick,
        enabled = enabled,
        colors = if (main) ButtonDefaults.buttonColors() else ButtonDefaults.filledTonalButtonColors(),
        modifier = rowModifier(),
        transformation = rowTransformation(),
    ) { Text(text(), textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth()) }
}

@Composable
fun LoadingScreen() {
    ScreenScaffold {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
    }
}

/** "Offline · 09:12": the list is the one that was read then. */
@Composable
fun offlineText(sinceMillis: Long): String {
    val clock = DateFormat.getTimeFormat(LocalContext.current).format(Date(sinceMillis))
    return if (sinceMillis > 0) stringResource(R.string.offline_since, clock) else stringResource(R.string.offline)
}

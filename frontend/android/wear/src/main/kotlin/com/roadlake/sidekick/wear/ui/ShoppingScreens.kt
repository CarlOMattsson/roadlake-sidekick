package com.roadlake.sidekick.wear.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.wear.compose.material3.CheckboxButton
import androidx.wear.compose.material3.FilledTonalButton
import androidx.wear.compose.material3.Text
import com.roadlake.sidekick.wear.R
import com.roadlake.sidekick.wear.data.ShoppingListItems
import com.roadlake.sidekick.wear.data.ShoppingListRow
import com.roadlake.sidekick.wear.data.ShoppingRead
import com.roadlake.sidekick.wear.data.ShoppingRow
import com.roadlake.sidekick.wear.data.WatchRuntime
import com.roadlake.sidekick.wear.sync.WatchSync
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** A few ticks in a row are sent together, and a slip can be taken back before anything is sent. */
private const val SEND_AFTER_MILLIS = 2_000L

@Composable
fun ListsRoute(runtime: WatchRuntime, openList: (String) -> Unit) {
    val synced by runtime.synced.collectAsStateWithLifecycle()
    var lists by remember { mutableStateOf<ShoppingRead<List<ShoppingListRow>>?>(null) }
    LaunchedEffect(synced) { lists = withContext(Dispatchers.IO) { runtime.shopping.lists() } }
    // One list is the common case, and then the choice would only be a tap in the way.
    val only = (lists as? ShoppingRead.Loaded)?.value?.singleOrNull()
    if (only != null) ListRoute(runtime, only.id) else ListsScreen(lists, openList)
}

@Composable
fun ListsScreen(lists: ShoppingRead<List<ShoppingListRow>>?, openList: (String) -> Unit) {
    if (lists == null) return LoadingScreen()
    WatchList {
        heading { stringResource(R.string.shopping) }
        when (lists) {
            is ShoppingRead.Loaded -> {
                lists.cachedAtMillis?.let { since -> line { offlineText(since) } }
                if (lists.value.isEmpty()) line { stringResource(R.string.shopping_no_lists) }
                items(lists.value.size, key = { lists.value[it].id }) { index ->
                    val list = lists.value[index]
                    FilledTonalButton(
                        onClick = { openList(list.id) },
                        modifier = rowModifier(),
                        transformation = rowTransformation(),
                        secondaryLabel = { Text(pluralStringResource(R.plurals.shopping_open, list.openCount, list.openCount)) },
                        label = { Text(list.name, textAlign = TextAlign.Start, maxLines = 2, overflow = TextOverflow.Ellipsis) },
                    )
                }
            }

            ShoppingRead.Offline -> line { stringResource(R.string.shopping_offline) }

            ShoppingRead.Unavailable -> line { stringResource(R.string.shopping_unavailable) }
        }
    }
}

@Composable
fun ListRoute(runtime: WatchRuntime, listId: String) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val synced by runtime.synced.collectAsStateWithLifecycle()
    val refused by runtime.shoppingRefused.collectAsStateWithLifecycle()
    var read by remember { mutableStateOf<ShoppingRead<ShoppingListItems>?>(null) }
    var rows by remember { mutableStateOf<List<ShoppingRow>>(emptyList()) }
    var notKept by remember { mutableStateOf(false) }
    // What was ticked while this list was open stays in view, so that a slip is easy to take back.
    var touched by rememberSaveable { mutableStateOf(emptyList<String>()) }

    LaunchedEffect(synced) {
        val (answer, drawn) = withContext(Dispatchers.IO) {
            val answer = runtime.shopping.items(listId)
            answer to if (answer is ShoppingRead.Loaded) runtime.shopping.rows(answer.value.items, touched.toSet()) else emptyList()
        }
        read = answer
        rows = drawn
    }
    ListScreen(read, rows, refused = refused, notKept = notKept) { row ->
        touched = touched - row.item.id + row.item.id
        runtime.shoppingRefusalSeen()
        scope.launch {
            val items = (read as? ShoppingRead.Loaded)?.value?.items.orEmpty()
            val keep = touched.toSet()
            withContext(Dispatchers.IO) {
                val kept = runtime.shopping.toggle(row)
                val drawn = runtime.shopping.rows(items, keep)
                if (kept) WatchSync.send(context, SEND_AFTER_MILLIS)
                kept to drawn
            }.let { (kept, drawn) ->
                notKept = !kept
                rows = drawn
            }
        }
    }
}

@Composable
fun ListScreen(
    read: ShoppingRead<ShoppingListItems>?,
    rows: List<ShoppingRow>,
    refused: Boolean,
    notKept: Boolean,
    onToggle: (ShoppingRow) -> Unit,
) {
    if (read == null) return LoadingScreen()
    WatchList {
        heading { (read as? ShoppingRead.Loaded)?.value?.name ?: stringResource(R.string.shopping) }
        if (refused) line(spoken = true) { stringResource(R.string.shopping_refused) }
        if (notKept) line(spoken = true) { stringResource(R.string.shopping_not_kept) }
        when (read) {
            is ShoppingRead.Loaded -> {
                read.cachedAtMillis?.let { since -> line { offlineText(since) } }
                if (rows.isEmpty()) line { stringResource(R.string.shopping_all_bought) }
                items(rows.size, key = { rows[it].item.id }) { index ->
                    val row = rows[index]
                    CheckboxButton(
                        checked = row.bought,
                        onCheckedChange = { onToggle(row) },
                        modifier = rowModifier(),
                        transformation = rowTransformation(),
                        secondaryLabel = row.item.detail?.let { detail ->
                            { Text(detail, maxLines = 1, overflow = TextOverflow.Ellipsis) }
                        },
                        label = {
                            Text(
                                row.item.name,
                                textAlign = TextAlign.Start,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                                textDecoration = if (row.bought) TextDecoration.LineThrough else null,
                            )
                        },
                    )
                }
            }

            ShoppingRead.Offline -> line { stringResource(R.string.shopping_offline) }

            ShoppingRead.Unavailable -> line { stringResource(R.string.shopping_unavailable) }
        }
    }
}

package com.roadlake.sidekick.wear.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import androidx.wear.compose.material3.AppScaffold
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.dynamicColorScheme
import androidx.wear.compose.navigation.SwipeDismissableNavHost
import androidx.wear.compose.navigation.composable
import androidx.wear.compose.navigation.rememberSwipeDismissableNavController
import com.roadlake.sidekick.wear.data.Connection
import com.roadlake.sidekick.wear.data.WatchRuntime
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private object Routes {
    const val TODAY = "today"
    const val TASK = "task"
    const val LISTS = "lists"
    const val LIST = "list"
    const val SETTINGS = "settings"
}

/** The whole watch app: the pairing until there is one, then Idag and what is reached from it. */
@Composable
fun WatchApp(openShopping: Boolean, onShoppingOpened: () -> Unit) {
    val context = LocalContext.current
    var runtime by remember { mutableStateOf<WatchRuntime?>(null) }
    // The first use reads the Keystore and files, which is no work for the main thread.
    LaunchedEffect(Unit) { runtime = withContext(Dispatchers.IO) { WatchRuntime.get(context) }.also { it.publish() } }
    MaterialTheme(colorScheme = dynamicColorScheme(context) ?: MaterialTheme.colorScheme) {
        AppScaffold {
            val ready = runtime
            if (ready == null) {
                LoadingScreen()
            } else {
                val connection by ready.connection.collectAsStateWithLifecycle()
                when (connection) {
                    Connection.UNKNOWN -> LoadingScreen()
                    Connection.UNPAIRED -> PairingRoute(ready)
                    Connection.PAIRED -> Rooms(ready, openShopping, onShoppingOpened)
                }
            }
        }
    }
}

@Composable
private fun Rooms(runtime: WatchRuntime, openShopping: Boolean, onShoppingOpened: () -> Unit) {
    val navigation = rememberSwipeDismissableNavController()
    SwipeDismissableNavHost(navController = navigation, startDestination = Routes.TODAY) {
        composable(Routes.TODAY) {
            TodayRoute(
                runtime,
                openTask = { navigation.open("${Routes.TASK}/$it") },
                openShopping = { navigation.open(Routes.LISTS) },
                openSettings = { navigation.open(Routes.SETTINGS) },
            )
        }
        composable("${Routes.TASK}/{id}") { entry ->
            TaskRoute(runtime, entry.arguments?.getString("id").orEmpty()) { navigation.popBackStack() }
        }
        composable(Routes.LISTS) { ListsRoute(runtime) { navigation.open("${Routes.LIST}/$it") } }
        composable("${Routes.LIST}/{id}") { entry -> ListRoute(runtime, entry.arguments?.getString("id").orEmpty()) }
        composable(Routes.SETTINGS) { SettingsRoute(runtime) }
    }
    // After the host, which has to have its graph first. Back from the lists leads to Today.
    LaunchedEffect(openShopping) {
        if (openShopping) {
            navigation.navigate(Routes.LISTS) { popUpTo(Routes.TODAY) }
            onShoppingOpened()
        }
    }
}

/** A second tap while the first screen is still opening must not open it twice. */
private fun NavHostController.open(route: String) = navigate(route) { launchSingleTop = true }

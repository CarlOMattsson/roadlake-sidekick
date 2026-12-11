package com.roadlake.sidekick.wear

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.lifecycleScope
import com.roadlake.sidekick.wear.data.WatchRuntime
import com.roadlake.sidekick.wear.ui.WatchApp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** The watch app's only activity. */
class WatchActivity : ComponentActivity() {
    /** The Tile's button was pressed: open the lists once, whatever was open. */
    private var openShopping by mutableStateOf(false)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState == null) read(intent)
        setContent { WatchApp(openShopping, onShoppingOpened = { openShopping = false }) }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        read(intent)
    }

    private fun read(intent: Intent) {
        if (intent.getStringExtra(EXTRA_OPEN) == SHOPPING) openShopping = true
    }

    override fun onStart() {
        super.onStart()
        lifecycleScope.launch {
            withContext(Dispatchers.IO) { WatchRuntime.get(this@WatchActivity) }.onForeground()
        }
    }

    companion object {
        /** Which room to open; the only one that can be named is [SHOPPING]. */
        const val EXTRA_OPEN = "open"
        const val SHOPPING = "shopping"
    }
}

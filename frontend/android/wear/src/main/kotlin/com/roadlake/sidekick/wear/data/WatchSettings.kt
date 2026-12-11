package com.roadlake.sidekick.wear.data

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** The watch's own settings. They name nothing of the owner's, so they outlive a pairing. */
class WatchSettings(context: Context) {
    private val preferences = context.getSharedPreferences("watch-settings", Context.MODE_PRIVATE)
    private val hidden = MutableStateFlow(preferences.getBoolean(HIDE_TITLES, false))

    /** The Tile shows how many tasks there are and no titles. */
    val hideTitles: StateFlow<Boolean> = hidden.asStateFlow()

    fun setHideTitles(value: Boolean) {
        preferences.edit().putBoolean(HIDE_TITLES, value).apply()
        hidden.value = value
    }

    private companion object {
        const val HIDE_TITLES = "hide_titles"
    }
}

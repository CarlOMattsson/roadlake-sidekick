package com.roadlake.sidekick.wear.glance

import android.content.ComponentName
import android.content.Context
import androidx.wear.tiles.TileService
import androidx.wear.watchface.complications.datasource.ComplicationDataSourceUpdateRequester

/**
 * Asks the system to draw the Tile and the complication again, only when what they show has changed: a request wakes the system,
 * and the Tile itself starts a sync when it finds the list old, which would otherwise go round for ever.
 */
class GlanceUpdates(private val context: Context) {
    private var drawn: Glance? = null

    @Synchronized
    fun show(glance: Glance) {
        val before = drawn
        drawn = glance
        // A list that was read again without a change is the same picture, with a newer time.
        if (before != null && before.withoutTime() == glance.withoutTime()) return
        TileService.getUpdater(context).requestUpdate(TodayTile::class.java)
        if (before == null || GlanceCount.of(before) != GlanceCount.of(glance)) {
            ComplicationDataSourceUpdateRequester.create(context, ComponentName(context, CountComplication::class.java)).requestUpdateAll()
        }
    }

    private fun Glance.withoutTime(): Glance = if (this is Glance.Day) copy(readAtMillis = 0) else this
}

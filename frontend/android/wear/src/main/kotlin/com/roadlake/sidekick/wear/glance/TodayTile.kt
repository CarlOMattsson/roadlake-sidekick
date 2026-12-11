package com.roadlake.sidekick.wear.glance

import android.text.format.DateFormat
import androidx.wear.protolayout.ActionBuilders
import androidx.wear.protolayout.DimensionBuilders.dp
import androidx.wear.protolayout.DimensionBuilders.expand
import androidx.wear.protolayout.LayoutElementBuilders.LayoutElement
import androidx.wear.protolayout.LayoutElementBuilders.TEXT_ALIGN_CENTER
import androidx.wear.protolayout.LayoutElementBuilders.TEXT_OVERFLOW_ELLIPSIZE
import androidx.wear.protolayout.ModifiersBuilders.Clickable
import androidx.wear.protolayout.TimelineBuilders.Timeline
import androidx.wear.protolayout.layout.column
import androidx.wear.protolayout.layout.spacer
import androidx.wear.protolayout.material3.ButtonDefaults.filledTonalButtonColors
import androidx.wear.protolayout.material3.MaterialScope
import androidx.wear.protolayout.material3.Typography
import androidx.wear.protolayout.material3.primaryLayout
import androidx.wear.protolayout.material3.text
import androidx.wear.protolayout.material3.textEdgeButton
import androidx.wear.protolayout.modifiers.clickable
import androidx.wear.protolayout.types.layoutString
import androidx.wear.tiles.Material3TileService
import androidx.wear.tiles.RequestBuilders.TileRequest
import androidx.wear.tiles.TileBuilders.Tile
import com.roadlake.sidekick.wear.R
import com.roadlake.sidekick.wear.WatchActivity
import com.roadlake.sidekick.wear.data.WatchRuntime
import com.roadlake.sidekick.wear.sync.WatchSync
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.Date

/**
 * Today at a glance: the first tasks and how many are left, or only the number when the owner hides titles. A tap opens the app;
 * the button opens the shopping lists, whose content the Tile never shows. It draws what is stored and waits for no network: a
 * list older than a quarter of an hour starts a sync, and the Tile is drawn again if that changed anything.
 */
class TodayTile : Material3TileService() {
    override suspend fun MaterialScope.tileResponse(requestParams: TileRequest): Tile {
        val glance = withContext(Dispatchers.IO) { WatchRuntime.get(this@TodayTile).glance() }
        if (isOld(glance, FRESH_MILLIS) || glance == Glance.NotRead) WatchSync.refresh(this@TodayTile)
        return Tile.Builder()
            .setFreshnessIntervalMillis(FRESH_MILLIS)
            .setTileTimeline(Timeline.fromLayoutElement(layout(glance)))
            .build()
    }

    private fun MaterialScope.layout(glance: Glance): LayoutElement = primaryLayout(
        titleSlot = { text(title(glance).layoutString) },
        mainSlot = {
            when (glance) {
                Glance.NotPaired -> line(getString(R.string.tile_not_paired), maxLines = 3)
                Glance.NotRead -> line(getString(R.string.tile_not_read), maxLines = 3)
                is Glance.Day -> day(glance)
            }
        },
        bottomSlot = if (glance == Glance.NotPaired) {
            null
        } else {
            {
                textEdgeButton(onClick = open(WatchActivity.SHOPPING), colors = filledTonalButtonColors()) {
                    text(getString(R.string.shopping).layoutString)
                }
            }
        },
        onClick = open(null),
    )

    private fun MaterialScope.day(day: Glance.Day): LayoutElement {
        if (day.left == 0) return line(getString(R.string.today_empty), maxLines = 2)
        val lines = day.titles.map { line(it) }
        if (lines.isEmpty()) {
            return column(
                text(day.left.toString().layoutString, typography = Typography.NUMERAL_MEDIUM, color = colorScheme.primary),
                line(getString(R.string.tile_left)),
            )
        }
        val more = if (day.more > 0) listOf(line(getString(R.string.tile_more, day.more), quiet = true)) else emptyList()
        val spaced = (lines + more).flatMap { listOf(spacer(height = dp(LINE_GAP_DP)), it) }.drop(1)
        return column(*spaced.toTypedArray(), width = expand())
    }

    private fun MaterialScope.line(value: String, maxLines: Int = 1, quiet: Boolean = false): LayoutElement = text(
        value.layoutString,
        typography = if (quiet) Typography.BODY_SMALL else Typography.BODY_MEDIUM,
        color = if (quiet) colorScheme.onSurfaceVariant else colorScheme.onSurface,
        maxLines = maxLines,
        alignment = TEXT_ALIGN_CENTER,
        overflow = TEXT_OVERFLOW_ELLIPSIZE,
    )

    /** "Idag", with the time of the list when it is too old to be taken for the present. */
    private fun title(glance: Glance): String {
        val today = getString(R.string.today)
        if (glance !is Glance.Day || !isOld(glance, SAY_SO_MILLIS)) return today
        return "$today · ${DateFormat.getTimeFormat(this).format(Date(glance.readAtMillis))}"
    }

    private fun isOld(glance: Glance, millis: Long) = glance is Glance.Day && System.currentTimeMillis() - glance.readAtMillis !in 0..millis

    private fun open(room: String?): Clickable {
        val activity = ActionBuilders.AndroidActivity.Builder().setPackageName(packageName).setClassName(WatchActivity::class.java.name)
        if (room != null) activity.addKeyToExtraMapping(WatchActivity.EXTRA_OPEN, ActionBuilders.stringExtra(room))
        return clickable(ActionBuilders.LaunchAction.Builder().setAndroidActivity(activity.build()).build(), id = room ?: "today")
    }

    private companion object {
        const val LINE_GAP_DP = 4f
        const val FRESH_MILLIS = 15 * 60_000L
        const val SAY_SO_MILLIS = 2 * 60 * 60_000L
    }
}

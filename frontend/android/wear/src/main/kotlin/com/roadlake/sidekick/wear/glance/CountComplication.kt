package com.roadlake.sidekick.wear.glance

import android.app.PendingIntent
import android.content.Intent
import android.graphics.drawable.Icon
import androidx.wear.watchface.complications.data.ComplicationData
import androidx.wear.watchface.complications.data.ComplicationType
import androidx.wear.watchface.complications.data.LongTextComplicationData
import androidx.wear.watchface.complications.data.MonochromaticImage
import androidx.wear.watchface.complications.data.PlainComplicationText
import androidx.wear.watchface.complications.data.ShortTextComplicationData
import androidx.wear.watchface.complications.datasource.ComplicationRequest
import androidx.wear.watchface.complications.datasource.SuspendingComplicationDataSourceService
import com.roadlake.sidekick.wear.R
import com.roadlake.sidekick.wear.WatchActivity
import com.roadlake.sidekick.wear.data.WatchRuntime
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** How many tasks are left today, on the watch face. A tap opens the app. It never carries a title ([GlanceCount]). */
class CountComplication : SuspendingComplicationDataSourceService() {
    override suspend fun onComplicationRequest(request: ComplicationRequest): ComplicationData? =
        data(request.complicationType, withContext(Dispatchers.IO) { GlanceCount.of(WatchRuntime.get(this@CountComplication).glance()) })

    /** What the watch face editor shows before the complication is chosen. */
    override fun getPreviewData(type: ComplicationType): ComplicationData? = data(type, GlanceCount(PREVIEW))

    private fun data(type: ComplicationType, count: GlanceCount): ComplicationData? {
        val spoken = text(
            count.left?.let { resources.getQuantityString(R.plurals.count_spoken, it, it) } ?: getString(R.string.count_unknown),
        )
        val icon = MonochromaticImage.Builder(Icon.createWithResource(this, R.drawable.ic_glance)).build()
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, WatchActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        return when (type) {
            ComplicationType.SHORT_TEXT ->
                ShortTextComplicationData.Builder(text(count.text), spoken).setMonochromaticImage(icon).setTapAction(open).build()

            ComplicationType.LONG_TEXT ->
                LongTextComplicationData.Builder(text(getString(R.string.left_today, count.text)), spoken)
                    .setMonochromaticImage(icon)
                    .setTapAction(open)
                    .build()

            else -> null
        }
    }

    private fun text(value: String) = PlainComplicationText.Builder(value).build()

    private companion object {
        const val PREVIEW = 3
    }
}

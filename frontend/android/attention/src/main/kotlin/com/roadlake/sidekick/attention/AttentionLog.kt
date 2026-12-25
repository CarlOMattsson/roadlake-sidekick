package com.roadlake.sidekick.attention

import android.util.Log

/** Everything this module may say in a log: a closed list, so that no string of a notification can be passed. */
enum class AttentionEvent { CALLBACK_FAILED, STORE_READ_FAILED, STORE_WRITE_FAILED, STORE_LOST }

internal object AttentionLog {
    fun event(event: AttentionEvent) {
        Log.w("SidekickAttention", event.name)
    }
}

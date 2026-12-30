package com.roadlake.sidekick.interruptions

/** What one run of the digest's work does and queues after it, without Android. */
internal object DigestChain {
    const val TIMES = "sidekick-digest"
    const val SNOOZE = "sidekick-digest-snooze"

    /** How long until the work tries again when it cannot tell, or cannot do, what is due. */
    private const val RETRY_MILLIS = 15 * 60_000L

    /**
     * The name of the work to queue with [tag]: never the one that is [running], which Android would keep, or cancel, in
     * place of the new one. Two names take turns.
     */
    fun name(tag: String, running: String? = null): String = if (running == "$tag-a") "$tag-b" else "$tag-a"

    /**
     * Runs [digest] and queues what comes next, also when something fails: a run that ends without queueing would be the
     * last one. [nextTime] is null when there is to be no next time, [snoozeEnd] when nothing is snoozed. A failure is not
     * passed on, since its message may hold notification text (NB-09).
     *
     * A run that was [stopped] queues nothing: whoever stopped it has queued what is to come. A run that queues under a tag
     * it does not run under also [cancel]s the other name, so that no second chain stays waiting.
     */
    fun run(
        running: String?,
        now: () -> Long,
        digest: () -> Unit,
        nextTime: () -> Long?,
        snoozeEnd: () -> Long?,
        stopped: () -> Boolean = { false },
        cancel: (name: String) -> Unit = {},
        queue: (tag: String, name: String, at: Long) -> Unit,
    ) {
        quietly(digest)
        fun follow(tag: String, at: Long) {
            if (stopped()) return
            val next = name(tag, running)
            queue(tag, next, at)
            val other = name(tag, next)
            if (other != running) cancel(other)
        }
        val retry = now() + RETRY_MILLIS
        var next: Long? = retry
        quietly { next = nextTime() }
        next?.let { follow(TIMES, it) }
        var snoozed: Long? = null
        quietly { snoozed = snoozeEnd() }
        // One that has ended and is still there could not be posted now: not at once again.
        snoozed?.let { follow(SNOOZE, if (it > now()) it else retry) }
    }

    private fun quietly(block: () -> Unit) {
        try {
            block()
        } catch (_: RuntimeException) {
        }
    }
}

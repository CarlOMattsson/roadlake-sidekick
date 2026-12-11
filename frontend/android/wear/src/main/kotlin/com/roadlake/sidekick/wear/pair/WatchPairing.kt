package com.roadlake.sidekick.wear.pair

import com.roadlake.sidekick.companion.CompanionException
import com.roadlake.sidekick.companion.PairingRequests
import com.roadlake.sidekick.companion.ServerUrl

/** Why a pairing did not come about; each has its own sentence on the watch. */
enum class PairingProblem {
    /** What was typed is not the https address of a server. */
    BAD_ADDRESS,

    /** The watch has no screen lock: anyone who picks it up would read the owner's day. */
    NO_SCREEN_LOCK,

    OFFLINE,

    /** The owner has not opened pairing on the server. */
    CLOSED,

    /** The server does not know these routes: an older version, or the companion API is off. */
    NOT_SUPPORTED,

    /** Too many attempts; wait a while. */
    BUSY,

    /** The code was turned down at the server or is used up. */
    REFUSED,

    /** Nobody approved the code in time. */
    EXPIRED,

    /** The watch could not keep the credential safely, or data of an earlier pairing is still there. */
    STORAGE,

    FAILED,
}

sealed interface PairingState {
    /** Waiting for an address, with what went wrong last time. */
    data class Enter(val problem: PairingProblem? = null) : PairingState

    data class Asking(val host: String) : PairingState

    /** The code the owner approves at the server. [host] is shown with it: the watch talks to that server and no other. */
    data class ShowCode(val host: String, val code: String) : PairingState

    /** Approved: the credential is being fetched. */
    data class Connecting(val host: String) : PairingState

    data object Paired : PairingState
}

/** How a watch gets paired. The screen knows this and no more, so the way it is done can change. */
interface PairingFlow {
    /** Runs one attempt to its end, reporting each step to [show]. Cancelling the coroutine abandons it. */
    suspend fun run(address: String, show: (PairingState) -> Unit)
}

/**
 * The device-authorization flow ([PairingRequests]), free of Android types so every step is tested on the JVM.
 *
 * The secret lives in this call and nowhere else: it is not stored, logged or shown, and is gone when the attempt ends.
 * [now] is a monotonic clock (the watch's wall clock may be wrong) and [wait] a cancellable pause. [claim] exchanges the
 * secret and keeps the credential. [io] runs the blocking calls off the main thread.
 */
class WatchPairing(
    private val requests: PairingRequests,
    private val claim: (serverUrl: String, secret: String) -> Unit,
    private val isDeviceSecure: () -> Boolean,
    private val label: String,
    private val newSecret: () -> String,
    private val allowLocalCleartext: Boolean,
    private val now: () -> Long,
    private val wait: suspend (millis: Long) -> Unit,
    private val io: suspend (() -> Unit) -> Unit,
) : PairingFlow {
    override suspend fun run(address: String, show: (PairingState) -> Unit) {
        if (!isDeviceSecure()) return show(PairingState.Enter(PairingProblem.NO_SCREEN_LOCK))
        val server = try {
            ServerUrl.parse(withScheme(address), allowLocalCleartext)
        } catch (_: CompanionException) {
            return show(PairingState.Enter(PairingProblem.BAD_ADDRESS))
        }
        show(PairingState.Asking(server.host))
        try {
            attempt(server, show)
        } catch (e: CompanionException) {
            show(PairingState.Enter(problemOf(e.code)))
        }
    }

    private suspend fun attempt(server: ServerUrl, show: (PairingState) -> Unit) {
        var secret = newSecret()
        val asked = try {
            call { requests.ask(server.origin, secret, label) }
        } catch (e: CompanionException) {
            // The secret had been seen before, or two codes were the same: a new secret once, as the server asks for.
            if (e.code != INVALID) throw e
            secret = newSecret()
            call { requests.ask(server.origin, secret, label) }
        }
        show(PairingState.ShowCode(server.host, asked.code))
        val claimWithin = awaitApproval(server, secret, asked) ?: return show(PairingState.Enter(PairingProblem.EXPIRED))
        show(PairingState.Connecting(server.host))
        exchange(server, secret, claimWithin)
        show(PairingState.Paired)
    }

    /** How long (millis) the approved pairing may be claimed, or null when the code ran out unapproved. A lost answer only means asking again. */
    private suspend fun awaitApproval(server: ServerUrl, secret: String, asked: PairingRequests.Asked): Long? {
        val end = now() + asked.expiresInSeconds * 1000L
        var pause = asked.intervalSeconds * 1000L
        while (now() + pause <= end) {
            wait(pause)
            try {
                val progress = call { requests.status(server.origin, secret) }
                if (progress.approved) return progress.expiresInSeconds * 1000L
                pause = progress.intervalSeconds * 1000L
            } catch (e: CompanionException) {
                if (e.code !in PASSING) throw e
                pause = pauseAfter(e, asked.intervalSeconds)
            }
        }
        return null
    }

    /**
     * Exchanges the secret, and again while the failure may pass. An answer that was lost may have been the credential; the
     * server then refuses the second exchange and the owner starts over. The device that nobody holds expires unused and can be revoked.
     */
    private suspend fun exchange(server: ServerUrl, secret: String, withinMillis: Long) {
        val end = now() + withinMillis
        while (true) {
            try {
                call { claim(server.origin, secret) }
                return
            } catch (e: CompanionException) {
                val pause = pauseAfter(e, CLAIM_RETRY_SECONDS)
                if (e.code !in PASSING || now() + pause > end) throw e
                wait(pause)
            }
        }
    }

    private fun pauseAfter(e: CompanionException, otherwiseSeconds: Int): Long =
        (e.retryAfterSeconds ?: otherwiseSeconds).coerceIn(otherwiseSeconds, MAX_PAUSE_SECONDS) * 1000L

    /** One blocking call through [io], with its result or its exception. */
    private suspend fun <T> call(block: () -> T): T {
        var result: Result<T>? = null
        io { result = runCatching(block) }
        return result!!.getOrThrow()
    }

    companion object {
        private const val INVALID = "pairing_invalid"
        private const val CLAIM_RETRY_SECONDS = 5
        private const val MAX_PAUSE_SECONDS = 120

        /** Failures that say nothing about the pairing itself: no answer, too fast, or a server that is restarting. */
        private val PASSING = setOf("network", "timeout", "rate_limited", "http_429", "http_502", "http_503", "http_504")

        /**
         * Typing `https://` on a watch is a chore: a bare host means https. An address with a scheme is taken as written.
         * The watch keyboard puts a space after a word it completed, and an address has none.
         */
        fun withScheme(address: String): String {
            val text = address.filterNot(Char::isWhitespace).trimEnd('/')
            return if (text.isEmpty() || "://" in text) text else "https://$text"
        }

        fun problemOf(code: String): PairingProblem = when (code) {
            "network", "timeout" -> PairingProblem.OFFLINE
            PairingRequests.CLOSED -> PairingProblem.CLOSED
            "rate_limited", "http_429" -> PairingProblem.BUSY
            INVALID -> PairingProblem.REFUSED
            "not_found", "http_404", "http_405", "method_not_allowed" -> PairingProblem.NOT_SUPPORTED
            "secure_storage", "previous_data_not_removed", "already_paired" -> PairingProblem.STORAGE
            "invalid_server_url" -> PairingProblem.BAD_ADDRESS
            else -> PairingProblem.FAILED
        }
    }
}

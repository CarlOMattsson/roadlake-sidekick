package com.roadlake.sidekick.health

/** The rows of one category to store, with the consent they were read under (ADR-018 section 5). */
internal data class UploadBatch(
    val category: HealthCategory,
    val consentId: String,
    /** The idempotency key: a new one for every new reading, the same one on every retry of it. */
    val key: String,
    /** The days with a value among those read. */
    val rows: List<HealthDay>,
    /** Days that had a value here before and have none now: it disappeared at the source. */
    val removed: List<String> = emptyList(),
) {
    override fun toString(): String = "UploadBatch"
}

/** Answers to the daily question or the four questions, for one day and part of the day. */
internal data class CheckIn(
    val consentId: String,
    val key: String,
    val instrument: String,
    val instrumentVersion: Int,
    val day: String,
    /** `morning`, `midday` or `evening`; null for questions without a part of the day. */
    val slot: String?,
    val answers: Map<String, Int>,
) {
    override fun toString(): String = "CheckIn"
}

/**
 * The highest deletion number this phone has heard of, and from which instance (ADR-018 section 6): the server holds
 * restored data when the phone has seen further than it has.
 */
internal data class Seen(val instanceId: String, val sequence: Long)

/** A consent the server holds for this phone to upload under. */
internal data class RemoteConsent(val consentId: String, val paused: Boolean)

internal sealed interface ServerState {
    /** No answer: what the phone last heard still holds. */
    data object Unreachable : ServerState

    /** The health features are off on this server, or it has none. */
    data object Off : ServerState

    /** [consents] has the categories this phone may upload; [held] that the server takes nothing until the owner has answered. */
    data class On(val consents: Map<String, RemoteConsent>, val held: Boolean = false, val guard: Seen? = null) : ServerState
}

internal sealed interface ServerReply {
    /** [consentId] is set by [HealthServer.allow] and [HealthServer.deleteData], [state] by [HealthServer.answerHeld]. */
    data class Done(val consentId: String? = null, val guard: Seen? = null, val state: ServerState.On? = null) : ServerReply

    data object Unreachable : ServerReply

    /** A closed code, `consent_changed`, `not_shared` or `held` among them. */
    data class Refused(val code: String) : ServerReply
}

/**
 * The server's side of the contract, over the paired connection ([CompanionHealthServer]). Calls block and answer; they
 * do not throw.
 */
internal interface HealthServer {
    /** Which server the phone is paired to, so that nothing read for one reaches another; null when not paired. */
    fun identity(): String?

    fun state(seen: Seen?): ServerState

    fun allow(purpose: String, version: Int): ServerReply

    fun pause(purpose: String, paused: Boolean): ServerReply

    /** Ends the consent; a category's data goes with it. */
    fun withdraw(purpose: String): ServerReply

    /** Deletes a category's data and keeps collecting, under a new consent. */
    fun deleteData(category: String): ServerReply

    fun upload(batch: UploadBatch, seen: Seen?): ServerReply

    fun checkIn(checkIn: CheckIn, seen: Seen?): ServerReply

    fun deleteCheckIns(day: String): ServerReply

    /** The owner's answer about data the server holds after a restore: [keep] it and go on, or delete it. */
    fun answerHeld(keep: Boolean, seen: Seen?): ServerReply
}

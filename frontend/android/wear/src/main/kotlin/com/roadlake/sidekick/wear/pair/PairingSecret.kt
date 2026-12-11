package com.roadlake.sidekick.wear.pair

import java.security.SecureRandom
import java.util.Base64

object PairingSecret {
    private const val PREFIX = "rspair_"
    private const val BYTES = 32
    private const val MAX_LABEL = 40
    private val NOT_IN_LABEL = Regex("[^A-Za-z0-9 ._()+-]")

    /** 256 random bits in the form of the server's own pairing secrets. Never shown, stored or logged. */
    fun create(): String {
        val bytes = ByteArray(BYTES).also { SecureRandom().nextBytes(it) }
        return PREFIX + Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
    }

    /** The name the owner is asked to approve: the maker and the model, in the characters the server takes. */
    fun label(manufacturer: String, model: String): String {
        val name = if (model.startsWith(manufacturer, ignoreCase = true)) model else "$manufacturer $model"
        return name.replace(NOT_IN_LABEL, "").trim().take(MAX_LABEL).trim().ifEmpty { "Wear OS" }
    }
}

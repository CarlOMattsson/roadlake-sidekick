package com.roadlake.sidekick.companion

import android.content.Context
import android.os.Build
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import com.roadlake.sidekick.R

/**
 * What the page asks the owner to confirm (frontend/src/mobile/decision-confirm.ts names the same six): approving a
 * reply to be sent, approving one to be saved as a draft at the service, approving an automation or a plan, running a
 * plan, taking something away for good, cutting a connection off. The wire name is the one the page sends.
 */
internal enum class ConfirmReason(val wire: String) {
    SEND("send"),
    DRAFT("draft"),
    APPROVE("approve"),
    RUN("run"),
    ERASE("erase"),
    REVOKE("revoke"),
    ;

    companion object {
        fun parse(wire: String?): ConfirmReason? = entries.firstOrNull { it.wire == wire }
    }
}

/** The answer the page gets. A no says why in one of two closed words; nothing else is ever sent back. */
internal sealed interface Confirmation {
    data object Confirmed : Confirmation

    data class Declined(val reason: String) : Confirmation
}

/**
 * The fingerprint (or the screen lock) before a decision the page guards: a check on this phone only. The server's own
 * checks (the device's capability, the decision ticket) are unchanged, and nothing here is stored, sent or logged.
 *
 * The authenticators are BIOMETRIC_STRONG with DEVICE_CREDENTIAL (the PIN, pattern or password) as the fallback. Android
 * 10 and older cannot combine the two, so there the fingerprint alone is asked, with a cancel button; a phone with a
 * screen lock but no fingerprint on those versions cannot confirm and is told so.
 */
internal object DecisionConfirmation {
    const val CANCELED = "canceled"
    const val NO_LOCK = "no_lock"

    private const val STRONG_OR_LOCK = BIOMETRIC_STRONG or DEVICE_CREDENTIAL
    private val noLockBefore = setOf(
        BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED,
        BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE,
        BiometricManager.BIOMETRIC_ERROR_UNSUPPORTED,
    )
    private val noLockAfter = setOf(
        BiometricPrompt.ERROR_NO_BIOMETRICS,
        BiometricPrompt.ERROR_NO_DEVICE_CREDENTIAL,
        BiometricPrompt.ERROR_HW_NOT_PRESENT,
    )

    fun authenticators(sdkInt: Int): Int = if (sdkInt >= Build.VERSION_CODES.R) STRONG_OR_LOCK else BIOMETRIC_STRONG

    /** Null when the phone can ask; else the refusal: no lock to ask with, or not now. */
    fun refusalBefore(canAuthenticate: Int): String? = when {
        canAuthenticate == BiometricManager.BIOMETRIC_SUCCESS -> null
        canAuthenticate in noLockBefore -> NO_LOCK
        else -> CANCELED
    }

    /** The refusal of a prompt that ended without a match: the user cancelled, or the lock-out, or the time ran out. */
    fun refusalAfter(errorCode: Int): String = if (errorCode in noLockAfter) NO_LOCK else CANCELED

    /**
     * Shows the prompt over [host] and calls [done] once, on the main thread. [texts] is a context in the app's
     * language. A prompt already on screen answers a second question with a no.
     */
    fun ask(host: FragmentActivity, texts: Context, reason: ConfirmReason, done: (Confirmation) -> Unit) {
        val authenticators = authenticators(Build.VERSION.SDK_INT)
        val refusal = refusalBefore(BiometricManager.from(host).canAuthenticate(authenticators))
        if (refusal != null) {
            done(Confirmation.Declined(refusal))
            return
        }
        if (!showing.compareAndSet(false, true)) {
            done(Confirmation.Declined(CANCELED))
            return
        }
        val callback = object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                showing.set(false)
                done(Confirmation.Confirmed)
            }

            override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                showing.set(false)
                done(Confirmation.Declined(refusalAfter(errorCode)))
            }
        }
        val info = BiometricPrompt.PromptInfo.Builder()
            .setTitle(texts.getString(titleOf(reason)))
            .setAllowedAuthenticators(authenticators)
            .apply {
                // The cancel button and the PIN fallback are exclusive: the button is only set without DEVICE_CREDENTIAL.
                if (authenticators and DEVICE_CREDENTIAL == 0) setNegativeButtonText(texts.getString(R.string.confirm_cancel))
            }
            .build()
        BiometricPrompt(host, ContextCompat.getMainExecutor(host), callback).authenticate(info)
    }

    private val showing = java.util.concurrent.atomic.AtomicBoolean(false)

    private fun titleOf(reason: ConfirmReason): Int = when (reason) {
        ConfirmReason.SEND -> R.string.confirm_send
        ConfirmReason.DRAFT -> R.string.confirm_draft
        ConfirmReason.APPROVE -> R.string.confirm_approve
        ConfirmReason.RUN -> R.string.confirm_run
        ConfirmReason.ERASE -> R.string.confirm_erase
        ConfirmReason.REVOKE -> R.string.confirm_revoke
    }
}

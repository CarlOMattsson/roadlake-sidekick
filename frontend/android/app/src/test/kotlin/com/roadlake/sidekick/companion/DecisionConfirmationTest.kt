package com.roadlake.sidekick.companion

import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import androidx.biometric.BiometricPrompt
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class DecisionConfirmationTest {
    @Test
    fun theSixQuestionsOfThePageAreTheOnesTheNativeSideKnows() {
        assertEquals(
            listOf("send", "draft", "approve", "run", "erase", "revoke"),
            ConfirmReason.entries.map { it.wire },
        )
        for (reason in ConfirmReason.entries) assertEquals(reason, ConfirmReason.parse(reason.wire))
    }

    @Test
    fun anythingElseIsNotAQuestion() {
        assertNull(ConfirmReason.parse(null))
        assertNull(ConfirmReason.parse(""))
        assertNull(ConfirmReason.parse("SEND"))
        assertNull(ConfirmReason.parse("delete"))
    }

    @Test
    fun theScreenLockIsTheFallbackWhereAndroidAllowsItAndNowhereElse() {
        assertEquals(BIOMETRIC_STRONG or DEVICE_CREDENTIAL, DecisionConfirmation.authenticators(30))
        assertEquals(BIOMETRIC_STRONG or DEVICE_CREDENTIAL, DecisionConfirmation.authenticators(36))
        // Android 10 and older cannot combine the two: the fingerprint alone.
        assertEquals(BIOMETRIC_STRONG, DecisionConfirmation.authenticators(29))
        assertEquals(BIOMETRIC_STRONG, DecisionConfirmation.authenticators(24))
    }

    @Test
    fun aPhoneThatCanAskIsAskedAndOneWithoutALockIsTold() {
        assertNull(DecisionConfirmation.refusalBefore(BiometricManager.BIOMETRIC_SUCCESS))
        for (code in listOf(
            BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED,
            BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE,
            BiometricManager.BIOMETRIC_ERROR_UNSUPPORTED,
        )) {
            assertEquals(DecisionConfirmation.NO_LOCK, DecisionConfirmation.refusalBefore(code))
        }
        // Not now (the sensor is busy, an update is due): a no, not a statement about the lock.
        assertEquals(
            DecisionConfirmation.CANCELED,
            DecisionConfirmation.refusalBefore(BiometricManager.BIOMETRIC_ERROR_HW_UNAVAILABLE),
        )
        assertEquals(
            DecisionConfirmation.CANCELED,
            DecisionConfirmation.refusalBefore(BiometricManager.BIOMETRIC_STATUS_UNKNOWN),
        )
    }

    @Test
    fun aPromptThatEndsWithoutAMatchIsANoAndOnlyAMissingLockSaysSo() {
        for (code in listOf(
            BiometricPrompt.ERROR_USER_CANCELED,
            BiometricPrompt.ERROR_NEGATIVE_BUTTON,
            BiometricPrompt.ERROR_CANCELED,
            BiometricPrompt.ERROR_TIMEOUT,
            BiometricPrompt.ERROR_LOCKOUT,
            BiometricPrompt.ERROR_LOCKOUT_PERMANENT,
            BiometricPrompt.ERROR_HW_UNAVAILABLE,
        )) {
            assertEquals(DecisionConfirmation.CANCELED, DecisionConfirmation.refusalAfter(code))
        }
        for (code in listOf(
            BiometricPrompt.ERROR_NO_BIOMETRICS,
            BiometricPrompt.ERROR_NO_DEVICE_CREDENTIAL,
            BiometricPrompt.ERROR_HW_NOT_PRESENT,
        )) {
            assertEquals(DecisionConfirmation.NO_LOCK, DecisionConfirmation.refusalAfter(code))
        }
    }
}

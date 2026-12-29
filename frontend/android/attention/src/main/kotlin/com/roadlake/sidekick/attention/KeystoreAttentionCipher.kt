package com.roadlake.sidekick.attention

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.io.IOException
import java.security.GeneralSecurityException
import java.security.KeyStore
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * AES-256-GCM under a key that the Android Keystore makes and will not export. It needs no user authentication, so the
 * listener can write after the first unlock. The module has its own copy of this because it may not depend on
 * :companion-core (ADR-017 section 1).
 */
internal class KeystoreAttentionCipher(name: String) : AttentionCipher {
    private val alias = "sidekick_attention_${name}_v1"
    private val aad = "sidekick.attention.$name.v1".toByteArray(Charsets.UTF_8)

    override fun seal(plain: ByteArray): ByteArray = keyStoreCall {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, key() ?: create())
        cipher.updateAAD(aad)
        cipher.iv + cipher.doFinal(plain)
    }

    override fun open(sealed: ByteArray): ByteArray? = keyStoreCall {
        val key = key()
        if (key == null || sealed.size <= IV_BYTES + TAG_BYTES) return@keyStoreCall null
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BYTES * 8, sealed, 0, IV_BYTES))
        cipher.updateAAD(aad)
        try {
            cipher.doFinal(sealed, IV_BYTES, sealed.size - IV_BYTES)
        } catch (_: AEADBadTagException) {
            null
        }
    }

    override fun erase() = keyStoreCall {
        val store = keyStore()
        if (store.containsAlias(alias)) store.deleteEntry(alias)
        if (store.containsAlias(alias)) throw IOException("key still present") // proven, not assumed
    }

    private fun <T> keyStoreCall(call: () -> T): T = try {
        call()
    } catch (e: GeneralSecurityException) {
        throw IOException("key store unavailable", e)
    } catch (e: RuntimeException) {
        throw IOException("key store unavailable", e)
    }

    private fun key(): SecretKey? = keyStore().getKey(alias, null) as? SecretKey

    private fun create(): SecretKey {
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        generator.init(
            KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return generator.generateKey()
    }

    private fun keyStore(): KeyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }

    private companion object {
        const val ANDROID_KEYSTORE = "AndroidKeyStore"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        const val IV_BYTES = 12
        const val TAG_BYTES = 16
    }
}

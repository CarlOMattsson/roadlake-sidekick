package com.roadlake.sidekick.attention

import org.json.JSONException
import java.io.File
import java.io.FileOutputStream
import java.io.IOException

/**
 * One sealed text in [directory], replaced whole on every write. [losing] hears of a text that can never be read again
 * before it is removed, and false keeps it: then it is asked again at the next reading.
 */
internal class SealedFile(
    private val directory: File,
    name: String,
    private val cipher: AttentionCipher,
    private val losing: () -> Boolean = { true },
) {
    sealed class Loaded<out T> {
        object Empty : Loaded<Nothing>()

        class Found<T>(val value: T) : Loaded<T>()

        /** It could never be read again, so it is gone. */
        object Lost : Loaded<Nothing>()

        /** The key store or the disk cannot answer now; the file stays. */
        object Unavailable : Loaded<Nothing>()
    }

    private val file = File(directory, "$name.bin")
    private val temporary = File(directory, "$name.tmp")

    /** [decode] throws [JSONException] on a text that is not what was stored. */
    fun <T> load(decode: (String) -> T): Loaded<T> {
        return try {
            if (!file.exists()) return Loaded.Empty
            val plain = cipher.open(file.readBytes()) ?: return lost()
            Loaded.Found(decode(String(plain, Charsets.UTF_8)))
        } catch (_: JSONException) {
            lost()
        } catch (_: IOException) {
            Loaded.Unavailable
        } catch (_: RuntimeException) {
            Loaded.Unavailable
        }
    }

    fun save(text: () -> String): Boolean = try {
        val sealed = cipher.seal(text().toByteArray(Charsets.UTF_8))
        directory.mkdirs()
        FileOutputStream(temporary).use {
            it.write(sealed)
            it.fd.sync()
        }
        // rename(2) within one directory: the old file or the new one, never half of either.
        temporary.renameTo(file)
    } catch (_: IOException) {
        false
    } catch (_: RuntimeException) {
        false
    }

    /** The key alone, for the callers that delete every key before any file (ADR-017 section 2). */
    fun eraseKey(): Boolean = try {
        cipher.erase()
        true
    } catch (_: IOException) {
        false
    } catch (_: RuntimeException) {
        false
    }

    /** The key first, then the file (ADR-017): what a flash memory keeps after that cannot be read. */
    fun erase(): Boolean = try {
        cipher.erase()
        temporary.delete()
        file.delete()
        !file.exists() && !temporary.exists()
    } catch (_: IOException) {
        false
    } catch (_: RuntimeException) {
        false
    }

    private fun <T> lost(): Loaded<T> = if (losing() && erase()) Loaded.Lost else Loaded.Unavailable
}

/**
 * One value in a [SealedFile], held in memory once read. A change that cannot be written did not happen, and while the
 * file cannot be read there is no value and nothing is overwritten. One that is lost for good starts over from [empty].
 */
internal class SealedValue<T : Any>(
    private val file: SealedFile,
    private val empty: T,
    private val encode: (T) -> String,
    private val decode: (String) -> T,
    private val log: (AttentionEvent) -> Unit,
) {
    private var loaded: T? = null

    /** Null when it cannot be read now. */
    @Synchronized
    fun current(): T? {
        loaded?.let { return it }
        val value = when (val result = file.load(decode)) {
            is SealedFile.Loaded.Found -> result.value

            SealedFile.Loaded.Empty -> empty

            SealedFile.Loaded.Lost -> empty.also { log(AttentionEvent.STORE_LOST) }

            SealedFile.Loaded.Unavailable -> {
                log(AttentionEvent.STORE_READ_FAILED)
                return null
            }
        }
        loaded = value
        return value
    }

    /** False when it did not happen: [action] answered null, or the file could not be read or written. */
    @Synchronized
    fun change(action: (T) -> T?): Boolean {
        val before = current() ?: return false
        val after = action(before) ?: return false
        if (after === before) return true
        if (!file.save { encode(after) }) {
            log(AttentionEvent.STORE_WRITE_FAILED)
            return false
        }
        loaded = after
        return true
    }

    /** The key and the file. */
    @Synchronized
    fun erase(): Boolean {
        if (!file.erase()) return false
        loaded = null
        return true
    }
}

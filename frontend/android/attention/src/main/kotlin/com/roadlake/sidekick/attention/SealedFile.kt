package com.roadlake.sidekick.attention

import org.json.JSONException
import java.io.File
import java.io.FileOutputStream
import java.io.IOException

/** One sealed text in [directory], replaced whole on every write. */
internal class SealedFile(private val directory: File, name: String, private val cipher: AttentionCipher) {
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

    private fun <T> lost(): Loaded<T> = if (erase()) Loaded.Lost else Loaded.Unavailable
}

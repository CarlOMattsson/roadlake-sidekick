package com.roadlake.sidekick.attention

import org.json.JSONException
import java.io.File
import java.io.FileOutputStream
import java.io.IOException

/** Seals the counts file. [open] is null when the data can never be opened again; an IOException means "not now". */
interface AttentionCipher {
    @Throws(IOException::class)
    fun seal(plain: ByteArray): ByteArray

    @Throws(IOException::class)
    fun open(sealed: ByteArray): ByteArray?

    /** Deletes the key. */
    @Throws(IOException::class)
    fun erase()
}

/** One sealed file in [directory], replaced whole on every write. */
class AttentionStore(private val directory: File, private val cipher: AttentionCipher) {
    internal sealed class Loaded {
        object Empty : Loaded()

        class Found(val state: LedgerState) : Loaded()

        /** It could never be read again, so it is gone. */
        object Lost : Loaded()

        /** The key store or the disk cannot answer now; the file stays. */
        object Unavailable : Loaded()
    }

    private val file = File(directory, "counts.bin")
    private val temporary = File(directory, "counts.tmp")

    internal fun load(): Loaded {
        return try {
            if (!file.exists()) return Loaded.Empty
            val plain = cipher.open(file.readBytes()) ?: return lost()
            Loaded.Found(LedgerCodec.decode(String(plain, Charsets.UTF_8)))
        } catch (_: JSONException) {
            lost()
        } catch (_: IOException) {
            Loaded.Unavailable
        } catch (_: RuntimeException) {
            Loaded.Unavailable
        }
    }

    internal fun save(state: LedgerState): Boolean = try {
        val sealed = cipher.seal(LedgerCodec.encode(state).toByteArray(Charsets.UTF_8))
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
    internal fun erase(): Boolean = try {
        cipher.erase()
        temporary.delete()
        file.delete()
        !file.exists() && !temporary.exists()
    } catch (_: IOException) {
        false
    } catch (_: RuntimeException) {
        false
    }

    private fun lost(): Loaded = if (erase()) Loaded.Lost else Loaded.Unavailable
}

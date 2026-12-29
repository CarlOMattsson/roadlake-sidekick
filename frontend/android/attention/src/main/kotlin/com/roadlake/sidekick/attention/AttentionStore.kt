package com.roadlake.sidekick.attention

import java.io.File
import java.io.IOException

/** Seals one of the module's files. [open] is null when the data can never be opened again; an IOException means "not now". */
interface AttentionCipher {
    @Throws(IOException::class)
    fun seal(plain: ByteArray): ByteArray

    @Throws(IOException::class)
    fun open(sealed: ByteArray): ByteArray?

    /** Deletes the key. */
    @Throws(IOException::class)
    fun erase()
}

/** The sealed counts file. */
class AttentionStore(directory: File, cipher: AttentionCipher) {
    private val file = SealedFile(directory, "counts", cipher)

    internal fun load(): SealedFile.Loaded<LedgerState> = file.load(LedgerCodec::decode)

    internal fun save(state: LedgerState): Boolean = file.save { LedgerCodec.encode(state) }

    internal fun erase(): Boolean = file.erase()
}

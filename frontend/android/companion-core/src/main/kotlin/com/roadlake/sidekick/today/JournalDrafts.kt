package com.roadlake.sidekick.today

import com.roadlake.sidekick.companion.PairingGeneration
import java.io.IOException

/** The largest draft kept, in characters: well above a long journal entry, far below what a store write should carry. */
const val MAX_DRAFT_CHARS = 400_000

/**
 * The one unsaved journal draft the page keeps on the phone so that it survives the app being killed. The text is opaque
 * here (the page owns its shape) and lives in [store], which holds it encrypted at rest. Nothing of it is logged.
 *
 * The draft belongs to the pairing it was written under. A read or a keep carries the pairing [generation] it was asked
 * under (the plugin fixes it when the call arrives): once the pairing has ended, a read gives nothing and a keep is refused,
 * so a keep that waited in the plugin's pool can never write the file, or make its key, again after [erase].
 */
class JournalDrafts(
    private val store: TextStore,
    private val generation: PairingGeneration = PairingGeneration(),
    private val maxChars: Int = MAX_DRAFT_CHARS,
) {
    /**
     * The kept text, or null when there is none or the pairing [captured] has ended. Text that can never be decrypted
     * again reads as empty and so as none. Throws [IOException] when the store cannot answer now: that is not "no draft".
     */
    @Throws(IOException::class)
    fun read(captured: Long = generation.current()): String? {
        if (captured != generation.current()) return null
        return store.read()?.takeIf { it.isNotEmpty() }
    }

    /**
     * Keeps [text], replacing what was kept; empty text erases the draft and its key. Returns false, leaving the earlier
     * draft as it was, when [text] is longer than the limit, the store could not take it, or the pairing [captured] has
     * ended. The check and the write are one step under the pairing lock, so an end of the pairing cannot slip between.
     */
    fun keep(text: String, captured: Long = generation.current()): Boolean {
        if (text.length > maxChars) return false
        return try {
            generation.runIfCurrent(captured) {
                if (text.isEmpty()) store.erase() else store.write(text)
            }
        } catch (_: IOException) {
            false
        }
    }

    /** Removes the draft and, with it, the key it was sealed with; throws [IOException] when anything is left. */
    @Throws(IOException::class)
    fun erase() = store.erase()
}

package com.roadlake.sidekick.today

import com.roadlake.sidekick.companion.PairingGeneration
import java.io.IOException

/** The largest text kept in one slot, in characters: well above a long journal entry, far below what a store write should carry. */
const val MAX_KEPT_CHARS = 400_000

/**
 * One text the page keeps on the phone so that it survives the app being killed: an unsaved journal draft, the open
 * writes of the rooms, an AI plan's review. The text is opaque here (the page owns its shape) and lives in [store], which
 * holds it encrypted at rest. Nothing of it is logged.
 *
 * The text belongs to the pairing it was written under. A read or a keep carries the pairing [generation] it was asked
 * under (the plugin fixes it when the call arrives): once the pairing has ended, a read gives nothing and a keep is refused,
 * so a keep that waited in the plugin's pool can never write the file, or make its key, again after [erase].
 */
class KeptText(
    private val store: TextStore,
    private val generation: PairingGeneration = PairingGeneration(),
    private val maxChars: Int = MAX_KEPT_CHARS,
) {
    /**
     * The kept text, or null when there is none or the pairing [captured] has ended. Text that can never be decrypted
     * again reads as empty and so as none. Throws [IOException] when the store cannot answer now: that is not "no text".
     */
    @Throws(IOException::class)
    fun read(captured: Long = generation.current()): String? {
        if (captured != generation.current()) return null
        return store.read()?.takeIf { it.isNotEmpty() }
    }

    /**
     * Keeps [text], replacing what was kept; empty text erases it and its key. Returns false, leaving the earlier text as
     * it was, when [text] is longer than the limit, the store could not take it, or the pairing [captured] has ended. The
     * check and the write are one step under the pairing lock, so an end of the pairing cannot slip between.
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

    /** Removes the text and, with it, the key it was sealed with; throws [IOException] when anything is left. */
    @Throws(IOException::class)
    fun erase() = store.erase()
}

/**
 * The named slots the page keeps text in: each its own [KeptText] with its own file and key, so two slots never share a
 * write. [erase] clears every slot (all are tried, and a failure is reported once all were), as the end of a pairing does.
 */
class KeptTexts(private val slots: Map<String, KeptText>) {
    /** The slot named [name], or null when the page asked for one that does not exist. */
    fun slot(name: String): KeptText? = slots[name]

    @Throws(IOException::class)
    fun erase() = runAllOrThrow(*slots.values.map { text -> { text.erase() } }.toTypedArray())
}

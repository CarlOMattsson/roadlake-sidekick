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
 *
 * Text that can never be decrypted again is moved aside, and stays there through later writes until [erase]: the phone
 * then goes on saying that something on it cannot be read ([unreadable]), never that there was nothing.
 */
class KeptText(
    private val store: TextStore,
    private val generation: PairingGeneration = PairingGeneration(),
    private val maxChars: Int = MAX_KEPT_CHARS,
) {
    /**
     * The kept text, or null when there is none or the pairing [captured] has ended. Text that can never be decrypted
     * again reads as empty: it is moved aside and reads as none. Throws [IOException] when the store cannot answer now:
     * that is not "no text". One step under the pairing lock, so a keep cannot slip in between and be moved aside.
     */
    @Throws(IOException::class)
    fun read(captured: Long = generation.current()): String? {
        var text: String? = null
        generation.runIfCurrent(captured) {
            val stored = store.read()
            if (stored?.isEmpty() == true) store.quarantine() else text = stored
        }
        return text
    }

    /** Whether something once kept here can no longer be read; a text not yet read is looked at first, as [read] does. */
    @Throws(IOException::class)
    fun unreadable(captured: Long = generation.current()): Boolean {
        read(captured)
        return store.hasQuarantined()
    }

    /**
     * Keeps [text], replacing what was kept; empty text erases it and its key, unless a text was moved aside, which an
     * erase would take with it: the empty text is then written instead. Returns false, leaving the earlier text as
     * it was, when [text] is longer than the limit, the store could not take it, or the pairing [captured] has ended. The
     * check and the write are one step under the pairing lock, so an end of the pairing cannot slip between.
     */
    fun keep(text: String, captured: Long = generation.current()): Boolean {
        if (text.length > maxChars) return false
        return try {
            generation.runIfCurrent(captured) {
                if (text.isEmpty() && !store.hasQuarantined()) store.erase() else store.write(text)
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

    /** Whether any of the slots [names] holds something that cannot be read; every one of them is looked at. */
    @Throws(IOException::class)
    fun unreadable(names: List<String>): Boolean = names.map { slots[it]?.unreadable() == true }.any { it }

    @Throws(IOException::class)
    fun erase() = runAllOrThrow(*slots.values.map { text -> { text.erase() } }.toTypedArray())
}

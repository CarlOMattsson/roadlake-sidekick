package com.roadlake.sidekick.share

import java.io.ByteArrayOutputStream
import java.io.InputStream

/** One stream another app named: the parts of its address that decide whether it is read, and the address. */
data class SharedStream(val scheme: String?, val authority: String?, val address: String)

/**
 * Pictures another app shared to Sidekick (`ACTION_SEND` or `ACTION_SEND_MULTIPLE` of an image type). Only their
 * addresses are held; the bytes are read when the page asks for one, and the page shrinks the picture, which also drops
 * its metadata, before anything leaves the phone. [left] is how many more were shared than are taken.
 */
data class SharedPictures(val addresses: List<String>, val left: Int) {
    companion object {
        const val ACTION_SEND_MULTIPLE = "android.intent.action.SEND_MULTIPLE"
        const val MAX_PICTURES = 10

        /** The most pixels a picture may have: the page decodes it whole before it shrinks it. */
        const val MAX_PIXELS = 120_000_000L

        /** A size that could not be read (0 or less) is left to the page's decoder. */
        fun tooManyPixels(width: Int, height: Int): Boolean = width > 0 && height > 0 && width.toLong() * height > MAX_PIXELS

        /** The largest file that is read: it crosses to the page whole, as base64. */
        const val MAX_BYTES = 20 * 1024 * 1024

        /**
         * The pictures of an intent's parts, or null when it shares none that may be read. Only another app's `content:`
         * streams are taken: a `file:` address, or one served by Sidekick itself ([ownPackage]), would have the app read
         * its own private files on someone else's word.
         */
        fun parse(action: String?, mimeType: String?, streams: List<SharedStream>, ownPackage: String): SharedPictures? {
            if (action != SharedContent.ACTION_SEND && action != ACTION_SEND_MULTIPLE) return null
            if (mimeType?.trim()?.startsWith("image/", ignoreCase = true) != true) return null
            val foreign = streams.filter { isAnotherApps(it, ownPackage) }.map { it.address }
            if (foreign.isEmpty()) return null
            return SharedPictures(foreign.take(MAX_PICTURES), (foreign.size - MAX_PICTURES).coerceAtLeast(0))
        }

        private fun isAnotherApps(stream: SharedStream, ownPackage: String): Boolean {
            // "10@media" names a provider of another Android user; the provider is what follows.
            val provider = stream.authority?.substringAfterLast('@').orEmpty()
            return stream.scheme == "content" && provider.isNotEmpty() && provider != ownPackage && !provider.startsWith("$ownPackage.")
        }

        /** The whole stream, or null when it is empty or longer than [limit]; never more than that is held. */
        fun readBounded(input: InputStream, limit: Int): ByteArray? {
            val out = ByteArrayOutputStream()
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val read = input.read(buffer)
                if (read < 0) break
                if (out.size() + read > limit) return null
                out.write(buffer, 0, read)
            }
            return if (out.size() == 0) null else out.toByteArray()
        }
    }
}

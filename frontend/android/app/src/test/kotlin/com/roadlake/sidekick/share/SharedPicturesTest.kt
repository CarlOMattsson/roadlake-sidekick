package com.roadlake.sidekick.share

import android.content.Intent
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SharedPicturesTest {
    private val own = "com.roadlake.sidekick"

    private fun stream(authority: String?, scheme: String? = "content", name: String = "1") =
        SharedStream(scheme, authority, "$scheme://$authority/$name")

    private fun share(vararg streams: SharedStream, type: String? = "image/jpeg", action: String? = SharedContent.ACTION_SEND) =
        SharedPictures.parse(action, type, streams.toList(), own)

    @Test
    fun aPictureOrSeveralFromAnotherAppAreTaken() {
        assertEquals(listOf("content://media/1"), share(stream("media"))!!.addresses)
        val several = share(
            stream("media"),
            stream("10@media", name = "2"),
            type = "image/*",
            action = SharedPictures.ACTION_SEND_MULTIPLE,
        )!!
        assertEquals(listOf("content://media/1", "content://10@media/2"), several.addresses)
        assertEquals(0, several.left)
    }

    @Test
    fun atMostTenAreTakenAndTheRestAreCounted() {
        val streams = (1..13).map { stream("media", name = "$it") }.toTypedArray()
        val shared = share(*streams, action = SharedPictures.ACTION_SEND_MULTIPLE)!!
        assertEquals(SharedPictures.MAX_PICTURES, shared.addresses.size)
        assertEquals(3, shared.left)
    }

    @Test
    fun whatIsNotAPictureShareIsRefused() {
        assertNull(share(stream("media"), type = "text/plain"))
        assertNull(share(stream("media"), type = "video/mp4"))
        assertNull(share(stream("media"), type = null))
        assertNull(share(stream("media"), action = "android.intent.action.VIEW"))
        assertNull(share())
    }

    @Test
    fun aFileAddressOrTheAppsOwnProviderIsNeverRead() {
        assertNull(share(stream("", scheme = "file")))
        assertNull(share(stream("media", scheme = "file")))
        assertNull(share(stream("media", scheme = null)))
        assertNull(share(stream(null)))
        assertNull(share(stream(own)))
        assertNull(share(stream("$own.fileprovider")))
        assertNull(share(stream("10@$own.fileprovider")))
        assertEquals(listOf("content://media/1"), share(stream(own), stream("media"))!!.addresses)
    }

    @Test
    fun moreThanAHundredAndTwentyMegapixelsIsTooMuch() {
        // A 108-megapixel camera is within the limit.
        assertFalse(SharedPictures.tooManyPixels(12_000, 9_000))
        assertFalse(SharedPictures.tooManyPixels(12_000, 10_000))
        assertTrue(SharedPictures.tooManyPixels(12_001, 10_000))
        assertTrue(SharedPictures.tooManyPixels(100_000, 100_000))
        assertFalse(SharedPictures.tooManyPixels(-1, -1))
    }

    @Test
    fun aShareStartedAgainFromRecentsOrARestoreIsNotTakenTwice() {
        val history = Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY
        for (action in listOf(SharedContent.ACTION_SEND, SharedPictures.ACTION_SEND_MULTIPLE)) {
            assertFalse(SharedContent.isReplay(action, 0, restored = false))
            assertTrue(SharedContent.isReplay(action, history or Intent.FLAG_ACTIVITY_NEW_TASK, restored = false))
            assertTrue(SharedContent.isReplay(action, 0, restored = true))
        }
        // A pairing link or a plain start is none of the share's business.
        assertFalse(SharedContent.isReplay("android.intent.action.VIEW", history, restored = true))
        assertFalse(SharedContent.isReplay(null, history, restored = true))
    }

    @Test
    fun aStreamIsReadWholeOrNotAtAll() {
        val bytes = ByteArray(200_000) { it.toByte() }
        assertArrayEquals(bytes, SharedPictures.readBounded(bytes.inputStream(), bytes.size))
        assertNull(SharedPictures.readBounded(bytes.inputStream(), bytes.size - 1))
        assertNull(SharedPictures.readBounded(ByteArray(0).inputStream(), 10))
    }
}

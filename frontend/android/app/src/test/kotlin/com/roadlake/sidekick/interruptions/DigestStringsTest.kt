package com.roadlake.sidekick.interruptions

import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

/** NB-10: the digest's notification says a number and nothing that could be about a notification, in both languages. */
class DigestStringsTest {
    @Test
    fun `the digest's title takes a count and no text`() {
        for (values in listOf("values", "values-en")) {
            val strings = File("src/main/res/$values/strings.xml").readText()
            val plural = strings.substringAfter("<plurals name=\"digest_title\">").substringBefore("</plurals>")
            val items = Regex("<item quantity=\"\\w+\">(.*?)</item>").findAll(plural).map { it.groupValues[1] }.toList()
            assertEquals(2, items.size)
            for (item in items) assertEquals(listOf("%d"), Regex("%\\S*").findAll(item).map { it.value }.toList())
        }
    }
}

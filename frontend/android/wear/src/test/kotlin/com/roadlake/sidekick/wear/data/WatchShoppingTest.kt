package com.roadlake.sidekick.wear.data

import com.roadlake.sidekick.companion.CompanionException
import com.roadlake.sidekick.companion.HttpResult
import com.roadlake.sidekick.today.Harness
import com.roadlake.sidekick.today.LIST
import com.roadlake.sidekick.today.MemoryTextStore
import com.roadlake.sidekick.today.OfflineReads
import com.roadlake.sidekick.today.TASK_A
import com.roadlake.sidekick.today.TASK_B
import com.roadlake.sidekick.today.todayPage
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WatchShoppingTest {
    private val h = Harness()
    private var keys = 0
    private val shopping =
        WatchShopping(OfflineReads(h.client, MemoryTextStore(), { h.now }, h.generation), h.repo) { "watch-key-${++keys}" }

    private fun thing(id: String, name: String, purchased: Boolean = false, rest: String = "") =
        """{"id":"$id","list_id":"$LIST","name":"$name","quantity":"1.000","unit":null,"store":null,"version":3,"purchased":$purchased$rest}"""

    private fun page(vararg items: String, next: String = "null") =
        HttpResult(200, """{"shopping_list":{"id":"$LIST","name":"Mat"},"items":[${items.joinToString(",")}],"next_offset":$next}""")

    private fun serveItems(answer: Any) = h.http.on { if (it.url.contains("/shopping/lists/$LIST")) answer else null }

    private fun items() = (shopping.items(LIST) as ShoppingRead.Loaded).value.items

    @Test
    fun theListsAreReadWithoutTheArchivedOnes() {
        h.http.on {
            HttpResult(
                200,
                """{"lists":[{"id":"$LIST","name":"Mat","open_count":4,"archived":false},{"id":"x","name":"Gammal","open_count":0,"archived":true}]}""",
            )
        }
        assertEquals(listOf(ShoppingListRow(LIST, "Mat", 4)), (shopping.lists() as ShoppingRead.Loaded).value)
    }

    @Test
    fun everyPageOfAListIsRead() {
        h.http.on { page(thing(TASK_A, "Mjölk"), next = "50") }
        h.http.on { if (it.url.contains("offset=50")) page(thing(TASK_B, "Bröd")) else null }
        assertEquals(listOf("Mjölk", "Bröd"), items().map { it.name })
        assertEquals("Mat", (shopping.items(LIST) as ShoppingRead.Loaded).value.name)
    }

    @Test
    fun theDetailIsAmountAndShopAndAPlainOneIsNotSaid() {
        val json = thing(
            TASK_A,
            "Mjölk",
        ).replace(""""quantity":"1.000","unit":null,"store":null""", """"quantity":"2.000","unit":"l","store":"Ica"""")
        serveItems(page(json, thing(TASK_B, "Bröd")))
        assertEquals(listOf("2 l · Ica", null), items().map { it.detail })
    }

    @Test
    fun aTickIsQueuedKeptInViewAndTakenBackByASecondTap() {
        serveItems(page(thing(TASK_A, "Mjölk"), thing(TASK_B, "Bröd", purchased = true)))
        val items = items()
        val row = shopping.rows(items, emptySet()).single()
        assertEquals("what was bought before is left out", "Mjölk", row.item.name)

        assertTrue(shopping.toggle(row))
        val ticked = shopping.rows(items, setOf(TASK_A)).single()
        assertEquals(true to true, ticked.bought to ticked.waiting)
        assertTrue(shopping.rows(items, emptySet()).isEmpty())

        assertTrue(shopping.toggle(ticked))
        assertEquals(false, shopping.rows(items, setOf(TASK_A)).single().bought)
        assertTrue("nothing is left to send", h.outbox.pending().isEmpty())
    }

    @Test
    fun aTickIsSentOnceWithItsVersionAndARefusedOneIsToldOnce() {
        serveItems(page(thing(TASK_A, "Mjölk")))
        h.http.on { if (it.url.contains("/work/today")) HttpResult(200, todayPage()) else null }
        h.http.on { if (it.method == "POST") HttpResult(409, """{"code":"conflict","reason":"stale_version"}""") else null }
        shopping.toggle(shopping.rows(items(), emptySet()).single())

        h.repo.sync()

        val sent = h.http.posts().single()
        assertEquals("watch-key-1", sent.headers["Idempotency-Key"])
        assertEquals(3, JSONObject(String(sent.body!!)).getInt("version"))
        assertTrue(shopping.dropRefused())
        assertFalse(shopping.dropRefused())
        assertFalse("the row is open again", shopping.rows(items(), emptySet()).single().bought)
    }

    @Test
    fun withoutAnAnswerTheCopyIsShownWithItsAgeAndWithoutOneItSaysOffline() {
        serveItems(CompanionException("network"))
        assertEquals(ShoppingRead.Offline, shopping.items(LIST))
        serveItems(page(thing(TASK_A, "Mjölk")))
        items()
        val readAt = h.now
        h.now += 60_000
        serveItems(CompanionException("network"))
        val copy = shopping.items(LIST) as ShoppingRead.Loaded
        assertEquals("Mjölk" to readAt, copy.value.items.single().name to copy.cachedAtMillis)
    }

    @Test
    fun aRoomThatIsOffAndAServerThatFailsAreToldApart() {
        serveItems(HttpResult(404, """{"code":"not_found"}"""))
        assertEquals(ShoppingRead.Unavailable, shopping.items(LIST))
        serveItems(HttpResult(503, ""))
        assertEquals(ShoppingRead.Offline, shopping.items(LIST))
        serveItems(HttpResult(200, "<html>"))
        assertEquals(ShoppingRead.Unavailable, shopping.items(LIST))
    }
}

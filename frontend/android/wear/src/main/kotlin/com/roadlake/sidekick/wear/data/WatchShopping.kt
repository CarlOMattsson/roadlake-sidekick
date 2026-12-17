package com.roadlake.sidekick.wear.data

import com.roadlake.sidekick.companion.CompanionException
import com.roadlake.sidekick.today.EnqueueResult
import com.roadlake.sidekick.today.OfflineReads
import com.roadlake.sidekick.today.TakeBack
import com.roadlake.sidekick.today.TodayRepository
import org.json.JSONException
import org.json.JSONObject
import java.math.BigDecimal
import java.text.NumberFormat

data class ShoppingListRow(val id: String, val name: String, val openCount: Int)

/** An item as the server has it. [detail] is its amount and shop in short, or null. */
data class ShoppingItem(val id: String, val name: String, val detail: String?, val version: Int, val purchased: Boolean)

/** A list with its name and its items, in the server's order. */
data class ShoppingListItems(val name: String, val items: List<ShoppingItem>)

/** An item as the watch draws it: [bought] is what the server will have once the queue is sent, [waiting] while it is not. */
data class ShoppingRow(val item: ShoppingItem, val bought: Boolean, val waiting: Boolean)

/** How a read ended. [Loaded.cachedAtMillis] is set when no answer came and this is the watch's own copy. */
sealed interface ShoppingRead<out T> {
    data class Loaded<T>(val value: T, val cachedAtMillis: Long?) : ShoppingRead<T>

    /** No answer, and nothing kept from before. */
    data object Offline : ShoppingRead<Nothing>

    /** The server has the room switched off, the list is gone, or the watch lacks the right. */
    data object Unavailable : ShoppingRead<Nothing>
}

/**
 * The shopping lists on the watch: read through the same offline copy as the phone app ([OfflineReads], encrypted here), and
 * ticked through the same durable outbox ([TodayRepository.enqueuePurchase]). Free of Android types. Names are never logged.
 */
class WatchShopping(private val reads: OfflineReads, private val repository: TodayRepository, private val newKey: () -> String) {
    fun lists(): ShoppingRead<List<ShoppingListRow>> = read(LISTS, emptyMap()) { body ->
        val rows = body.getJSONArray("lists")
        List(rows.length()) { rows.getJSONObject(it) }
            .filterNot { it.optBoolean("archived") }
            .map { ShoppingListRow(it.getString("id"), it.getString("name"), it.optInt("open_count")) }
    }

    /** Every item of a list, in the server's order. A list that never ends is cut after [MAX_PAGES] pages. */
    fun items(listId: String): ShoppingRead<ShoppingListItems> {
        val items = ArrayList<ShoppingItem>()
        var name = ""
        var cachedAt: Long? = null
        var offset: Int? = 0
        var pages = 0
        while (offset != null && pages < MAX_PAGES) {
            val query = if (offset == 0) emptyMap() else mapOf("offset" to listOf(offset.toString()))
            var next: Int? = null
            val page = read("$LISTS/$listId", query) { body ->
                next = if (body.isNull("next_offset")) null else body.getInt("next_offset")
                name = body.getJSONObject("shopping_list").getString("name")
                val rows = body.getJSONArray("items")
                List(rows.length()) { itemOf(rows.getJSONObject(it)) }
            }
            if (page !is ShoppingRead.Loaded) {
                // The first pages are worth more than none: what is missing is said by the age of the copy.
                if (items.isNotEmpty()) return ShoppingRead.Loaded(ShoppingListItems(name, items), cachedAt ?: 0L)
                return if (page is ShoppingRead.Offline) ShoppingRead.Offline else ShoppingRead.Unavailable
            }
            items += page.value
            cachedAt = oldest(cachedAt, page.cachedAtMillis)
            offset = next
            pages++
        }
        return ShoppingRead.Loaded(ShoppingListItems(name, items), cachedAt)
    }

    /**
     * What to draw of [items]: those still to buy, and those ticked during this visit ([touched]) where they stood, so a slip
     * can be undone. Anything bought earlier is left out.
     */
    fun rows(items: List<ShoppingItem>, touched: Set<String>): List<ShoppingRow> {
        val queued = repository.queuedPurchases().associate { it.subjectId to it.purchased }
        return items.map { ShoppingRow(it, queued[it.id] ?: it.purchased, it.id in queued) }.filter { !it.bought || it.item.id in touched }
    }

    /** Ticks or unticks [row] in the queue; the sync sends it. An unsent tick is simply taken back. False when it could not be kept. */
    fun toggle(row: ShoppingRow): Boolean {
        if (row.waiting) return repository.takeBackPurchase(row.item.id) != TakeBack.NONE
        val written = repository.enqueuePurchase(
            repository.pairingGeneration(),
            row.item.id,
            row.item.version,
            purchased = !row.bought,
            idempotencyKey = newKey(),
        )
        return written.result == EnqueueResult.QUEUED
    }

    /** Removes the ticks the server refused or that grew too old. True when there were any: the watch says so, once. */
    fun dropRefused(): Boolean {
        val refused = repository.failedWrites()
        refused.forEach { repository.discardFailedWrite(it.idempotencyKey) }
        return refused.isNotEmpty()
    }

    private fun <T> read(path: String, query: Map<String, List<String>>, parse: (JSONObject) -> T): ShoppingRead<T> {
        val answer = try {
            reads.request("GET", path, query, null, null)
        } catch (_: CompanionException) {
            return ShoppingRead.Offline
        }
        if (answer.response.status != 200) return if (answer.response.status >= 500) ShoppingRead.Offline else ShoppingRead.Unavailable
        return try {
            ShoppingRead.Loaded(parse(JSONObject(answer.response.body)), answer.cachedAtMillis)
        } catch (_: JSONException) {
            ShoppingRead.Unavailable
        } catch (_: NumberFormatException) {
            ShoppingRead.Unavailable
        }
    }

    private fun itemOf(json: JSONObject): ShoppingItem {
        val quantity = BigDecimal(json.optString("quantity", "1"))
        val unit = textOf(json, "unit")
        // "2.000" is how the server keeps two of something; one of something is not worth saying.
        val amount = if (quantity.compareTo(BigDecimal.ONE) == 0 && unit == null) {
            null
        } else {
            listOfNotNull(NumberFormat.getInstance().format(quantity), unit).joinToString(" ")
        }
        return ShoppingItem(
            id = json.getString("id"),
            name = json.getString("name"),
            detail = listOfNotNull(amount, textOf(json, "store")).joinToString(" · ").ifEmpty { null },
            version = json.getInt("version"),
            purchased = json.getBoolean("purchased"),
        )
    }

    private fun textOf(json: JSONObject, name: String): String? = if (json.isNull(name)) null else json.optString(name).ifBlank { null }

    private fun oldest(a: Long?, b: Long?): Long? = if (a == null || b == null) a ?: b else minOf(a, b)

    private companion object {
        const val LISTS = "/companion/v1/shopping/lists"
        const val MAX_PAGES = 4
    }
}

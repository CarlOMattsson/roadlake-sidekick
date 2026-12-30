package com.roadlake.sidekick.interruptions

/**
 * Opaque ids for what the page may point at but not see: package names, rules, opened settings. They hold as long as the
 * page does and are used from the plugin's one thread.
 */
internal class Handles<T : Any>(private val prefix: String) {
    private val ids = LinkedHashMap<T, String>()

    fun of(value: T): String = ids.getOrPut(value) { "$prefix${ids.size + 1}" }

    operator fun get(id: String?): T? = ids.entries.firstOrNull { it.value == id }?.key
}

/**
 * An app as the page knows it: its [label], or [unknown] when that cannot be read, and an id. The second app of the same
 * name is "Name (2)", for as long as the page is open, so that a rule and the list's row can be told to be the same app's.
 * Android answers with the package name for an app that has no label, and that must not cross either.
 */
internal class AppNames(private val unknown: () -> String, private val label: (String) -> String?) {
    private val ids = Handles<String>("a")
    private val named = HashMap<String, MutableList<String>>()

    fun id(packageName: String): String = ids.of(packageName)

    fun name(packageName: String): String {
        val name = label(packageName)?.takeUnless { it.isBlank() || it == packageName } ?: unknown()
        val same = named.getOrPut(name) { mutableListOf() }
        if (packageName !in same) same.add(packageName)
        val place = same.indexOf(packageName)
        return if (place == 0) name else "$name\u00a0(${place + 1})"
    }
}

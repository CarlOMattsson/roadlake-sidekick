package com.roadlake.sidekick.attention

/**
 * Whether a channel's id or name points at a person, for an app that says nothing else about it: a name from the
 * notification in the channel, the channel's name as a word in such a name, a phone number or an address.
 */
internal object ChannelNames {
    /** A shorter name, such as "Bo", counts only as a word of its own: the letters are in many ordinary words. */
    private const val PART_OF_A_WORD_FROM = 3

    /** An at sign (mail and chat addresses), or a number with a plus, a leading zero or a Swedish mobile prefix. */
    private val ADDRESS = Regex("@|(\\+|(?<!\\d)0)\\d([ -]?\\d){5,}|(?<!\\d)46[ -]?7([ -]?\\d){8}(?!\\d)")

    fun personal(ids: List<String>, channelName: String?, names: List<String>): Boolean {
        val channel = ids + listOfNotNull(channelName)
        if (channel.any { ADDRESS.containsMatchIn(it) }) return true
        val named = names.map { it.trim() }.filter { it.isNotEmpty() }
        // "Anna" names a channel of the sender "Anna Svensson".
        val title = channelName?.trim()?.takeIf { it.isNotEmpty() }?.let { word(it) }
        return named.any { name ->
            title?.containsMatchIn(name) == true ||
                if (name.length >= PART_OF_A_WORD_FROM) {
                    channel.any { it.contains(name, ignoreCase = true) }
                } else {
                    val short = word(name)
                    channel.any { short.containsMatchIn(it) }
                }
        }
    }

    private fun word(text: String) = Regex("(?<![\\p{L}\\d])${Regex.escape(text)}(?![\\p{L}\\d])", RegexOption.IGNORE_CASE)
}

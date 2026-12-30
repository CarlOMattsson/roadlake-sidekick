package com.roadlake.sidekick.attention

import java.io.File
import java.io.IOException
import java.util.TimeZone

internal const val HOUR = 3_600_000L
internal const val MINUTE = 60_000L

/** Noon UTC on a made-up day, so that a few hours either way stay on the same day. */
internal const val NOON = 1_800_014_400_000L
internal val UTC: TimeZone = TimeZone.getTimeZone("UTC")

internal fun observed(
    key: String = "0|com.example.chat|1|null|10001",
    packageName: String = "com.example.chat",
    otherProfile: Boolean = false,
    channelId: String? = "messages",
    channelName: String? = "Messages",
    conversation: Boolean = false,
    parentChannelId: String? = null,
    postedChannelId: String? = channelId,
    messagingStyle: Boolean = false,
    shortcut: Boolean = false,
    category: String? = null,
    ongoing: Boolean = false,
    noClear: Boolean = false,
    foregroundService: Boolean = false,
    insistent: Boolean = false,
    clearable: Boolean = true,
    fullScreen: Boolean = false,
    callStyle: Boolean = false,
    secret: Boolean = false,
    groupSummary: Boolean = false,
    groupKey: String? = null,
    postedAt: Long = NOON,
    alertedAt: Long = 0,
    names: List<String> = emptyList(),
    body: List<String> = listOf("Lunch at twelve?"),
    content: (() -> NotificationText)? = null,
) = Observed(
    key = key,
    packageName = packageName,
    otherProfile = otherProfile,
    channelId = channelId,
    channelName = channelName,
    conversation = conversation,
    parentChannelId = parentChannelId,
    postedChannelId = postedChannelId,
    messagingStyle = messagingStyle,
    shortcut = shortcut,
    category = category,
    ongoing = ongoing,
    noClear = noClear,
    foregroundService = foregroundService,
    insistent = insistent,
    clearable = clearable,
    fullScreen = fullScreen,
    callStyle = callStyle,
    secret = secret,
    groupSummary = groupSummary,
    groupKey = groupKey,
    postedAt = postedAt,
    alertedAt = alertedAt,
    content = content ?: { NotificationText(names, body) },
)

/** Reversible and visible: what the store writes can be read back and searched by a test. */
internal class FakeCipher : AttentionCipher {
    var erased = 0
    var lost = false
    var unavailable = false
    var failWrites = false
    var seals = 0

    override fun seal(plain: ByteArray): ByteArray {
        if (unavailable || failWrites) throw IOException("fake")
        seals++
        return plain.map { (it.toInt() xor MASK).toByte() }.toByteArray()
    }

    override fun open(sealed: ByteArray): ByteArray? {
        if (unavailable) throw IOException("fake")
        if (lost) return null
        return sealed.map { (it.toInt() xor MASK).toByte() }.toByteArray()
    }

    override fun erase() {
        erased++
        lost = false
    }

    private companion object {
        const val MASK = 0x5A
    }
}

internal class FakeSettings(override var paused: Boolean = false, override var resumedAt: Long = 0) : AttentionSettings

internal class Harness(val directory: File) {
    var now = NOON
    val cipher = FakeCipher()
    val settings = FakeSettings()
    val logged = mutableListOf<AttentionEvent>()

    /** The owner's rules as the protection check reads them; null when they cannot be read. */
    var rules: List<Rule>? = emptyList()
    var controller = newProcess()

    /** A new process over the same files. */
    fun newProcess(): AttentionController {
        controller = AttentionController(
            store = AttentionStore(directory, cipher),
            settings = settings,
            // A still clock: the check's time budget has its own test, and a cold or loaded machine must not trip it here.
            protection = Protection(dialerPackage = { "com.example.dialer" }, rules = { rules }, nanoTime = { 0L }),
            zone = { UTC },
            clock = { now },
            log = { logged.add(it) },
        )
        return controller
    }

    fun report() = controller.report(granted = true, smsPackage = "com.example.sms")

    fun storedText(): String = directory.walk().filter { it.isFile }.joinToString("\n") { file ->
        val bytes = file.readBytes()
        String(bytes, Charsets.UTF_8) + "\n" + String(cipher.open(bytes)!!, Charsets.UTF_8)
    }
}

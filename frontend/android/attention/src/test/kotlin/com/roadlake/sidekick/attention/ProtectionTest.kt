package com.roadlake.sidekick.attention

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** NB-03: every signal of ADR-017 section 3 makes a notification protected, and so does a failure of the check. */
class ProtectionTest {
    // A still clock: what protects is asked here, the time budget has its own test below.
    private val protection = Protection(dialerPackage = { "com.example.dialer" }, nanoTime = { 0L })

    private fun by(notification: Observed): ProtectedBy? = (protection.check(notification) as? Check.Protected)?.by

    @Test
    fun `what Android and the app say about it protects`() {
        val categories = listOf(
            "call", "missed_call", "voicemail", "alarm", "stopwatch", "navigation", "transport", "progress", "service",
            "sys", "err", "status", "location_sharing", "workout", "car_emergency", "car_warning", "car_information",
        )
        for (category in categories) assertEquals(category, ProtectedBy.ANDROID, by(observed(category = category)))
        val flags = mapOf(
            "ongoing" to observed(ongoing = true),
            "no clear" to observed(noClear = true),
            "foreground service" to observed(foregroundService = true),
            "insistent" to observed(insistent = true),
            "not clearable" to observed(clearable = false),
            "full screen" to observed(fullScreen = true),
            "call style" to observed(callStyle = true),
            "secret" to observed(secret = true),
        )
        for ((name, notification) in flags) assertEquals(name, ProtectedBy.ANDROID, by(notification))
    }

    @Test
    fun `who sent it protects`() {
        val senders = listOf(
            "com.google.android.dialer", "com.google.android.deskclock", "com.example.dialer", "android", "com.android.systemui",
            "com.android.settings", "com.google.android.gms", "io.heckel.ntfy", "com.bankid.bus", "se.bankgirot.swish",
            "se.example.mobilbank", "com.google.android.apps.authenticator2", "com.x8bit.bitwarden",
        )
        for (sender in senders) assertEquals(sender, ProtectedBy.SENDER, by(observed(packageName = sender)))
    }

    @Test
    fun `banks and payments without bank in their package name are protected`() {
        val senders = listOf(
            "se.lf.mobile.android", "se.wasakredit.mobil", "com.nordnet", "com.myklarnamobile", "com.nordea.mobiletoken",
            "com.kivra.Kivra", "com.resurs.rbapp", "com.qliro.qliro", "com.northmill.rebilla", "com.anyfin.app",
            "com.lysaapp.prod", "com.walleypay.app", "se.marginalen.android", "com.americanexpress.android.acctsvcs.se",
            "com.samsung.android.spay", "com.lunarway.app", "de.number26.android", "de.traderepublic.app",
        )
        for (sender in senders) assertEquals(sender, ProtectedBy.SENDER, by(observed(packageName = sender)))
    }

    @Test
    fun `codes, resets and security warnings protect, in Swedish and English`() {
        val texts = listOf(
            "Your verification code is 482913",
            "482 913 is your login code",
            "G-482913 is your Example verification code.",
            "Din engångskod är 4829",
            "Säkerhetskod: 482-913",
            "Use code K7Q2M9 to sign in",
            "Ange koden 59302 för att logga in",
            "Reset your password",
            "Password reset requested",
            "Återställ ditt lösenord",
            "A new sign-in from a new device",
            "Ny inloggning på ditt konto",
            "Suspicious activity on your account",
            "Misstänkt aktivitet på ditt konto",
            "Your card has been blocked",
            "Ditt kort är spärrat",
            "Security alert for your account",
            "Säkerhetsvarning",
            "Do not share this with anyone",
            "Dela inte detta med någon",
            "Sensitive notification content hidden",
        )
        for (text in texts) assertEquals(text, ProtectedBy.TEXT, by(observed(body = listOf(text))))
    }

    @Test
    fun `a code word in the title and the digits in the body protect`() {
        assertEquals(ProtectedBy.TEXT, by(observed(names = listOf("Verification code"), body = listOf("482913"))))
    }

    @Test
    fun `ordinary text is not protected`() {
        val texts = listOf(
            "Lunch at twelve?",
            "Your parcel arrives today",
            "Rea i 2027: 1500 kr rabatt på soffor",
            "The meeting moved to room 4",
            "Kodak has a new camera",
        )
        for (text in texts) assertEquals(text, null, by(observed(body = listOf(text))))
    }

    @Test
    fun `the text is not read when another signal already protects`() {
        var reads = 0
        val content = {
            reads++
            NotificationText(emptyList(), listOf("anything"))
        }
        by(observed(category = "call", content = content))
        by(observed(packageName = "com.bankid.bus", content = content))
        assertEquals(0, reads)
    }

    private fun byRules(notification: Observed, rules: List<Rule>?): ProtectedBy? =
        (Protection({ null }, { rules }, { 0L }).check(notification) as? Check.Protected)?.by

    private val chat = "com.example.chat"
    private val protectedApp = Rule(Selector.App(chat, emptySet()), RuleOutcome.PROTECT)
    private val protectedChannel = Rule(Selector.Channel(chat, "messages"), RuleOutcome.PROTECT)

    @Test
    fun `what the owner protected is protected without its text being read`() {
        var reads = 0
        val content = {
            reads++
            NotificationText(emptyList(), listOf("anything"))
        }
        for (channelId in listOf("messages", "added_later", null)) {
            assertEquals(ProtectedBy.OWNER, byRules(observed(channelId = channelId, content = content), listOf(protectedApp)))
        }
        assertEquals(ProtectedBy.OWNER, byRules(observed(content = content), listOf(protectedChannel)))
        assertEquals(0, reads)
    }

    @Test
    fun `a protected channel also covers a conversation moved out of it and a channel that cannot be read`() {
        val rules = listOf(protectedChannel)
        val moved = observed(channelId = "a_conversation", postedChannelId = "messages")
        val child = observed(channelId = "a_conversation", parentChannelId = "messages", postedChannelId = null)
        for (notification in listOf(moved, child, observed(channelId = null))) assertEquals(ProtectedBy.OWNER, byRules(notification, rules))
    }

    @Test
    fun `protection reaches no other channel or app, and the other outcomes protect nothing`() {
        assertEquals(null, byRules(observed(channelId = "offers"), listOf(protectedChannel)))
        assertEquals(null, byRules(observed(packageName = "com.example.news"), listOf(protectedApp, protectedChannel)))
        for (outcome in listOf(RuleOutcome.PASS, RuleOutcome.DIGEST)) {
            assertEquals(null, byRules(observed(), listOf(Rule(protectedChannel.selector, outcome))))
        }
    }

    @Test
    fun `rules that cannot be read protect`() {
        assertEquals(ProtectedBy.FAILURE, byRules(observed(), null))
    }

    @Test
    fun `a text that cannot be read protects`() {
        assertEquals(ProtectedBy.FAILURE, by(observed(content = { throw IllegalStateException("unreadable") })))
    }

    @Test
    fun `a check that takes too long protects`() {
        var time = 0L
        val slow = Protection(dialerPackage = { null }, nanoTime = { time.also { time += 1_000_000_000L } })
        assertEquals(ProtectedBy.FAILURE, (slow.check(observed()) as Check.Protected).by)
    }

    @Test
    fun `a text longer than the check reads protects`() {
        assertEquals(ProtectedBy.FAILURE, by(observed(body = listOf("a ".repeat(10_000)))))
    }

    @Test
    fun `a failing dialer lookup protects`() {
        val broken = Protection(dialerPackage = { throw SecurityException("no") }, nanoTime = { 0L })
        assertTrue(broken.check(observed()) is Check.Protected)
    }
}

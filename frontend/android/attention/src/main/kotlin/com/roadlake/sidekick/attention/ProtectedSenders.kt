package com.roadlake.sidekick.attention

/**
 * The apps whose notifications are protected whatever they say (ADR-017 section 3, signal 2). Version 1, a starting
 * list: an entry that matches no installed app costs nothing, a missing one is corrected in a release. [FRAGMENTS] lean
 * towards protecting the banks and authenticators that are not named. The names of banks and payments are those of their
 * Google Play pages (play.google.com/store/apps/details?id=...), read 2026-12-23.
 */
internal object ProtectedSenders {
    private val PACKAGES = setOf(
        // Android's system, settings and security services.
        "android",
        "com.android.systemui",
        "com.android.settings",
        "com.android.permissioncontroller",
        "com.google.android.permissioncontroller",
        "com.google.android.gms",
        "com.google.android.apps.safetyhub",
        // Phone and clock.
        "com.android.phone",
        "com.android.server.telecom",
        "com.android.dialer",
        "com.google.android.dialer",
        "com.samsung.android.dialer",
        "com.samsung.android.incallui",
        "com.android.incallui",
        "com.android.deskclock",
        "com.google.android.deskclock",
        "com.sec.android.app.clockpackage",
        // Sidekick's push distributor.
        "io.heckel.ntfy",
        // Identity, authenticators and password managers.
        "com.verisec.freja.eid",
        "com.azure.authenticator",
        "com.authy.authy",
        "com.duosecurity.duomobile",
        "com.okta.android.auth",
        "com.x8bit.bitwarden",
        "com.onepassword.android",
        "com.agilebits.onepassword",
        "com.lastpass.lpandroid",
        "com.dashlane",
        "proton.android.pass",
        // Banks and payments that have no "bank" in the name.
        "se.bankgirot.swish",
        "se.seb.privatkund",
        "se.nordea.mobiletoken",
        "com.revolut.revolut",
        "com.paypal.android.p2pmobile",
        "com.transferwise.android",
        "com.klarna.android",
        "com.google.android.apps.walletnfcrel",
        "com.samsung.android.spay",
        "se.lf.mobile.android",
        "se.wasakredit.mobil",
        "se.marginalen.android",
        "com.nordnet",
        "com.lysaapp.prod",
        "com.nordea.mobiletoken",
        "com.myklarnamobile",
        "com.qliro.qliro",
        "com.walleypay.app",
        "com.resurs.rbapp",
        "com.northmill.rebilla",
        "com.anyfin.app",
        "com.americanexpress.android.acctsvcs.se",
        "com.lunarway.app",
        "de.number26.android",
        "de.traderepublic.app",
        "com.kivra.Kivra",
    )

    private val FRAGMENTS = listOf("bank", "authenticator", "password")

    fun matches(packageName: String, dialerPackage: String?): Boolean =
        packageName in PACKAGES || packageName == dialerPackage || FRAGMENTS.any { packageName.contains(it, ignoreCase = true) }
}

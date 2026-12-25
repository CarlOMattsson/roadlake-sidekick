package com.roadlake.sidekick.attention

/**
 * The patterns of ADR-017 section 3, signal 3: Swedish and English, version 1. A match can only protect, so they lean
 * that way. Each expression is run on its own and compared by position, which keeps the work linear in the text.
 */
internal object ProtectedText {
    /** How far apart a word for a code and a code may stand. */
    private const val NEAR = 80

    private val CODE_WORD = Regex(
        "code(?![\\p{L}])|kod(en)?(?![\\p{L}])|\\botp\\b|\\bpin\\b|verif|sign[- ]?in|log[- ]?in|logga in|inlogg|" +
            "lösenord|password|2fa|mfa|authentic|engångs|bekräfta|confirm",
        RegexOption.IGNORE_CASE,
    )

    /** Four to eight digits, or two groups of three. */
    private val DIGITS = Regex("(?<![\\p{L}\\d])(\\d{4,8}|\\d{3}[ -]\\d{3})(?![\\p{L}\\d])")

    /** Capitals and digits mixed, such as K7Q2M9. Case matters: ordinary words are not codes. */
    private val MIXED = Regex("(?<![\\p{L}\\d])(?=[A-Z0-9]{0,9}[A-Z])(?=[A-Z0-9]{0,9}\\d)[A-Z0-9]{5,10}(?![\\p{L}\\d])")

    private val PHRASES = Regex(
        listOf(
            "password reset", "reset (your |the )?password", "forgot(ten)? (your )?password", "återställ\\p{L}*( ditt| din)? lösenord",
            "lösenordsåterställning", "glömt lösenord", "new device", "new sign[- ]?in", "new log[- ]?in", "ny enhet", "ny inloggning",
            "suspicious", "unusual (activity|sign)", "misstänkt", "ovanlig (aktivitet|inloggning)", "security (alert|warning|code)",
            "säkerhetsvarning", "säkerhetslarm", "card (has been |is )?(blocked|locked|frozen)", "kort(et)? (är |har )?(spärr|blocker)",
            "spärrat", "account (has been |is )?(locked|suspended|compromised)", "konto(t)? (är |har )?(låst|spärr|kapat)",
            "do not share", "don['’]t share", "never share", "dela (inte|aldrig)", "lämna (inte|aldrig) ut",
            // Android's placeholder where it has hidden a code (Android 15 and later).
            "sensitive (notification )?content (is )?hidden", "känslig\\p{L}*[^\\n]{0,40}(dold|dolt)",
        ).joinToString("|"),
        RegexOption.IGNORE_CASE,
    )

    /** Calling this loads the object, which compiles the expressions and runs them once. */
    fun prepare() = Unit

    init {
        // The first run of an expression loads classes; a made-up text takes that cost here.
        matches("code 0000")
    }

    fun matches(text: String): Boolean {
        if (PHRASES.containsMatchIn(text)) return true
        val words = CODE_WORD.findAll(text).map { it.range }.toList()
        if (words.isEmpty()) return false
        val codes = (DIGITS.findAll(text) + MIXED.findAll(text)).map { it.range }
        return codes.any { code -> words.any { word -> code.first - word.last <= NEAR && word.first - code.last <= NEAR } }
    }
}

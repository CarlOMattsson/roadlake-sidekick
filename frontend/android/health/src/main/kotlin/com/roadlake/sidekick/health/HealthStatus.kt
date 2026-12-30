package com.roadlake.sidekick.health

enum class StorageState(val wire: String) { OFF("off"), ON("on"), PAUSED("paused"), DELETING("deleting") }

enum class ReadState(val wire: String) {
    OFF("off"),
    UNAVAILABLE("unavailable"),
    NOT_ALLOWED("not_allowed"),
    NO_DATA("no_data"),
    FAILED("failed"),
    READY("ready"),
}

data class CategoryStatus(
    val category: HealthCategory,
    /** The owner's read switch. */
    val reading: Boolean,
    val storage: StorageState,
    val state: ReadState,
    val latest: HealthDay?,
)

/** What the screens are told; see `frontend/src/mobile/health-native.ts`. */
data class HealthStatus(
    val feature: Boolean,
    val availability: HealthAvailability,
    val paired: Boolean,
    val categories: List<CategoryStatus>,
    val checkIns: StorageState,
    /** Withdrawn here, and not yet confirmed deleted by the server: categories and consents about who reads. */
    val deleting: List<String>,
    val waiting: Int,
    val held: Boolean,
)

/** A refusal with a closed code: the only thing about it that reaches the page. */
class HealthException(val code: String) : Exception(code)

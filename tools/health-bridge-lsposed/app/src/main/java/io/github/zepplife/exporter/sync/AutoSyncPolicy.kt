package io.github.zepplife.exporter.sync

import io.github.zepplife.exporter.config.AutoSyncMode
import io.github.zepplife.exporter.config.SyncFrequency

enum class SyncDecision {
    SKIP_DISABLED,
    SKIP_NO_CLOUD,
    SKIP_NO_DATA,
    SKIP_NO_CHANGE,
    SKIP_FREQUENCY_WINDOW,
    SKIP_FAILURE_BACKOFF,
    SEED_LOCAL_BASELINE,
    RUN_INITIAL_CLOUD,
    RUN_DELTA_SYNC
}

object AutoSyncPolicy {
    const val FAILURE_BACKOFF_MS = 30 * 60_000L

    fun hasAnyData(watermark: String): Boolean {
        val parts = watermark.split("|")
        val wCount = parts.getOrNull(0)?.toLongOrNull() ?: 0L
        val eCount = parts.getOrNull(2)?.toLongOrNull() ?: 0L
        val dailyCount = parts.getOrNull(4)?.toLongOrNull() ?: 0L
        return wCount > 0L || eCount > 0L || dailyCount > 0L
    }

    fun hasDailyChange(previous: String?, current: String): Boolean {
        val parts = current.split("|")
        if ((parts.getOrNull(4)?.toLongOrNull() ?: 0L) <= 0L) return false
        return previous?.split("|")?.drop(4) != parts.drop(4)
    }

    fun decide(
        mode: AutoSyncMode,
        frequency: SyncFrequency,
        hasValidCloud: Boolean,
        nowMs: Long,
        lastSuccessAtMs: Long,
        lastAttemptAtMs: Long,
        lastWatermark: String?,
        currentWatermark: String
    ): SyncDecision {
        if (mode == AutoSyncMode.OFF) return SyncDecision.SKIP_DISABLED
        if (mode == AutoSyncMode.CLOUD_INBOX && !hasValidCloud) return SyncDecision.SKIP_NO_CLOUD
        if (!hasAnyData(currentWatermark)) return SyncDecision.SKIP_NO_DATA
        if (lastAttemptAtMs > lastSuccessAtMs && (nowMs - lastAttemptAtMs) in 0 until FAILURE_BACKOFF_MS) {
            return SyncDecision.SKIP_FAILURE_BACKOFF
        }
        if (lastWatermark == null) {
            return if (mode == AutoSyncMode.CLOUD_INBOX) {
                SyncDecision.RUN_INITIAL_CLOUD
            } else {
                SyncDecision.SEED_LOCAL_BASELINE
            }
        }
        if (currentWatermark == lastWatermark) return SyncDecision.SKIP_NO_CHANGE
        if (frequency.minIntervalMs > 0L && lastSuccessAtMs > 0L && (nowMs - lastSuccessAtMs) < frequency.minIntervalMs) {
            return SyncDecision.SKIP_FREQUENCY_WINDOW
        }
        return SyncDecision.RUN_DELTA_SYNC
    }
}

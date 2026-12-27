package io.github.zepplife.exporter.sync

import io.github.zepplife.exporter.config.AutoSyncMode
import io.github.zepplife.exporter.config.BridgeConfig
import io.github.zepplife.exporter.config.CloudMode
import io.github.zepplife.exporter.config.SyncFrequency
import org.junit.Assert.*
import org.junit.Test

class AutoSyncPolicyTest {

    @Test
    fun `decide skips when disabled no cloud or empty data`() {
        assertEquals(
            SyncDecision.SKIP_DISABLED,
            AutoSyncPolicy.decide(AutoSyncMode.OFF, SyncFrequency.ON_CHANGE, true, 1000L, 0L, 0L, null, "2|100|5|200")
        )
        assertEquals(
            SyncDecision.SKIP_NO_CLOUD,
            AutoSyncPolicy.decide(AutoSyncMode.CLOUD_INBOX, SyncFrequency.ON_CHANGE, false, 1000L, 0L, 0L, null, "2|100|5|200")
        )
        assertEquals(
            SyncDecision.SKIP_NO_DATA,
            AutoSyncPolicy.decide(AutoSyncMode.CLOUD_INBOX, SyncFrequency.ON_CHANGE, true, 1000L, 0L, 0L, null, "0|0|0|0")
        )
    }

    @Test
    fun `decide uploads initial cloud snapshot and seeds local baseline`() {
        assertEquals(
            SyncDecision.RUN_INITIAL_CLOUD,
            AutoSyncPolicy.decide(AutoSyncMode.CLOUD_INBOX, SyncFrequency.ONCE_DAILY, true, 1000L, 0L, 0L, null, "2|100|282|200")
        )
        assertEquals(
            SyncDecision.SEED_LOCAL_BASELINE,
            AutoSyncPolicy.decide(AutoSyncMode.LOCAL_NOTIFY, SyncFrequency.ON_CHANGE, false, 1000L, 0L, 0L, null, "2|100|282|200")
        )
    }

    @Test
    fun `decide enforces unchanged skip frequency window and failure backoff`() {
        val hour = 3600_000L
        assertEquals(
            SyncDecision.SKIP_NO_CHANGE,
            AutoSyncPolicy.decide(AutoSyncMode.CLOUD_INBOX, SyncFrequency.ON_CHANGE, true, 10 * hour, hour, hour, "2|100|5|200", "2|100|5|200")
        )
        assertEquals(
            SyncDecision.SKIP_FREQUENCY_WINDOW,
            AutoSyncPolicy.decide(AutoSyncMode.CLOUD_INBOX, SyncFrequency.TWICE_DAILY, true, 6 * hour, hour, hour, "2|100|5|200", "2|100|6|300")
        )
        assertEquals(
            SyncDecision.RUN_DELTA_SYNC,
            AutoSyncPolicy.decide(AutoSyncMode.CLOUD_INBOX, SyncFrequency.TWICE_DAILY, true, 14 * hour, hour, hour, "2|100|5|200", "2|100|6|300")
        )
        assertEquals(
            SyncDecision.SKIP_FREQUENCY_WINDOW,
            AutoSyncPolicy.decide(AutoSyncMode.CLOUD_INBOX, SyncFrequency.ONCE_DAILY, true, 14 * hour, hour, hour, "2|100|5|200", "2|100|6|300")
        )
        assertEquals(
            SyncDecision.RUN_DELTA_SYNC,
            AutoSyncPolicy.decide(AutoSyncMode.CLOUD_INBOX, SyncFrequency.ONCE_DAILY, true, 26 * hour, hour, hour, "2|100|5|200", "2|100|6|300")
        )
        assertEquals(
            SyncDecision.SKIP_FAILURE_BACKOFF,
            AutoSyncPolicy.decide(AutoSyncMode.CLOUD_INBOX, SyncFrequency.ON_CHANGE, true, 10 * hour + 10 * 60_000L, hour, 10 * hour, "2|100|5|200", "2|100|6|300")
        )
        assertEquals(
            SyncDecision.RUN_DELTA_SYNC,
            AutoSyncPolicy.decide(AutoSyncMode.CLOUD_INBOX, SyncFrequency.ON_CHANGE, true, 11 * hour, hour, 10 * hour, "2|100|5|200", "2|100|6|300")
        )
    }

    @Test
    fun `daily only changes trigger sync without requiring a new workout`() {
        val old = "0|0|0|0|1|old"
        val new = "0|0|0|0|1|new"
        assertTrue(AutoSyncPolicy.hasAnyData(new))
        assertTrue(AutoSyncPolicy.hasDailyChange(old, new))
        assertFalse(AutoSyncPolicy.hasDailyChange(new, new))
        assertFalse(AutoSyncPolicy.hasDailyChange(old, "0|0|0|0|0|empty"))
        assertEquals(SyncDecision.RUN_DELTA_SYNC,
            AutoSyncPolicy.decide(AutoSyncMode.CLOUD_INBOX, SyncFrequency.ON_CHANGE, true, 1000L, 0L, 0L, old, new))
    }

    @Test
    fun `bridge config persists sync frequency across json round trip`() {
        val cfg = BridgeConfig(
            autoSyncMode = AutoSyncMode.CLOUD_INBOX,
            syncFrequency = SyncFrequency.TWICE_DAILY,
            cloudMode = CloudMode.WEBDAV,
            davUrl = "https://dav.example.com"
        )
        val parsed = BridgeConfig.fromJson(cfg.toJson())
        assertEquals(SyncFrequency.TWICE_DAILY, parsed.syncFrequency)
    }

    @Test
    fun `bridge config defaults cloudNotify true and round trips json and pairing`() {
        assertTrue(BridgeConfig().cloudNotify)
        val disabled = BridgeConfig(cloudNotify = false)
        assertFalse(BridgeConfig.fromJson(disabled.toJson()).cloudNotify)
        assertTrue(BridgeConfig.fromJson("{}").cloudNotify)

        val pairingOff = BridgeConfig.fromRehabClipboardJson("""{"schema":"rehab-health-bridge-pairing-v1","cloudNotify":false}""", BridgeConfig(cloudNotify = true))
        assertNotNull(pairingOff)
        assertFalse(pairingOff!!.cloudNotify)

        val pairingInherit = BridgeConfig.fromRehabClipboardJson("""{"schema":"rehab-health-bridge-pairing-v1"}""", BridgeConfig(cloudNotify = false))
        assertNotNull(pairingInherit)
        assertFalse(pairingInherit!!.cloudNotify)
    }

    @Test
    fun `failed cloud upload retries automatically after backoff when watermark is preserved`() {
        val min = 60_000L
        val attemptAt = 100 * min
        assertEquals(
            SyncDecision.SKIP_FAILURE_BACKOFF,
            AutoSyncPolicy.decide(AutoSyncMode.CLOUD_INBOX, SyncFrequency.ONCE_DAILY, true, attemptAt + 10 * min, 0L, attemptAt, "1|10|2|20", "1|10|3|30")
        )
        assertEquals(
            SyncDecision.RUN_DELTA_SYNC,
            AutoSyncPolicy.decide(AutoSyncMode.CLOUD_INBOX, SyncFrequency.ONCE_DAILY, true, attemptAt + 31 * min, 0L, attemptAt, "1|10|2|20", "1|10|3|30")
        )
    }
}

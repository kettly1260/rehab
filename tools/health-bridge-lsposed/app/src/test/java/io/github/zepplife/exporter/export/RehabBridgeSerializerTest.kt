package io.github.zepplife.exporter.export

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.charset.StandardCharsets
import java.util.Base64

class RehabBridgeSerializerTest {

    private fun sampleWeight(tsMs: Long, kg: Double, extId: String? = null) = WeightRecord(
        timestampRaw = tsMs,
        timestampMs = tsMs,
        datetime = "2026-12-26 08:10:00",
        date = "2026-12-26",
        time = "08:10:00",
        weightKg = kg,
        weightJin = kg * 2,
        bmi = 22.1,
        bodyFatPct = 17.8,
        muscleKg = 54.2,
        skeletalMusclePct = null,
        subcutaneousFatPct = null,
        visceralFat = 5.0,
        moisturePct = 60.1,
        boneMassKg = 3.0,
        basalMetabolismKcal = 1650,
        heartRateBpm = 64,
        bodyScore = 88,
        bodyShapeType = null,
        heightCm = 176,
        impedance = 498,
        userId = "u1",
        userName = "小明",
        source = 1,
        type = 0,
        deviceId = "scale-1",
        dbSource = "origin_db",
        externalId = extId
    )

    @Test
    fun toBridgeJson_producesUnifiedSchema() {
        val payload = BridgePayload(
            sourceApp = RehabBridgeSerializer.SOURCE_HEYTAP,
            appPackage = "com.heytap.health",
            appVersion = "6.10.15",
            exportedAt = "2026-12-26T22:00:00+08:00",
            users = listOf(UserProfile("u1", "小明", null, 1, 176, 68.4, 65.0, null, null, null, "db")),
            weights = listOf(sampleWeight(1798243800000L, 68.4, "wid-100")),
            workouts = listOf(
                WorkoutRecord("heytap:e:1798243800000:1", "2026-12-26", 1798243800000L, 1798245600000L, 30.0, 260, 5000.0, "run", "跑步", 148, 172, 46.5)
            )
        )
        val root = JSONObject(RehabBridgeSerializer.toBridgeJson(payload))
        assertEquals("rehab-health-bridge-v1", root.getString("schema"))
        assertEquals("heytap-health", root.getString("sourceApp"))
        assertEquals("heytap:w:wid-100", root.getJSONArray("weights").getJSONObject(0).getString("sourceId"))
        assertEquals(17.8, root.getJSONArray("weights").getJSONObject(0).getJSONObject("bodyComposition").getDouble("bodyFatPct"), 0.01)
        assertEquals(1, root.getJSONArray("workouts").length())
        assertEquals(172, root.getJSONArray("workouts").getJSONObject(0).getInt("maxHeartRate"))
        assertEquals(46.5, root.getJSONArray("workouts").getJSONObject(0).getDouble("vo2Max"), 0.01)
    }

    @Test
    fun buildCompactHashPayload_roundTripsUtf8Base64Url() {
        val encoded = RehabBridgeSerializer.buildCompactHashPayload(
            sourceApp = RehabBridgeSerializer.SOURCE_ZEPP,
            weights = listOf(sampleWeight(1798243800000L, 68.4)),
            workouts = emptyList(),
            exportedAt = "2026-12-26T22:00:00+08:00"
        )
        assertNotNull(encoded)
        val decoded = String(Base64.getUrlDecoder().decode(encoded!!), StandardCharsets.UTF_8)
        val root = JSONObject(decoded)
        assertEquals("zepp-life", root.getString("sourceApp"))
        assertEquals("小明", root.getJSONArray("weights").getJSONObject(0).getString("userName"))

        val uri = RehabBridgeSerializer.buildRehabHashUri("https://kettly1260.github.io/rehab/", encoded)
        assertTrue(uri.startsWith("https://kettly1260.github.io/rehab/index.html?shortcut=records#bridge="))
    }
}

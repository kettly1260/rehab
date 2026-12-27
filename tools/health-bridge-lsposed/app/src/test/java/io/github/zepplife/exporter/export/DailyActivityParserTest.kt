package io.github.zepplife.exporter.export

import org.junit.Assert.*
import org.junit.Test
import org.json.JSONObject
import java.util.Base64

class DailyActivityParserTest {
    @Test fun distinctVerifiedFields() {
        val raw = """{"stp":{"ttl":10881,"dis":9240,"wk":8100,"cal":613},"slp":{"dp":90}}"""
        val day = DailyActivityParser.fromZepp("20261226", raw)!!
        assertEquals("2026-12-26", day.date)
        assertEquals("zepp:d:2026-12-26", day.sourceId)
        assertEquals(10881L, day.steps)
        assertEquals(8100L, day.distanceMeters)
        assertNull(day.activeCaloriesKcal)
        assertNull(day.floors)
        assertNull(day.walkingAvgHeartRate)
        assertNull(day.exerciseMinutes)
        assertEquals(day, DailyActivityParser.fromZepp("2026-12-26", Base64.getEncoder().encodeToString(raw.toByteArray())))
        val root = JSONObject(RehabBridgeSerializer.toBridgeJson(BridgePayload("zepp-life", "zepp", "", "", emptyList(), emptyList(), emptyList(), listOf(day))))
        val json = root.getJSONArray("dailyActivity").getJSONObject(0)
        assertEquals(10881L, json.getLong("steps"))
        assertEquals(8100L, json.getLong("distanceMeters"))
        assertFalse(json.has("activeCaloriesKcal"))
        assertFalse(json.has("walkingAvgHeartRate"))
        assertFalse(json.has("floors"))
        assertFalse(json.has("sleep"))
        val compact = RehabBridgeSerializer.buildCompactHashPayload("zepp-life", emptyList(), emptyList(), dailyActivity = listOf(day))
        assertNotNull(compact)
        assertEquals(10881L, JSONObject(String(Base64.getUrlDecoder().decode(compact))).getJSONArray("dailyActivity").getJSONObject(0).getLong("steps"))
    }

    @Test fun missingZeroAndInvalidDate() {
        assertEquals(0L, DailyActivityParser.fromZepp("2026-12-26", """{"stp":{"ttl":0}}""")!!.steps)
        assertNull(DailyActivityParser.fromZepp("2026-12-26", """{"stp":{"dis":2000,"cal":50}}"""))
        assertNull(DailyActivityParser.fromZepp("2026-02-30", """{"stp":{"ttl":100}}"""))
        assertNull(DailyActivityParser.fromZepp("1798243800000", """{"stp":{"ttl":100}}"""))
        assertNull(DailyActivityParser.fromZepp("2026-12-26", """{"stp":{"ttl":-1}}"""))
        val day = DailyActivityParser.fromZepp("2026-12-26", """{"stp":{"ttl":1}}""")!!
        assertEquals(listOf(day), DailyActivityParser.unambiguousDays(listOf(day, day)))
        assertEquals(emptyList<DailyActivityRecord>(), DailyActivityParser.unambiguousDays(listOf(day, day.copy(steps = 2))))
    }

    @Test fun heyTapDailyActivityVerifiedMapping() {
        val day = DailyActivityParser.fromHeyTap(
            rawDate = 20261227L,
            totalSteps = 8234L,
            totalDistanceMeters = 6420L,
            totalCaloriesSmall = 285_600L,
            totalAltitudeOffsetDm = 150L,
            totalWorkoutMinutes = 42L,
            walkingAvgHeartRate = DailyActivityParser.parseHeyTapWalkAvgHr(0, """{"walkAvgHR":98}""")
        )!!
        assertEquals("2026-12-27", day.date)
        assertEquals("heytap:d:2026-12-27", day.sourceId)
        assertEquals(8234L, day.steps)
        assertEquals(6420L, day.distanceMeters)
        assertEquals(285.6, day.activeCaloriesKcal!!, 0.01)
        assertEquals(5L, day.floors)
        assertEquals(42.0, day.exerciseMinutes!!, 0.01)
        assertEquals(98, day.walkingAvgHeartRate)

        val root = JSONObject(
            RehabBridgeSerializer.toBridgeJson(
                BridgePayload("heytap-health", "com.heytap.health", "6.10.15", "2026-12-27T14:00:00Z", emptyList(), emptyList(), emptyList(), listOf(day))
            )
        )
        val json = root.getJSONArray("dailyActivity").getJSONObject(0)
        assertEquals("heytap:d:2026-12-27", json.getString("sourceId"))
        assertEquals(8234L, json.getLong("steps"))
        assertEquals(98, json.getInt("walkingAvgHeartRate"))
        assertEquals(5L, json.getLong("floors"))
        assertEquals(6420L, json.getLong("distanceMeters"))
        assertEquals(42.0, json.getDouble("exerciseMinutes"), 0.01)
        assertEquals(285.6, json.getDouble("activeCaloriesKcal"), 0.01)

        val zeros = DailyActivityParser.fromHeyTap(
            rawDate = 20261226L,
            totalSteps = 0L,
            totalDistanceMeters = 0L,
            totalCaloriesSmall = 0L,
            totalAltitudeOffsetDm = 0L,
            totalWorkoutMinutes = 0L,
            walkingAvgHeartRate = DailyActivityParser.parseHeyTapWalkAvgHr(0, """{"walkAvgHR":0}""")
        )!!
        assertEquals(0L, zeros.steps)
        assertEquals(0L, zeros.distanceMeters)
        assertEquals(0.0, zeros.activeCaloriesKcal!!, 0.01)
        assertEquals(0L, zeros.floors)
        assertEquals(0.0, zeros.exerciseMinutes!!, 0.01)
        assertNull(zeros.walkingAvgHeartRate)

        assertEquals(104, DailyActivityParser.parseHeyTapWalkAvgHr(104, """{"walkAvgHR":99}"""))
        assertNull(DailyActivityParser.fromHeyTap(20260230L, 100L, 100L, 1000L, 30L, 10L, 90))
        assertNull(DailyActivityParser.fromHeyTap(20261227L, null, null, null, null, null, 0))
        assertEquals(emptyList<DailyActivityRecord>(), DailyActivityParser.unambiguousDays(listOf(day, day.copy(steps = 9999L))))
        assertTrue(DailyActivityParser.watermarkSignature(listOf(day)).length == 64)
    }
}

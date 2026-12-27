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
}

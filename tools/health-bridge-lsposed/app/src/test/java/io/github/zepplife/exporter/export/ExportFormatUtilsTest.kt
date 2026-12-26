package io.github.zepplife.exporter.export

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.nio.charset.StandardCharsets
import java.util.Base64

class ExportFormatUtilsTest {

    @Test
    fun normalizeTimestampMs_handlesSecondsMillisAndInvalid() {
        assertEquals(0L, ExportFormatUtils.normalizeTimestampMs(0L))
        assertEquals(0L, ExportFormatUtils.normalizeTimestampMs(-100L))
        assertEquals(1700000000_000L, ExportFormatUtils.normalizeTimestampMs(1700000000L))
        assertEquals(1700000000_123L, ExportFormatUtils.normalizeTimestampMs(1700000000_123L))
    }

    @Test
    fun formatDateTime_handlesSecondsMinutesQuarterHoursAndHoursOffset() {
        val epochMs = 1700000000_000L // 2023-11-14 22:13:20 UTC
        val (dtSec, dateSec, timeSec) = ExportFormatUtils.formatDateTime(epochMs, 28800)
        assertEquals("2023-11-15 06:13:20", dtSec)
        assertEquals("2023-11-15", dateSec)
        assertEquals("06:13:20", timeSec)

        assertEquals("2023-11-15 06:13:20", ExportFormatUtils.formatDateTime(epochMs, 480).first)
        assertEquals("2023-11-15 06:13:20", ExportFormatUtils.formatDateTime(epochMs, 32).first)
        assertEquals("2023-11-15 06:13:20", ExportFormatUtils.formatDateTime(epochMs, 8).first)
        assertEquals("2023-11-14 22:13:20", ExportFormatUtils.formatDateTime(epochMs, 0).first)
    }

    @Test
    fun csvEscape_handlesSpecialCharsAndUnicode() {
        assertEquals("", ExportFormatUtils.csvEscape(null))
        assertEquals("70.5", ExportFormatUtils.csvEscape("70.5"))
        assertEquals("体重记录", ExportFormatUtils.csvEscape("体重记录"))
        assertEquals("\"a,b\"", ExportFormatUtils.csvEscape("a,b"))
        assertEquals("\"a\"\"b\"", ExportFormatUtils.csvEscape("a\"b"))
        assertEquals("\"line1\nline2\"", ExportFormatUtils.csvEscape("line1\nline2"))
        assertEquals("1,\"a,b\",测试", ExportFormatUtils.toCsvRow(listOf("1", "a,b", "测试")))
    }

    @Test
    fun parseDateDataSummary_handlesPlainAndBase64Json() {
        val rawJson = """{"stp":{"ttl":8234,"dis":6120,"cal":245,"rn":1200,"wk":4920},"slp":{"dp":95,"lt":310,"rem":80,"wk":12,"st":100,"ed":500}}"""
        val plain = ExportFormatUtils.parseDateDataSummary(rawJson)
        assertEquals(8234L, plain.steps)
        assertEquals(6120L, plain.distanceMeters)
        assertEquals(245L, plain.caloriesKcal)
        assertEquals(1200L, plain.runDistanceMeters)
        assertEquals(4920L, plain.walkDistanceMeters)
        assertEquals(95L, plain.deepSleepMinutes)
        assertEquals(310L, plain.lightSleepMinutes)
        assertEquals(80L, plain.remSleepMinutes)
        assertEquals(12L, plain.wakeSleepMinutes)

        val b64 = Base64.getEncoder().encodeToString(rawJson.toByteArray(StandardCharsets.UTF_8))
        val decoded = ExportFormatUtils.parseDateDataSummary(b64)
        assertEquals(8234L, decoded.steps)
        assertEquals(95L, decoded.deepSleepMinutes)

        val empty = ExportFormatUtils.parseDateDataSummary("   ")
        assertNull(empty.steps)
    }

    @Test
    fun deduplicateAndSortWeights_sortsAndRemovesExactDuplicates() {
        fun sample(tsMs: Long, uid: String, kg: Double, db: String) = WeightRecord(
            timestampRaw = tsMs / 1000L,
            timestampMs = tsMs,
            datetime = "",
            date = "",
            time = "",
            weightKg = kg,
            weightJin = kg * 2,
            bmi = null,
            bodyFatPct = null,
            muscleKg = null,
            skeletalMusclePct = null,
            subcutaneousFatPct = null,
            visceralFat = null,
            moisturePct = null,
            boneMassKg = null,
            basalMetabolismKcal = null,
            heartRateBpm = null,
            bodyScore = null,
            bodyShapeType = null,
            heightCm = null,
            impedance = null,
            userId = uid,
            userName = "",
            source = null,
            type = null,
            deviceId = null,
            dbSource = db
        )

        val input = listOf(
            sample(2000L, "1", 68.2, "db2"),
            sample(1000L, "1", 68.5, "db1"),
            sample(1000L, "1", 68.5, "db2"),
            sample(1000L, "2", 52.0, "db1")
        )
        val result = WeightRecordProcessor.deduplicateAndSort(input)
        assertEquals(3, result.size)
        assertEquals("1", result[0].userId)
        assertEquals(1000L, result[0].timestampMs)
        assertEquals("2", result[1].userId)
        assertEquals(2000L, result[2].timestampMs)
    }
}

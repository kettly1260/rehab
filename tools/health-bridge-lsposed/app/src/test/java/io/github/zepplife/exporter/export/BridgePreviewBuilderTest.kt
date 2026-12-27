package io.github.zepplife.exporter.export

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class BridgePreviewBuilderTest {

    @Test
    fun `caps preview items while preserving total counts and descending order`() {
        val workouts = (1..65).map { i ->
            val ts = 1798000000000L + i * 3600_000L
            val day = String.format("%02d", (i % 28) + 1)
            WorkoutRecord(
                sourceId = "heytap:e:$i",
                date = "2026-12-$day",
                startTimeMs = ts,
                endTimeMs = ts + 1800_000L,
                durationMin = 30.0,
                caloriesKcal = 240,
                distanceMeters = 5100.0,
                sportType = if (i % 3 == 0) "walk" else "run",
                sportName = if (i % 3 == 0) "户外健走" else "室内跑步",
                avgHeartRate = 148,
                maxHeartRate = 169,
                vo2Max = 45.2,
                totalSteps = 5800
            )
        }
        val weights = listOf(
            WeightRecord(
                timestampRaw = 1798000000000L,
                timestampMs = 1798000000000L,
                datetime = "2026-12-20 08:00:00",
                date = "2026-12-20",
                time = "08:00:00",
                weightKg = 68.5,
                weightJin = 137.0,
                bmi = 22.4,
                bodyFatPct = 17.8,
                muscleKg = 53.2,
                skeletalMusclePct = null,
                subcutaneousFatPct = null,
                visceralFat = 6.0,
                moisturePct = 58.1,
                boneMassKg = 3.1,
                basalMetabolismKcal = 1650,
                heartRateBpm = 62,
                bodyScore = 88,
                bodyShapeType = null,
                heightCm = 175,
                impedance = null,
                userId = "u1",
                userName = "测试",
                source = null,
                type = null,
                deviceId = null,
                dbSource = "database.db",
                externalId = "w1"
            )
        )
        val payload = BridgePayload(
            sourceApp = RehabBridgeSerializer.SOURCE_HEYTAP,
            appPackage = "com.heytap.health",
            appVersion = "6.10.15",
            exportedAt = "2026-12-27T01:00:00Z",
            users = emptyList(),
            weights = weights,
            workouts = workouts,
            dailyActivity = listOf(
                DailyActivityRecord(
                    date = "2026-12-26",
                    sourceId = "heytap:d:2026-12-26",
                    steps = 7500L,
                    walkingAvgHeartRate = 96,
                    floors = 4L,
                    distanceMeters = 5820L,
                    exerciseMinutes = 35.0,
                    activeCaloriesKcal = 240.5
                )
            )
        )

        val snapshot = BridgePreviewBuilder.fromPayload(payload, maxItems = 50)
        assertEquals("欢太健康", snapshot.sourceLabel)
        assertEquals(65, snapshot.totalWorkouts)
        assertEquals(50, snapshot.workoutItems.size)
        assertEquals(1, snapshot.totalWeights)
        assertEquals(1, snapshot.weightItems.size)
        assertEquals(1, snapshot.totalDailyActivity)
        assertEquals("2026-12-26", snapshot.dailyActivityDateRange)
        assertTrue(snapshot.dailyActivityItems.first().metricsLine.contains("步数 7500"))
        assertTrue(snapshot.dailyActivityItems.first().metricsLine.contains("步行心率 96 bpm"))
        assertTrue(snapshot.dailyActivityItems.first().metricsLine.contains("爬楼 4 层"))
        assertTrue(snapshot.dailyActivityItems.first().extraLine.contains("5.82 km"))
        assertTrue(snapshot.workoutItems.first().title.contains("户外健走") || snapshot.workoutItems.first().title.contains("室内跑步"))
        assertTrue(snapshot.workoutItems.first().metricsLine.contains("5.10 km"))
        assertTrue(snapshot.workoutItems.first().extraLine.contains("心率 148 / 最高 169 bpm"))
        assertTrue(snapshot.workoutItems.first().extraLine.contains("VO2max 45.2"))
        assertEquals(44, snapshot.sportTypeCounts["run"])
        assertEquals(21, snapshot.sportTypeCounts["walk"])
        assertTrue(snapshot.anomalies.isEmpty())

        val sampleObj = JSONObject(snapshot.sampleBridgeJson)
        assertEquals(RehabBridgeSerializer.SCHEMA, sampleObj.getString("schema"))
        assertEquals(2, sampleObj.getJSONArray("workouts").length())
        assertEquals(1, sampleObj.getJSONArray("weights").length())
        assertEquals(1, sampleObj.getJSONArray("dailyActivity").length())
        assertEquals(snapshot, BridgePreviewBuilder.fromJson(BridgePreviewBuilder.toJson(snapshot)))
        assertTrue(BridgePreviewBuilder.toCopyableText(snapshot).contains("每日活动：1 天"))
    }

    @Test
    fun `detects unit anomalies and round-trips json cleanly`() {
        val workouts = listOf(
            WorkoutRecord("id1", "2026-12-25", 1000L, 1000L, 0.0, 100, 100.0, "run", "跑步"),
            WorkoutRecord("id2", "2026-12-26", 2000L, 3000L, 720.0, 6200, 2000.0, "custom", "划船机"),
            WorkoutRecord("id3", "2026-12-27", 3000L, 4000L, 25.0, 180, 500.0, "custom", "攀岩")
        )
        val weights = listOf(
            WeightRecord(
                timestampRaw = 1000L, timestampMs = 1000L,
                datetime = "2026-12-27 07:00:00", date = "2026-12-27", time = "07:00:00",
                weightKg = 12.0, weightJin = 24.0, bmi = null, bodyFatPct = null,
                muscleKg = null, skeletalMusclePct = null, subcutaneousFatPct = null,
                visceralFat = null, moisturePct = null, boneMassKg = null,
                basalMetabolismKcal = null, heartRateBpm = null, bodyScore = null,
                bodyShapeType = null, heightCm = null, impedance = null,
                userId = "u1", userName = "A", source = null, type = null,
                deviceId = null, dbSource = "db"
            )
        )
        val payload = BridgePayload(
            sourceApp = RehabBridgeSerializer.SOURCE_ZEPP,
            appPackage = "com.xiaomi.hm.health",
            appVersion = "6.16.1",
            exportedAt = "2026-12-27T01:00:00Z",
            users = emptyList(),
            weights = weights,
            workouts = workouts
        )

        val original = BridgePreviewBuilder.fromPayload(payload, maxItems = 50)
        assertEquals(5, original.anomalies.size)
        assertTrue(original.anomalies.any { it.contains("时长为 0") })
        assertTrue(original.anomalies.any { it.contains("600 分钟") })
        assertTrue(original.anomalies.any { it.contains("5000 kcal") })
        assertTrue(original.anomalies.any { it.contains("custom") && it.contains("划船机") })
        assertTrue(original.anomalies.any { it.contains("20~300 kg") })

        val roundTripped = BridgePreviewBuilder.fromJson(BridgePreviewBuilder.toJson(original))
        assertEquals(original, roundTripped)

        val copied = BridgePreviewBuilder.toCopyableText(roundTripped)
        assertTrue(copied.contains("[Zepp Life · 解析数据预览]"))
        assertTrue(copied.contains("JSON 样例"))
        assertTrue(copied.contains("rehab-health-bridge-v1"))
    }
}

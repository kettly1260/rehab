package io.github.zepplife.exporter.export

import android.content.Context
import android.database.Cursor
import org.json.JSONObject
import java.io.BufferedOutputStream
import java.io.BufferedWriter
import java.io.OutputStream
import java.io.OutputStreamWriter
import java.nio.charset.StandardCharsets
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

/**
 * Read-only exporter operating on live decrypted net.zetetic.database.sqlcipher.SQLiteDatabase
 * instances via reflection (no compile-time SQLCipher dependency, no key extraction).
 */
object HeyTapDataExporter {

    private val HEALTH_MARKER_TABLES = setOf(
        "DBWeightBodyFatTable",
        "DBTrackMetadata",
        "DBOneTimeSport",
        "DBOneTimeSportStat",
        "DBSportMetadata",
        "DBStrengthTrainingAction",
        "DBSportDataStat",
        "DBHeartRateDataStatTable"
    )

    private val WEIGHT_CSV_HEADER = listOf(
        "weight_id", "datetime", "date", "time", "timestamp_ms",
        "weight_kg", "weight_jin", "bmi", "body_fat_pct",
        "muscle_kg", "skeletal_muscle_pct", "subcutaneous_fat_pct",
        "visceral_fat", "moisture_pct", "bone_mass_kg",
        "basal_metabolism_kcal", "heart_rate_bpm", "body_score",
        "height_cm", "impedance", "user_id", "user_name", "db_source"
    )

    private val EXTRA_SUMMARY_TABLES = listOf(
        "track_metadata.csv" to "DBTrackMetadata",
        "sport_daily_stat.csv" to "DBSportDataStat",
        "heart_rate_daily_stat.csv" to "DBHeartRateDataStatTable",
        "sleep_day_stat.csv" to "DBSleepDayStat",
        "sleep_index.csv" to "DBSleepIndex",
        "spo2_daily_stat.csv" to "DBBloodOxygenSaturationDataStat",
        "wrist_temp_stat.csv" to "DBWristTemperatureStat",
        "physical_mental_stat.csv" to "DBPhysicalMentalStat",
        "strength_actions.csv" to "DBStrengthTrainingAction",
        "stress_daily_stat.csv" to "DBStressDataStatTable",
        "ecg.csv" to "DBECGRecord"
    )

    fun rawQuery(dbInstance: Any, sql: String, args: Array<String>? = null): Cursor? {
        val cls = dbInstance.javaClass
        if (args == null) {
            try {
                val q = cls.getMethod("query", String::class.java)
                val c = q.invoke(dbInstance, sql) as? Cursor
                if (c != null) return c
            } catch (_: Throwable) {
            }
        }
        try {
            val m = cls.getMethod("rawQuery", String::class.java, Array<Any>::class.java)
            val objArgs: Array<Any>? = args?.map { it as Any }?.toTypedArray()
            return m.invoke(dbInstance, sql, objArgs) as? Cursor
        } catch (_: Throwable) {
        }
        return try {
            val strMethod = cls.getMethod("rawQuery", String::class.java, Array<String>::class.java)
            strMethod.invoke(dbInstance, sql, args) as? Cursor
        } catch (_: Throwable) {
            null
        }
    }

    fun getDatabasePath(dbInstance: Any): String {
        return try {
            val m = dbInstance.javaClass.getMethod("getPath")
            (m.invoke(dbInstance) as? String) ?: "heytap.db"
        } catch (_: Throwable) {
            "heytap.db"
        }
    }

    fun isDatabaseOpen(dbInstance: Any): Boolean {
        return try {
            val m = dbInstance.javaClass.getMethod("isOpen")
            (m.invoke(dbInstance) as? Boolean) ?: false
        } catch (_: Throwable) {
            false
        }
    }

    fun listTables(dbInstance: Any): Set<String> {
        val out = LinkedHashSet<String>()
        try {
            rawQuery(dbInstance, "SELECT name FROM sqlite_master WHERE type='table'")?.use { c ->
                while (c.moveToNext()) {
                    val n = c.getString(0)
                    if (!n.isNullOrBlank() && !n.startsWith("sqlite_")) out.add(n)
                }
            }
        } catch (_: Throwable) {
        }
        return out
    }

    fun hasHealthTables(databases: List<Any>): Boolean {
        for (db in databases) {
            if (!isDatabaseOpen(db)) continue
            val tables = listTables(db)
            if (tables.any { it in HEALTH_MARKER_TABLES }) return true
        }
        return false
    }

    fun countRows(dbInstance: Any, table: String): Long {
        return try {
            val safe = table.replace("\"", "\"\"")
            rawQuery(dbInstance, "SELECT COUNT(*) FROM \"$safe\"")?.use { c ->
                if (c.moveToFirst()) c.getLong(0) else 0L
            } ?: 0L
        } catch (_: Throwable) {
            0L
        }
    }

    fun readWatermark(databases: List<Any>): String {
        var wCount = 0L
        var wMaxTs = 0L
        var eCount = 0L
        var eMaxTs = 0L
        var dailyCount = 0L
        for (db in databases) {
            if (!isDatabaseOpen(db)) continue
            val tables = listTables(db)
            if ("DBWeightBodyFatTable" in tables) {
                try {
                    rawQuery(
                        db,
                        "SELECT COUNT(*), COALESCE(MAX(measurement_timestamp), 0) FROM DBWeightBodyFatTable WHERE deleted = 0"
                    )?.use { c ->
                        if (c.moveToFirst()) {
                            wCount += c.getLong(0)
                            wMaxTs = maxOf(wMaxTs, ExportFormatUtils.normalizeTimestampMs(c.getLong(1)))
                        }
                    }
                } catch (_: Throwable) {
                }
            }
            if ("DBTrackMetadata" in tables) {
                try {
                    rawQuery(
                        db,
                        "SELECT COUNT(*), COALESCE(MAX(start_timestamp), 0) FROM DBTrackMetadata"
                    )?.use { c ->
                        if (c.moveToFirst()) {
                            eCount += c.getLong(0)
                            eMaxTs = maxOf(eMaxTs, ExportFormatUtils.normalizeTimestampMs(c.getLong(1)))
                        }
                    }
                } catch (_: Throwable) {
                }
            }
            if ("DBOneTimeSport" in tables) {
                try {
                    rawQuery(
                        db,
                        "SELECT COUNT(*), COALESCE(MAX(start_time), 0) FROM DBOneTimeSport"
                    )?.use { c ->
                        if (c.moveToFirst()) {
                            eCount += c.getLong(0)
                            eMaxTs = maxOf(eMaxTs, ExportFormatUtils.normalizeTimestampMs(c.getLong(1)))
                        }
                    }
                } catch (_: Throwable) {
                }
            }
            if ("DBSportDataStat" in tables) {
                try {
                    rawQuery(
                        db,
                        "SELECT COUNT(*) FROM DBSportDataStat WHERE sport_mode BETWEEN -3 AND -2"
                    )?.use { c ->
                        if (c.moveToFirst()) dailyCount += c.getLong(0)
                    }
                } catch (_: Throwable) {
                }
            }
            if ("DBHeartRateDataStatTable" in tables) {
                try {
                    rawQuery(db, "SELECT COUNT(*) FROM DBHeartRateDataStatTable")?.use { c ->
                        if (c.moveToFirst()) dailyCount += c.getLong(0)
                    }
                } catch (_: Throwable) {
                }
            }
        }
        val recent = collectDailyActivity(databases, recentLimitPerDb = 64)
        val marker = DailyActivityParser.watermarkSignature(recent)
        return "$wCount|$wMaxTs|$eCount|$eMaxTs|${if (recent.isEmpty()) 0L else dailyCount}|$marker"
    }

    fun inspectDatabases(databases: List<Any>): List<DbSummary> {
        val list = ArrayList<DbSummary>()
        for (db in databases) {
            if (!isDatabaseOpen(db)) continue
            val path = getDatabasePath(db)
            val name = path.substringAfterLast('/')
            val tables = listTables(db)
            val counts = LinkedHashMap<String, Long>()
            var weightCount = 0L
            var minDate: String? = null
            var maxDate: String? = null
            for (t in tables) {
                val c = countRows(db, t)
                counts[t] = c
                if (t == "DBWeightBodyFatTable" && c > 0) {
                    try {
                        rawQuery(
                            db,
                            "SELECT COUNT(*), MIN(measurement_timestamp), MAX(measurement_timestamp) FROM DBWeightBodyFatTable WHERE deleted = 0"
                        )?.use { cur ->
                            if (cur.moveToFirst()) {
                                weightCount = cur.getLong(0)
                                val minMs = ExportFormatUtils.normalizeTimestampMs(cur.getLong(1))
                                val maxMs = ExportFormatUtils.normalizeTimestampMs(cur.getLong(2))
                                if (minMs > 0) minDate = ExportFormatUtils.formatDateTime(minMs).second
                                if (maxMs > 0) maxDate = ExportFormatUtils.formatDateTime(maxMs).second
                            }
                        }
                    } catch (_: Throwable) {
                    }
                }
            }
            list.add(
                DbSummary(
                    fileName = name,
                    sizeBytes = 0L,
                    tableRowCounts = counts,
                    weightCount = weightCount,
                    earliestWeightDate = minDate,
                    latestWeightDate = maxDate
                )
            )
        }
        return list
    }

    fun collectUsersAndWeights(databases: List<Any>): Pair<List<UserProfile>, List<WeightRecord>> {
        val users = LinkedHashMap<String, UserProfile>()
        val weights = ArrayList<WeightRecord>()

        for (db in databases) {
            if (!isDatabaseOpen(db)) continue
            val dbName = getDatabasePath(db).substringAfterLast('/')
            val tables = listTables(db)

            if ("DBUserInfo" in tables) {
                try {
                    rawQuery(db, "SELECT * FROM DBUserInfo")?.use { c ->
                        while (c.moveToNext()) {
                            val uid = c.getStringOrNull("ssoid") ?: continue
                            if (uid.isNotBlank() && !users.containsKey(uid)) {
                                users[uid] = UserProfile(
                                    userId = uid,
                                    name = c.getStringOrNull("nick_name")
                                        ?: c.getStringOrNull("name")
                                        ?: uid,
                                    birthday = c.getStringOrNull("birthday"),
                                    gender = c.getIntOrNull("gender"),
                                    heightCm = c.getIntOrNull("height"),
                                    weightKg = HeyTapParser.normalizeWeightKg(c.getStringOrNull("weight")),
                                    targetWeightKg = null,
                                    city = null,
                                    createTime = null,
                                    lastLoginTime = null,
                                    dbSource = dbName
                                )
                            }
                        }
                    }
                } catch (_: Throwable) {
                }
            }

            if ("DBUserVirtualAccount" in tables) {
                try {
                    rawQuery(db, "SELECT * FROM DBUserVirtualAccount")?.use { c ->
                        while (c.moveToNext()) {
                            val uid = c.getStringOrNull("user_tag_id")
                                ?: c.getStringOrNull("virtual_id")
                                ?: continue
                            val name = c.getStringOrNull("nick_name")
                                ?: c.getStringOrNull("name")
                                ?: uid
                            if (!users.containsKey(uid)) {
                                users[uid] = UserProfile(
                                    userId = uid,
                                    name = name,
                                    birthday = null,
                                    gender = c.getIntOrNull("gender"),
                                    heightCm = c.getIntOrNull("height"),
                                    weightKg = null,
                                    targetWeightKg = null,
                                    city = null,
                                    createTime = null,
                                    lastLoginTime = null,
                                    dbSource = dbName
                                )
                            }
                        }
                    }
                } catch (_: Throwable) {
                }
            }

            if ("DBWeightGoal" in tables) {
                try {
                    rawQuery(db, "SELECT * FROM DBWeightGoal ORDER BY effective_date DESC")?.use { c ->
                        while (c.moveToNext()) {
                            val uid = c.getStringOrNull("user_tag_id")
                                ?: c.getStringOrNull("ssoid")
                                ?: continue
                            val targetG = c.getLongOrNull("target_weight_g") ?: continue
                            if (targetG <= 0) continue
                            val existing = users[uid]
                            if (existing != null && existing.targetWeightKg == null) {
                                users[uid] = existing.copy(targetWeightKg = targetG / 1000.0)
                            }
                        }
                    }
                } catch (_: Throwable) {
                }
            }
        }

        val userNames = users.mapValues { it.value.name }

        for (db in databases) {
            if (!isDatabaseOpen(db)) continue
            val dbName = getDatabasePath(db).substringAfterLast('/')
            val tables = listTables(db)
            if ("DBWeightBodyFatTable" !in tables) continue
            try {
                rawQuery(
                    db,
                    "SELECT * FROM DBWeightBodyFatTable WHERE deleted = 0 ORDER BY measurement_timestamp ASC"
                )?.use { c ->
                    while (c.moveToNext()) {
                        val tsRaw = c.getLongOrNull("measurement_timestamp") ?: 0L
                        val tsMs = ExportFormatUtils.normalizeTimestampMs(tsRaw)
                        val (dt, date, time) = ExportFormatUtils.formatDateTime(tsMs)
                        val weightKg = HeyTapParser.normalizeWeightKg(c.getStringOrNull("weight"))
                        if (weightKg == null || weightKg <= 0.0 || date.isBlank()) continue
                        val bmi = HeyTapParser.parseDoubleFlexible(c.getStringOrNull("bmi"))
                        val resistance = c.getStringOrNull("resistance")
                        val metadata = c.getStringOrNull("metadata")
                        val detailJson = c.getStringOrNull("body_composition_detail")
                        val compMeta = HeyTapParser.parseBodyFatMetadata(metadata, resistance)
                        val compDetail = if (!detailJson.isNullOrBlank()) {
                            HeyTapParser.parseBodyFatMetadata(detailJson, resistance)
                        } else null
                        val directFat = HeyTapParser.normalizeScaledPercent(c.getIntOrNull("body_fat_rate"))
                        val directMuscle = HeyTapParser.normalizeScaledPercent(c.getIntOrNull("muscle_rate"))
                        val directHeight = HeyTapParser.parseIntFlexible(c.getStringOrNull("height"))
                        val directHr = HeyTapParser.parseIntFlexible(c.getStringOrNull("heart_rate"))

                        val userTag = c.getStringOrNull("user_tag_id")
                            ?: c.getStringOrNull("ssoid")
                            ?: ""
                        val weightId = c.getStringOrNull("weight_id")
                            ?.takeIf { it.isNotBlank() }
                            ?: "${tsMs}_${String.format(java.util.Locale.US, "%.2f", weightKg)}"

                        weights.add(
                            WeightRecord(
                                timestampRaw = tsRaw,
                                timestampMs = tsMs,
                                datetime = dt,
                                date = date,
                                time = time,
                                weightKg = weightKg,
                                weightJin = weightKg * 2.0,
                                bmi = bmi,
                                bodyFatPct = compMeta.bodyFatPct ?: compDetail?.bodyFatPct ?: directFat,
                                muscleKg = compMeta.muscleKg ?: compDetail?.muscleKg,
                                skeletalMusclePct = compMeta.skeletalMusclePct ?: compDetail?.skeletalMusclePct ?: directMuscle,
                                subcutaneousFatPct = compMeta.subcutaneousFatPct ?: compDetail?.subcutaneousFatPct,
                                visceralFat = compMeta.visceralFat ?: compDetail?.visceralFat,
                                moisturePct = compMeta.moisturePct ?: compDetail?.moisturePct,
                                boneMassKg = compMeta.boneMassKg ?: compDetail?.boneMassKg,
                                basalMetabolismKcal = compMeta.basalMetabolismKcal ?: compDetail?.basalMetabolismKcal,
                                heartRateBpm = compMeta.heartRateBpm ?: compDetail?.heartRateBpm ?: directHr,
                                bodyScore = compMeta.bodyScore ?: compDetail?.bodyScore,
                                bodyShapeType = null,
                                heightCm = compMeta.heightCm ?: compDetail?.heightCm ?: directHeight ?: users[userTag]?.heightCm,
                                impedance = compMeta.impedance ?: compDetail?.impedance,
                                userId = userTag,
                                userName = userNames[userTag] ?: "",
                                source = c.getIntOrNull("bind_channel"),
                                type = c.getIntOrNull("sub_account"),
                                deviceId = c.getStringOrNull("device_unique_id"),
                                dbSource = dbName,
                                externalId = weightId
                            )
                        )
                    }
                }
            } catch (_: Throwable) {
            }
        }

        return Pair(users.values.toList(), WeightRecordProcessor.deduplicateAndSort(weights))
    }

    fun collectWorkouts(databases: List<Any>): List<WorkoutRecord> {
        val seen = HashSet<String>()
        val result = ArrayList<WorkoutRecord>()
        val strengthCounts = HashMap<Long, Int>()

        for (db in databases) {
            if (!isDatabaseOpen(db)) continue
            val tables = listTables(db)
            if ("DBStrengthTrainingAction" in tables) {
                try {
                    rawQuery(
                        db,
                        "SELECT workout_start_time, COUNT(*) FROM DBStrengthTrainingAction GROUP BY workout_start_time"
                    )?.use { c ->
                        while (c.moveToNext()) {
                            val st = ExportFormatUtils.normalizeTimestampMs(c.getLong(0))
                            strengthCounts[st] = (strengthCounts[st] ?: 0) + c.getInt(1)
                        }
                    }
                } catch (_: Throwable) {
                }
            }
        }

        // 1. Primary watch workout table: DBTrackMetadata
        for (db in databases) {
            if (!isDatabaseOpen(db)) continue
            val dbName = getDatabasePath(db).substringAfterLast('/')
            if ("DBTrackMetadata" !in listTables(db)) continue
            try {
                rawQuery(db, "SELECT * FROM DBTrackMetadata ORDER BY start_timestamp ASC")?.use { c ->
                    while (c.moveToNext()) {
                        val stMs = ExportFormatUtils.normalizeTimestampMs(c.getLongOrNull("start_timestamp") ?: 0L)
                        if (stMs <= 0L) continue
                        val endMs = ExportFormatUtils.normalizeTimestampMs(c.getLongOrNull("end_timestamp") ?: 0L)
                        val mode = c.getIntOrNull("sport_mode") ?: 0
                        val key = "$stMs:$mode"
                        if (!seen.add(key)) continue
                        val date = HeyTapParser.normalizeHeyTapDate(c.getLongOrNull("date") ?: 0L, stMs)
                        if (date.isBlank()) continue
                        val (sportType, sportName) = HeyTapParser.mapHeyTapSportMode(mode, c.getStringOrNull("sport_name"))
                        val rawTime = c.getLongOrNull("total_time")
                        val durMin = HeyTapParser.normalizeDurationMin(rawTime, (endMs - stMs).coerceAtLeast(0L))
                            ?: if (endMs > stMs) (endMs - stMs) / 60000.0 else null
                        val calories = HeyTapParser.normalizeCaloriesKcal(c.getLongOrNull("total_calories"))
                        val dist = c.getDoubleOrNull("total_distance")
                        val vo2 = c.getDoubleOrNull("max_vo2")?.takeIf { it > 0.0 }
                        result.add(
                            WorkoutRecord(
                                sourceId = "heytap:e:$stMs:$mode",
                                date = date,
                                startTimeMs = stMs,
                                endTimeMs = endMs,
                                durationMin = durMin,
                                caloriesKcal = calories,
                                distanceMeters = dist,
                                sportType = sportType,
                                sportName = sportName,
                                avgHeartRate = c.getIntOrNull("avg_hr")?.takeIf { it > 0 },
                                maxHeartRate = c.getIntOrNull("max_hr")?.takeIf { it > 0 },
                                vo2Max = vo2,
                                totalSteps = c.getIntOrNull("total_steps")?.takeIf { it > 0 },
                                strengthSetsCount = strengthCounts[stMs],
                                dbSource = dbName
                            )
                        )
                    }
                }
            } catch (_: Throwable) {
            }
        }

        // 2. DBOneTimeSport + DBOneTimeSportStat (+ meta_data JSON fallback)
        for (db in databases) {
            if (!isDatabaseOpen(db)) continue
            val dbName = getDatabasePath(db).substringAfterLast('/')
            val tables = listTables(db)
            val statMap = HashMap<String, Triple<Long?, Long?, Double?>>()

            if ("DBOneTimeSportStat" in tables) {
                try {
                    rawQuery(db, "SELECT start_time, sport_mode, total_duration, total_calories, total_distance FROM DBOneTimeSportStat")?.use { c ->
                        while (c.moveToNext()) {
                            val st = ExportFormatUtils.normalizeTimestampMs(c.getLong(0))
                            val mode = c.getInt(1)
                            val dur = if (c.isNull(2)) null else c.getLong(2)
                            val cal = if (c.isNull(3)) null else c.getLong(3)
                            val dist = if (c.isNull(4)) null else c.getDouble(4)
                            statMap["$st:$mode"] = Triple(dur, cal, dist)
                        }
                    }
                } catch (_: Throwable) {
                }
            }

            if ("DBOneTimeSport" in tables) {
                try {
                    rawQuery(db, "SELECT * FROM DBOneTimeSport ORDER BY start_time ASC")?.use { c ->
                        while (c.moveToNext()) {
                            val stMs = ExportFormatUtils.normalizeTimestampMs(c.getLongOrNull("start_time") ?: 0L)
                            if (stMs <= 0) continue
                            val endMs = ExportFormatUtils.normalizeTimestampMs(c.getLongOrNull("end_time") ?: 0L)
                            val mode = c.getIntOrNull("sport_mode") ?: 0
                            val key = "$stMs:$mode"
                            if (!seen.add(key)) continue
                            val stat = statMap[key]
                            val metaObj = tryParseJson(c.getStringOrNull("meta_data"))
                            val rawDur = stat?.first ?: metaObj?.optLong("duration")?.takeIf { it > 0 }
                            val durationMin = HeyTapParser.normalizeDurationMin(rawDur, (endMs - stMs).coerceAtLeast(0L))
                                ?: if (endMs > stMs) (endMs - stMs) / 60000.0 else null
                            val rawCal = stat?.second ?: metaObj?.optLong("calories")?.takeIf { it > 0 }
                            val calories = HeyTapParser.normalizeCaloriesKcal(rawCal)
                            val dist = stat?.third ?: metaObj?.optDouble("distance")?.takeIf { !it.isNaN() && it > 0 }
                            val (sportType, sportName) = HeyTapParser.mapHeyTapSportMode(mode, metaObj?.optString("sportName"))
                            val date = ExportFormatUtils.formatDateTime(stMs).second
                            result.add(
                                WorkoutRecord(
                                    sourceId = "heytap:e:$stMs:$mode",
                                    date = date,
                                    startTimeMs = stMs,
                                    endTimeMs = endMs,
                                    durationMin = durationMin,
                                    caloriesKcal = calories,
                                    distanceMeters = dist,
                                    sportType = sportType,
                                    sportName = sportName,
                                    avgHeartRate = metaObj?.optInt("avgHr")?.takeIf { it > 0 },
                                    strengthSetsCount = strengthCounts[stMs],
                                    dbSource = dbName
                                )
                            )
                        }
                    }
                } catch (_: Throwable) {
                }
            } else if (statMap.isNotEmpty()) {
                for ((k, stat) in statMap) {
                    if (!seen.add(k)) continue
                    val parts = k.split(":")
                    val stMs = parts.getOrNull(0)?.toLongOrNull() ?: continue
                    val mode = parts.getOrNull(1)?.toIntOrNull() ?: 0
                    val (sportType, sportName) = HeyTapParser.mapHeyTapSportMode(mode)
                    result.add(
                        WorkoutRecord(
                            sourceId = "heytap:e:$stMs:$mode",
                            date = ExportFormatUtils.formatDateTime(stMs).second,
                            startTimeMs = stMs,
                            endTimeMs = 0L,
                            durationMin = HeyTapParser.normalizeDurationMin(stat.first),
                            caloriesKcal = HeyTapParser.normalizeCaloriesKcal(stat.second),
                            distanceMeters = stat.third,
                            sportType = sportType,
                            sportName = sportName,
                            strengthSetsCount = strengthCounts[stMs],
                            dbSource = dbName
                        )
                    )
                }
            }
        }

        // 3. Fallback: DBSportMetadata
        for (db in databases) {
            if (!isDatabaseOpen(db)) continue
            val dbName = getDatabasePath(db).substringAfterLast('/')
            if ("DBSportMetadata" !in listTables(db)) continue
            try {
                rawQuery(db, "SELECT * FROM DBSportMetadata ORDER BY start_timestamp ASC")?.use { c ->
                    while (c.moveToNext()) {
                        val stMs = ExportFormatUtils.normalizeTimestampMs(c.getLongOrNull("start_timestamp") ?: 0L)
                        if (stMs <= 0L) continue
                        val endMs = ExportFormatUtils.normalizeTimestampMs(c.getLongOrNull("end_timestamp") ?: 0L)
                        val mode = c.getIntOrNull("sport_mode") ?: 0
                        val key = "$stMs:$mode"
                        if (!seen.add(key)) continue
                        val (sportType, sportName) = HeyTapParser.mapHeyTapSportMode(mode, c.getStringOrNull("sport_name"))
                        result.add(
                            WorkoutRecord(
                                sourceId = "heytap:e:$stMs:$mode",
                                date = ExportFormatUtils.formatDateTime(stMs).second,
                                startTimeMs = stMs,
                                endTimeMs = endMs,
                                durationMin = if (endMs > stMs) (endMs - stMs) / 60000.0 else null,
                                caloriesKcal = null,
                                distanceMeters = null,
                                sportType = sportType,
                                sportName = sportName,
                                strengthSetsCount = strengthCounts[stMs],
                                dbSource = dbName
                            )
                        )
                    }
                }
            } catch (_: Throwable) {
            }
        }

        return result.sortedBy { it.startTimeMs }
    }

    private fun tryParseJson(raw: String?): JSONObject? {
        if (raw.isNullOrBlank()) return null
        val t = raw.trim()
        if (!t.startsWith("{")) return null
        return try {
            JSONObject(t)
        } catch (_: Throwable) {
            null
        }
    }

    fun collectDailyActivity(databases: List<Any>, recentLimitPerDb: Int? = null): List<DailyActivityRecord> {
        val rows = ArrayList<DailyActivityRecord>()
        val limitSql = recentLimitPerDb?.takeIf { it > 0 }?.let { " LIMIT $it" } ?: ""
        for (db in databases) {
            if (!isDatabaseOpen(db)) continue
            val tables = listTables(db)
            val hrBuckets = HashMap<Pair<String, Long>, MutableList<Int>>()
            if ("DBHeartRateDataStatTable" in tables) {
                try {
                    val sql = "SELECT COALESCE(ssoid, ''), date, walk_avg_hr, metadata " +
                        "FROM DBHeartRateDataStatTable ORDER BY date DESC$limitSql"
                    rawQuery(db, sql)?.use { c ->
                        while (c.moveToNext()) {
                            val ssoid = c.getString(0) ?: ""
                            val date = if (c.isNull(1)) continue else c.getLong(1)
                            val colHr = if (c.isNull(2)) null else c.getInt(2)
                            val meta = if (c.isNull(3)) null else c.getString(3)
                            val parsedHr = DailyActivityParser.parseHeyTapWalkAvgHr(colHr, meta) ?: continue
                            hrBuckets.getOrPut(ssoid to date) { ArrayList() }.add(parsedHr)
                        }
                    }
                } catch (_: Throwable) {
                }
            }
            val hrMap = HashMap<Pair<String, Long>, Int>()
            for ((key, values) in hrBuckets) {
                values.distinct().singleOrNull()?.let { hrMap[key] = it }
            }

            val consumedKeys = HashSet<Pair<String, Long>>()
            if ("DBSportDataStat" in tables) {
                try {
                    val sql = "SELECT COALESCE(ssoid, '') AS ssoid, date, " +
                        "MAX(total_steps) AS total_steps, " +
                        "MAX(total_distance) AS total_distance, " +
                        "MAX(total_calories) AS total_calories, " +
                        "MAX(total_altitude_offset) AS total_altitude_offset, " +
                        "MAX(total_workout_minutes) AS total_workout_minutes " +
                        "FROM DBSportDataStat " +
                        "WHERE sport_mode BETWEEN -3 AND -2 " +
                        "GROUP BY COALESCE(ssoid, ''), date " +
                        "ORDER BY date DESC$limitSql"
                    rawQuery(db, sql)?.use { c ->
                        while (c.moveToNext()) {
                            val ssoid = c.getString(0) ?: ""
                            val date = if (c.isNull(1)) continue else c.getLong(1)
                            val key = ssoid to date
                            consumedKeys.add(key)
                            val rec = DailyActivityParser.fromHeyTap(
                                rawDate = date,
                                totalSteps = if (c.isNull(2)) null else c.getLong(2),
                                totalDistanceMeters = if (c.isNull(3)) null else c.getLong(3),
                                totalCaloriesSmall = if (c.isNull(4)) null else c.getLong(4),
                                totalAltitudeOffsetDm = if (c.isNull(5)) null else c.getLong(5),
                                totalWorkoutMinutes = if (c.isNull(6)) null else c.getLong(6),
                                walkingAvgHeartRate = hrMap[key]
                            )
                            if (rec != null) rows.add(rec)
                        }
                    }
                } catch (_: Throwable) {
                }
            }

            for ((key, hr) in hrMap) {
                if (key in consumedKeys) continue
                DailyActivityParser.fromHeyTap(
                    rawDate = key.second,
                    totalSteps = null,
                    totalDistanceMeters = null,
                    totalCaloriesSmall = null,
                    totalAltitudeOffsetDm = null,
                    totalWorkoutMinutes = null,
                    walkingAvgHeartRate = hr
                )?.let { rows.add(it) }
            }
        }
        return DailyActivityParser.unambiguousDays(rows)
    }

    fun buildBridgePayload(context: Context, databases: List<Any>, includeWorkouts: Boolean): BridgePayload {
        val (users, weights) = collectUsersAndWeights(databases)
        val workouts = if (includeWorkouts) collectWorkouts(databases) else emptyList()
        val dailyActivity = if (includeWorkouts) collectDailyActivity(databases) else emptyList()
        return BridgePayload(
            sourceApp = RehabBridgeSerializer.SOURCE_HEYTAP,
            appPackage = context.packageName,
            appVersion = getAppVersion(context),
            exportedAt = ExportFormatUtils.formatIsoNow(),
            users = users,
            weights = weights,
            workouts = workouts,
            dailyActivity = dailyActivity
        )
    }

    fun exportForRehabJson(context: Context, databases: List<Any>, includeWorkouts: Boolean = true): ExportFileResult {
        val payload = buildBridgePayload(context, databases, includeWorkouts)
        val json = RehabBridgeSerializer.toBridgeJson(payload, prettyPrint = false)
        val fileName = "heytap_rehab_bridge_${ExportFormatUtils.formatFileTimestamp()}.json"
        val saved = ExportStorage.saveStream(context, fileName, "application/json") { out ->
            out.write(json.toByteArray(StandardCharsets.UTF_8))
        }
        return ExportFileResult(
            fileName = fileName,
            displayPath = saved.displayPath,
            uriString = saved.uriString,
            mimeType = "application/json",
            sizeBytes = saved.sizeBytes,
            recordCount = payload.weights.size + payload.workouts.size + payload.dailyActivity.size,
            dateRange = buildDateRange(payload.weights),
            summary = "已生成欢太健康桥接包：${payload.weights.size} 条体重 / ${payload.workouts.size} 条运动 / ${payload.dailyActivity.size} 天活动"
        )
    }

    fun exportWeightCsv(context: Context, databases: List<Any>): ExportFileResult {
        val (_, weights) = collectUsersAndWeights(databases)
        val fileName = "heytap_weight_${ExportFormatUtils.formatFileTimestamp()}.csv"
        val saved = ExportStorage.saveStream(context, fileName, "text/csv") { out ->
            writeWeightsCsv(out, weights)
        }
        return ExportFileResult(
            fileName = fileName,
            displayPath = saved.displayPath,
            uriString = saved.uriString,
            mimeType = "text/csv",
            sizeBytes = saved.sizeBytes,
            recordCount = weights.size,
            dateRange = buildDateRange(weights),
            summary = if (weights.isEmpty()) "未在欢太健康数据库中发现体重记录，请先进入体重/体脂页加载数据后重试。"
            else "已导出 ${weights.size} 条欢太健康体重记录 (CSV)"
        )
    }

    fun exportWeightJson(context: Context, databases: List<Any>): ExportFileResult {
        val payload = buildBridgePayload(context, databases, includeWorkouts = false)
        val json = RehabBridgeSerializer.toBridgeJson(payload, prettyPrint = true)
        val fileName = "heytap_weight_${ExportFormatUtils.formatFileTimestamp()}.json"
        val saved = ExportStorage.saveStream(context, fileName, "application/json") { out ->
            out.write(json.toByteArray(StandardCharsets.UTF_8))
        }
        return ExportFileResult(
            fileName = fileName,
            displayPath = saved.displayPath,
            uriString = saved.uriString,
            mimeType = "application/json",
            sizeBytes = saved.sizeBytes,
            recordCount = payload.weights.size,
            dateRange = buildDateRange(payload.weights),
            summary = "已导出 ${payload.weights.size} 条欢太健康体重记录 (JSON)"
        )
    }

    fun exportAllHealthDataZip(context: Context, databases: List<Any>): ExportFileResult {
        val payload = buildBridgePayload(context, databases, includeWorkouts = true)
        val fileName = "heytap_health_all_${ExportFormatUtils.formatFileTimestamp()}.zip"
        val counts = LinkedHashMap<String, Int>()
        val saved = ExportStorage.saveStream(context, fileName, "application/zip") { rawOut ->
            ZipOutputStream(BufferedOutputStream(rawOut)).use { zip ->
                zip.putNextEntry(ZipEntry("weight.csv"))
                writeWeightsCsv(zip, payload.weights)
                zip.closeEntry()
                counts["weight.csv"] = payload.weights.size

                zip.putNextEntry(ZipEntry("rehab_bridge.json"))
                zip.write(RehabBridgeSerializer.toBridgeJson(payload, prettyPrint = true).toByteArray(StandardCharsets.UTF_8))
                zip.closeEntry()
                counts["rehab_bridge.json"] = payload.weights.size + payload.workouts.size + payload.dailyActivity.size

                for ((entryName, tableName) in EXTRA_SUMMARY_TABLES) {
                    val rows = dumpTableCsvIfPresent(databases, tableName, zip, entryName)
                    if (rows > 0) counts[entryName] = rows
                }

                val manifest = JSONObject().apply {
                    put("exported_at", payload.exportedAt)
                    put("app_package", payload.appPackage)
                    put("app_version", payload.appVersion)
                    put("file_row_counts", JSONObject().apply {
                        for ((k, v) in counts) put(k, v)
                    })
                }
                zip.putNextEntry(ZipEntry("manifest.json"))
                zip.write(manifest.toString(2).toByteArray(StandardCharsets.UTF_8))
                zip.closeEntry()
            }
        }
        return ExportFileResult(
            fileName = fileName,
            displayPath = saved.displayPath,
            uriString = saved.uriString,
            mimeType = "application/zip",
            sizeBytes = saved.sizeBytes,
            recordCount = payload.weights.size + payload.workouts.size + payload.dailyActivity.size,
            dateRange = buildDateRange(payload.weights),
            summary = "已打包 ${counts.size} 个数据文件\n" + counts.entries.joinToString("，") { "${it.key}: ${it.value}" }
        )
    }

    private fun dumpTableCsvIfPresent(
        databases: List<Any>,
        tableName: String,
        zip: ZipOutputStream,
        entryName: String
    ): Int {
        var started = false
        var rows = 0
        var columns: List<String> = emptyList()
        var writer: BufferedWriter? = null
        for (db in databases) {
            if (!isDatabaseOpen(db)) continue
            if (tableName !in listTables(db)) continue
            try {
                rawQuery(db, "SELECT * FROM \"$tableName\"")?.use { c ->
                    if (!started && c.columnCount > 0) {
                        columns = (0 until c.columnCount).map { c.getColumnName(it) }
                        zip.putNextEntry(ZipEntry(entryName))
                        val w = BufferedWriter(OutputStreamWriter(zip, StandardCharsets.UTF_8), 16384)
                        w.write(ExportFormatUtils.UTF8_BOM)
                        w.write(ExportFormatUtils.toCsvRow(columns))
                        w.write("\n")
                        writer = w
                        started = true
                    }
                    val activeWriter = writer
                    if (started && activeWriter != null) {
                        val indices = columns.map { c.getColumnIndex(it) }
                        while (c.moveToNext()) {
                            activeWriter.write(ExportFormatUtils.toCsvRow(indices.map { c.getValueAsString(it) }))
                            activeWriter.write("\n")
                            rows++
                        }
                    }
                }
            } catch (_: Throwable) {
            }
        }
        if (started) {
            writer?.flush()
            zip.closeEntry()
        }
        return rows
    }

    private fun writeWeightsCsv(out: OutputStream, weights: List<WeightRecord>) {
        val writer = OutputStreamWriter(out, StandardCharsets.UTF_8)
        writer.write(ExportFormatUtils.UTF8_BOM)
        writer.write(ExportFormatUtils.toCsvRow(WEIGHT_CSV_HEADER))
        writer.write("\n")
        for (w in weights) {
            writer.write(
                ExportFormatUtils.toCsvRow(
                    listOf(
                        w.externalId ?: "",
                        w.datetime,
                        w.date,
                        w.time,
                        w.timestampMs.toString(),
                        ExportFormatUtils.formatNumber(w.weightKg),
                        ExportFormatUtils.formatNumber(w.weightJin),
                        ExportFormatUtils.formatNumber(w.bmi),
                        ExportFormatUtils.formatNumber(w.bodyFatPct),
                        ExportFormatUtils.formatNumber(w.muscleKg),
                        ExportFormatUtils.formatNumber(w.skeletalMusclePct),
                        ExportFormatUtils.formatNumber(w.subcutaneousFatPct),
                        ExportFormatUtils.formatNumber(w.visceralFat),
                        ExportFormatUtils.formatNumber(w.moisturePct),
                        ExportFormatUtils.formatNumber(w.boneMassKg),
                        w.basalMetabolismKcal?.toString() ?: "",
                        w.heartRateBpm?.toString() ?: "",
                        w.bodyScore?.toString() ?: "",
                        w.heightCm?.toString() ?: "",
                        w.impedance?.toString() ?: "",
                        w.userId,
                        w.userName,
                        w.dbSource
                    )
                )
            )
            writer.write("\n")
        }
        writer.flush()
    }

    private fun buildDateRange(weights: List<WeightRecord>): String? {
        if (weights.isEmpty()) return null
        val first = weights.firstOrNull { it.date.isNotEmpty() }?.date ?: return null
        val last = weights.lastOrNull { it.date.isNotEmpty() }?.date ?: return null
        return if (first == last) first else "$first ~ $last"
    }

    private fun getAppVersion(context: Context): String {
        return try {
            @Suppress("DEPRECATION")
            context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: "unknown"
        } catch (_: Exception) {
            "unknown"
        }
    }
}

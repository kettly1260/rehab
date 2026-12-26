package io.github.zepplife.exporter.export

import android.content.Context
import android.database.Cursor
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedOutputStream
import java.io.OutputStream
import java.io.OutputStreamWriter
import java.lang.reflect.Method
import java.nio.charset.StandardCharsets
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

/**
 * Read-only exporter operating on live decrypted net.zetetic.database.sqlcipher.SQLiteDatabase
 * instances via reflection (no compile-time SQLCipher dependency, no key extraction).
 */
object HeyTapDataExporter {

    private val WEIGHT_CSV_HEADER = listOf(
        "weight_id", "datetime", "date", "time", "timestamp_ms",
        "weight_kg", "weight_jin", "bmi", "body_fat_pct",
        "muscle_kg", "skeletal_muscle_pct", "subcutaneous_fat_pct",
        "visceral_fat", "moisture_pct", "bone_mass_kg",
        "basal_metabolism_kcal", "heart_rate_bpm", "body_score",
        "height_cm", "impedance", "user_id", "user_name", "db_source"
    )

    private val EXTRA_SUMMARY_TABLES = listOf(
        "sport_daily_stat.csv" to "DBSportDataStat",
        "sleep_day_stat.csv" to "DBSleepDayStat",
        "heart_rate.csv" to "DBHeartRate",
        "strength_actions.csv" to "DBStrengthTrainingAction",
        "stress.csv" to "DBStressTable",
        "ecg.csv" to "DBECGRecord"
    )

    fun rawQuery(dbInstance: Any, sql: String, args: Array<String>? = null): Cursor? {
        val cls = dbInstance.javaClass
        val method: Method? = try {
            cls.getMethod("rawQuery", String::class.java, Array<Any>::class.java)
        } catch (_: NoSuchMethodException) {
            null
        }
        if (method != null) {
            val objArgs: Array<Any>? = args?.map { it as Any }?.toTypedArray()
            return method.invoke(dbInstance, sql, objArgs) as? Cursor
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

    fun countRows(dbInstance: Any, table: String): Long {
        return try {
            rawQuery(dbInstance, "SELECT COUNT(*) FROM \"$table\"")?.use { c ->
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
        }
        return "$wCount|$wMaxTs|$eCount|$eMaxTs"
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
            val interesting = listOf(
                "DBWeightBodyFatTable", "DBOneTimeSport", "DBOneTimeSportStat",
                "DBStrengthTrainingAction", "DBSportDataStat", "DBSleepDayStat",
                "DBHeartRate", "DBStressTable", "DBECGRecord", "DBUserInfo"
            )
            for (t in tables) {
                if (t in interesting) {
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
            }
            if (counts.isNotEmpty()) {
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
                        val comp = HeyTapParser.parseBodyFatMetadata(metadata, resistance)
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
                                bodyFatPct = comp.bodyFatPct,
                                muscleKg = comp.muscleKg,
                                skeletalMusclePct = comp.skeletalMusclePct,
                                subcutaneousFatPct = comp.subcutaneousFatPct,
                                visceralFat = comp.visceralFat,
                                moisturePct = comp.moisturePct,
                                boneMassKg = comp.boneMassKg,
                                basalMetabolismKcal = comp.basalMetabolismKcal,
                                heartRateBpm = comp.heartRateBpm,
                                bodyScore = comp.bodyScore,
                                bodyShapeType = null,
                                heightCm = comp.heightCm ?: users[userTag]?.heightCm,
                                impedance = comp.impedance,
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
                            val sourceId = "heytap:e:$stMs:$mode"
                            if (!seen.add(sourceId)) continue
                            val stat = statMap["$stMs:$mode"]
                            val rawDur = stat?.first ?: if (endMs > stMs) (endMs - stMs) / 1000L else null
                            val durationMin = rawDur?.let {
                                if (it > 100_000L) it / 60000.0 else it / 60.0
                            }
                            val calRaw = stat?.second
                            val calories = calRaw?.let {
                                if (it > 10_000L) (it / 1000L).toInt() else it.toInt()
                            }
                            val (sportType, sportName) = HeyTapParser.mapHeyTapSportMode(mode)
                            val date = ExportFormatUtils.formatDateTime(stMs).second
                            result.add(
                                WorkoutRecord(
                                    sourceId = sourceId,
                                    date = date,
                                    startTimeMs = stMs,
                                    endTimeMs = endMs,
                                    durationMin = durationMin,
                                    caloriesKcal = calories,
                                    distanceMeters = stat?.third,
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
            } else if (statMap.isNotEmpty()) {
                for ((k, stat) in statMap) {
                    val parts = k.split(":")
                    val stMs = parts.getOrNull(0)?.toLongOrNull() ?: continue
                    val mode = parts.getOrNull(1)?.toIntOrNull() ?: 0
                    val sourceId = "heytap:e:$stMs:$mode"
                    if (!seen.add(sourceId)) continue
                    val rawDur = stat.first
                    val durationMin = rawDur?.let { if (it > 100_000L) it / 60000.0 else it / 60.0 }
                    val calRaw = stat.second
                    val calories = calRaw?.let { if (it > 10_000L) (it / 1000L).toInt() else it.toInt() }
                    val (sportType, sportName) = HeyTapParser.mapHeyTapSportMode(mode)
                    result.add(
                        WorkoutRecord(
                            sourceId = sourceId,
                            date = ExportFormatUtils.formatDateTime(stMs).second,
                            startTimeMs = stMs,
                            endTimeMs = 0L,
                            durationMin = durationMin,
                            caloriesKcal = calories,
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
        return result.sortedBy { it.startTimeMs }
    }

    fun buildBridgePayload(context: Context, databases: List<Any>, includeWorkouts: Boolean): BridgePayload {
        val (users, weights) = collectUsersAndWeights(databases)
        val workouts = if (includeWorkouts) collectWorkouts(databases) else emptyList()
        return BridgePayload(
            sourceApp = RehabBridgeSerializer.SOURCE_HEYTAP,
            appPackage = context.packageName,
            appVersion = getAppVersion(context),
            exportedAt = ExportFormatUtils.formatIsoNow(),
            users = users,
            weights = weights,
            workouts = workouts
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
            recordCount = payload.weights.size,
            dateRange = buildDateRange(payload.weights),
            summary = "已生成欢太健康桥接包：${payload.weights.size} 条体重 / ${payload.workouts.size} 条运动"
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
                counts["rehab_bridge.json"] = payload.weights.size + payload.workouts.size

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
            recordCount = payload.weights.size,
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
        var writer: OutputStreamWriter? = null
        for (db in databases) {
            if (!isDatabaseOpen(db)) continue
            if (tableName !in listTables(db)) continue
            try {
                rawQuery(db, "SELECT * FROM \"$tableName\"")?.use { c ->
                    if (!started && c.columnCount > 0) {
                        columns = (0 until c.columnCount).map { c.getColumnName(it) }
                        zip.putNextEntry(ZipEntry(entryName))
                        writer = OutputStreamWriter(zip, StandardCharsets.UTF_8)
                        writer!!.write(ExportFormatUtils.UTF8_BOM)
                        writer!!.write(ExportFormatUtils.toCsvRow(columns))
                        writer!!.write("\n")
                        started = true
                    }
                    if (started) {
                        val indices = columns.map { c.getColumnIndex(it) }
                        while (c.moveToNext()) {
                            writer!!.write(ExportFormatUtils.toCsvRow(indices.map { c.getValueAsString(it) }))
                            writer!!.write("\n")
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

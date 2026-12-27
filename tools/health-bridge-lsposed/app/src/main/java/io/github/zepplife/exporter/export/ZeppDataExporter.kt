package io.github.zepplife.exporter.export

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedOutputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.OutputStream
import java.io.OutputStreamWriter
import java.nio.charset.StandardCharsets
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

object ZeppDataExporter {

    private val WEIGHT_CSV_HEADER = listOf(
        "datetime", "date", "time", "timestamp_raw",
        "weight_kg", "weight_jin", "bmi", "body_fat_pct",
        "muscle_kg", "skeletal_muscle_pct", "subcutaneous_fat_pct",
        "visceral_fat", "moisture_pct", "bone_mass_kg",
        "basal_metabolism_kcal", "heart_rate_bpm", "body_score",
        "body_shape_type", "height_cm", "impedance",
        "user_id", "user_name", "source", "type", "device_id", "db_source"
    )

    private val HEALTH_EXTRA_TABLES = listOf(
        "training_records.csv" to listOf("TRAINING_RECORD"),
        "nap_sleep.csv" to listOf("NapSleepStatistics"),
        "temperature.csv" to listOf("AllDayTemp", "SingleTemp", "ManualTemp", "EightySecondsTemp"),
        "spo2.csv" to listOf("click_measured_spo2", "odi", "osa_event", "osa_process"),
        "stress.csv" to listOf("AllDayStress", "SingleStress"),
        "ecg.csv" to listOf("ecg_data"),
        "vo2_max.csv" to listOf("vo2_max_data"),
        "sport_load.csv" to listOf("sport_load_data"),
        "max_rest_hr.csv" to listOf("max_heart_rate", "rest_heart_rate"),
        "health_matrix_samples.csv" to listOf("Samples", "QuantitySamples", "CategorySamples", "WorkoutsSamples")
    )

    fun inspectDatabases(context: Context): List<DbSummary> {
        val dbFiles = SqliteSnapshotHelper.discoverSqliteDatabases(context)
        return dbFiles.map { file ->
            try {
                SqliteSnapshotHelper.withReadOnlySnapshot(context, file) { db ->
                    val tables = SqliteSnapshotHelper.listUserTables(db)
                    val counts = LinkedHashMap<String, Long>()
                    var weightCount = 0L
                    var earliestDate: String? = null
                    var latestDate: String? = null
                    for (t in tables) {
                        val c = SqliteSnapshotHelper.countRows(db, t)
                        counts[t] = c
                        if (t.equals("WEIGHT_INFOS", ignoreCase = true) && c > 0) {
                            weightCount = c
                            val range = queryWeightDateRange(db, t)
                            earliestDate = range.first
                            latestDate = range.second
                        }
                    }
                    DbSummary(
                        fileName = file.name,
                        sizeBytes = file.length(),
                        tableRowCounts = counts,
                        weightCount = weightCount,
                        earliestWeightDate = earliestDate,
                        latestWeightDate = latestDate
                    )
                }
            } catch (_: Exception) {
                DbSummary(
                    fileName = file.name,
                    sizeBytes = file.length(),
                    tableRowCounts = emptyMap(),
                    weightCount = 0L,
                    earliestWeightDate = null,
                    latestWeightDate = null
                )
            }
        }
    }

    private fun queryWeightDateRange(db: SQLiteDatabase, tableName: String): Pair<String?, String?> {
        return try {
            db.rawQuery(
                "SELECT MIN(TIMESTAMP), MAX(TIMESTAMP) FROM \"$tableName\" WHERE TIMESTAMP IS NOT NULL AND TIMESTAMP > 0",
                null
            ).use { cursor ->
                if (cursor.moveToFirst() && !cursor.isNull(0) && !cursor.isNull(1)) {
                    val minMs = ExportFormatUtils.normalizeTimestampMs(cursor.getLong(0))
                    val maxMs = ExportFormatUtils.normalizeTimestampMs(cursor.getLong(1))
                    Pair(
                        ExportFormatUtils.formatDateTime(minMs).second,
                        ExportFormatUtils.formatDateTime(maxMs).second
                    )
                } else {
                    Pair(null, null)
                }
            }
        } catch (_: Exception) {
            Pair(null, null)
        }
    }

    fun readWatermark(context: Context): String {
        val dbFiles = SqliteSnapshotHelper.discoverSqliteDatabases(context)
        var wCount = 0L
        var wMaxTs = 0L
        var eCount = 0L
        var eMaxTs = 0L
        var dailyCount = 0L
        val dailyRecent = ArrayList<DailyActivityRecord>()
        for (file in dbFiles) {
            try {
                SqliteSnapshotHelper.withReadOnlySnapshot(context, file) { db ->
                    val tables = SqliteSnapshotHelper.listUserTables(db)
                    val dailyTable = tables.firstOrNull { it.equals("DATE_DATA", ignoreCase = true) }
                    if (dailyTable != null) {
                        try {
                            dailyCount += SqliteSnapshotHelper.countRows(db, dailyTable)
                            db.rawQuery("SELECT DATE, SUMMARY FROM \"$dailyTable\" ORDER BY DATE DESC LIMIT 64", null).use { c ->
                                while (c.moveToNext()) {
                                    DailyActivityParser.fromZepp(c.getStringOrNull("DATE"), c.getStringOrNull("SUMMARY"))?.let { dailyRecent.add(it) }
                                }
                            }
                        } catch (_: Exception) {}
                    }
                    val wTable = tables.firstOrNull { it.equals("WEIGHT_INFOS", ignoreCase = true) }
                    if (wTable != null) {
                        db.rawQuery(
                            "SELECT COUNT(*), COALESCE(MAX(TIMESTAMP), 0) FROM \"$wTable\" WHERE TIMESTAMP > 0",
                            null
                        ).use { c ->
                            if (c.moveToFirst()) {
                                wCount += c.getLong(0)
                                wMaxTs = maxOf(wMaxTs, ExportFormatUtils.normalizeTimestampMs(c.getLong(1)))
                            }
                        }
                    }
                    val eTable = tables.firstOrNull { it.equals("TRACKRECORD", ignoreCase = true) }
                    if (eTable != null) {
                        db.rawQuery(
                            "SELECT COUNT(*), COALESCE(MAX(TRACKID), 0) FROM \"$eTable\" WHERE TRACKID > 0",
                            null
                        ).use { c ->
                            if (c.moveToFirst()) {
                                eCount += c.getLong(0)
                                eMaxTs = maxOf(eMaxTs, ExportFormatUtils.normalizeTimestampMs(c.getLong(1)))
                            }
                        }
                    }
                }
            } catch (_: Exception) {
            }
        }
        val recent = DailyActivityParser.unambiguousDays(dailyRecent)
        // Only parsed, eligible daily fields enter the watermark, not sleep or raw JSON.
        val marker = java.security.MessageDigest.getInstance("SHA-256")
            .digest(recent.joinToString("\n").toByteArray(StandardCharsets.UTF_8))
            .joinToString("") { "%02x".format(it.toInt() and 0xff) }
        return "$wCount|$wMaxTs|$eCount|$eMaxTs|${if (recent.isEmpty()) 0L else dailyCount}|$marker"
    }

    fun collectWorkouts(context: Context): List<WorkoutRecord> {
        val dbFiles = SqliteSnapshotHelper.discoverSqliteDatabases(context)
        val seen = HashSet<String>()
        val result = ArrayList<WorkoutRecord>()
        for (file in dbFiles) {
            try {
                SqliteSnapshotHelper.withReadOnlySnapshot(context, file) { db ->
                    val table = SqliteSnapshotHelper.listUserTables(db)
                        .firstOrNull { it.equals("TRACKRECORD", ignoreCase = true) } ?: return@withReadOnlySnapshot
                    db.rawQuery("SELECT * FROM \"$table\" ORDER BY TRACKID ASC", null).use { c ->
                        while (c.moveToNext()) {
                            val trackId = c.getLongOrNull("TRACKID") ?: 0L
                            if (trackId <= 0L) continue
                            val startMs = ExportFormatUtils.normalizeTimestampMs(trackId)
                            val endMs = ExportFormatUtils.normalizeTimestampMs(c.getLongOrNull("ENDTIME") ?: 0L)
                            val typeCode = c.getIntOrNull("TYPE") ?: -1
                            val sourceId = "zepp:e:$trackId:$typeCode"
                            if (!seen.add(sourceId)) continue
                            val rawDate = c.getStringOrNull("DATE")?.trim().orEmpty()
                            val date = if (Regex("""\d{4}-\d{2}-\d{2}""").matches(rawDate)) {
                                rawDate
                            } else {
                                ExportFormatUtils.formatDateTime(startMs).second
                            }
                            if (date.isBlank()) continue
                            val costSec = c.getLongOrNull("COSTTIME")
                            val durationMin = costSec?.let { if (it > 0) it / 60.0 else null }
                                ?: if (endMs > startMs) (endMs - startMs) / 60000.0 else null
                            val sportName = ExportFormatUtils.sportTypeName(typeCode)
                            val sportType = when (typeCode) {
                                1, 7, 8 -> "run"
                                6 -> "walk"
                                9, 10 -> "cycling"
                                14, 15 -> "swim"
                                23 -> "stretch"
                                12, 16 -> "strength"
                                else -> "custom"
                            }
                            result.add(
                                WorkoutRecord(
                                    sourceId = sourceId,
                                    date = date,
                                    startTimeMs = startMs,
                                    endTimeMs = endMs,
                                    durationMin = durationMin,
                                    caloriesKcal = c.getIntOrNull("CAL"),
                                    distanceMeters = c.getDoubleOrNull("DISTANCE"),
                                    sportType = sportType,
                                    sportName = sportName,
                                    avgHeartRate = c.getIntOrNull("AVGHR"),
                                    maxHeartRate = c.getIntOrNull("MAX_HR")?.takeIf { it > 0 },
                                    totalSteps = c.getIntOrNull("TOTAL_STEP")?.takeIf { it > 0 },
                                    dbSource = file.name
                                )
                            )
                        }
                    }
                }
            } catch (_: Exception) {
            }
        }
        // Fallback: HealthMatrix_*.db WorkoutsSamples joined with Samples
        if (result.isEmpty()) {
            for (file in dbFiles) {
                try {
                    SqliteSnapshotHelper.withReadOnlySnapshot(context, file) { db ->
                        val tables = SqliteSnapshotHelper.listUserTables(db)
                        if ("WorkoutsSamples" !in tables || "Samples" !in tables) return@withReadOnlySnapshot
                        db.rawQuery(
                            "SELECT w.dataId, w.activityType, w.duration, w.totalEnergyBurned, w.totalDistance, s.startDate, s.endDate FROM WorkoutsSamples w LEFT JOIN Samples s ON w.dataId = s.dataId",
                            null
                        ).use { c ->
                            while (c.moveToNext()) {
                                val dataId = c.getLong(0)
                                val actType = c.getIntOrNull("activityType") ?: -1
                                val startMs = ExportFormatUtils.normalizeTimestampMs(c.getLongOrNull("startDate") ?: 0L)
                                val endMs = ExportFormatUtils.normalizeTimestampMs(c.getLongOrNull("endDate") ?: 0L)
                                val date = ExportFormatUtils.formatDateTime(startMs).second
                                if (date.isBlank()) continue
                                val sourceId = "zepp:hm:$dataId"
                                if (!seen.add(sourceId)) continue
                                val durRaw = c.getDoubleOrNull("duration")
                                val durMin = durRaw?.let { if (it > 1000.0) it / 60.0 else it }
                                result.add(
                                    WorkoutRecord(
                                        sourceId = sourceId,
                                        date = date,
                                        startTimeMs = startMs,
                                        endTimeMs = endMs,
                                        durationMin = durMin,
                                        caloriesKcal = c.getDoubleOrNull("totalEnergyBurned")?.toInt(),
                                        distanceMeters = c.getDoubleOrNull("totalDistance"),
                                        sportType = if (actType == 1 || actType == 8) "run" else "custom",
                                        sportName = ExportFormatUtils.sportTypeName(actType),
                                        dbSource = file.name
                                    )
                                )
                            }
                        }
                    }
                } catch (_: Exception) {
                }
            }
        }
        return result.sortedBy { it.startTimeMs }
    }

    private fun collectDailyActivity(context: Context): List<DailyActivityRecord> {
        val rows = ArrayList<DailyActivityRecord>()
        for (file in SqliteSnapshotHelper.discoverSqliteDatabases(context)) {
            try {
                SqliteSnapshotHelper.withReadOnlySnapshot(context, file) { db ->
                    val table = SqliteSnapshotHelper.listUserTables(db)
                        .firstOrNull { it.equals("DATE_DATA", ignoreCase = true) } ?: return@withReadOnlySnapshot
                    db.rawQuery("SELECT DATE, SUMMARY FROM \"$table\" ORDER BY DATE", null).use { c ->
                        while (c.moveToNext()) {
                            DailyActivityParser.fromZepp(c.getStringOrNull("DATE"), c.getStringOrNull("SUMMARY"))?.let { rows.add(it) }
                        }
                    }
                }
            } catch (_: Exception) {
            }
        }
        return DailyActivityParser.unambiguousDays(rows)
    }

    fun buildBridgePayload(context: Context, includeWorkouts: Boolean = true): BridgePayload {
        val (users, weights) = collectUsersAndWeights(context)
        val workouts = if (includeWorkouts) collectWorkouts(context) else emptyList()
        return BridgePayload(
            sourceApp = RehabBridgeSerializer.SOURCE_ZEPP,
            appPackage = context.packageName,
            appVersion = getAppVersion(context),
            exportedAt = ExportFormatUtils.formatIsoNow(),
            users = users,
            weights = weights,
            workouts = workouts,
            dailyActivity = if (includeWorkouts) collectDailyActivity(context) else emptyList()
        )
    }

    fun exportForRehabJson(context: Context, includeWorkouts: Boolean = true): ExportFileResult {
        val payload = buildBridgePayload(context, includeWorkouts)
        val json = RehabBridgeSerializer.toBridgeJson(payload, prettyPrint = false)
        val fileName = "zepp_rehab_bridge_${ExportFormatUtils.formatFileTimestamp()}.json"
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
            summary = if (payload.weights.isEmpty() && payload.workouts.isEmpty() && payload.dailyActivity.isEmpty()) {
                "未在本地数据库中找到体重或运动记录。请先在 Zepp Life 页面加载历史数据后重试。"
            } else {
                "已生成 Zepp Life 桥接包：${payload.weights.size} 条体重 / ${payload.workouts.size} 条运动 / ${payload.dailyActivity.size} 天活动"
            }
        )
    }

    fun exportWeightCsv(context: Context): ExportFileResult {
        val (users, weights) = collectUsersAndWeights(context)
        val fileName = "zepp_weight_${ExportFormatUtils.formatFileTimestamp()}.csv"
        val dateRange = buildDateRange(weights)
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
            dateRange = dateRange,
            summary = if (weights.isEmpty()) {
                "未在本地数据库中找到体重记录 (WEIGHT_INFOS)。请先在 Zepp Life 体重页面下滑加载历史记录后重试。"
            } else {
                "已导出 ${weights.size} 条体重记录（关联 ${users.size} 个用户资料）"
            }
        )
    }

    fun exportWeightJson(context: Context): ExportFileResult {
        val (users, weights) = collectUsersAndWeights(context)
        val appVersion = getAppVersion(context)
        val fileName = "zepp_weight_${ExportFormatUtils.formatFileTimestamp()}.json"
        val dateRange = buildDateRange(weights)
        val saved = ExportStorage.saveStream(context, fileName, "application/json") { out ->
            writeWeightsJson(out, context.packageName, appVersion, users, weights)
        }
        return ExportFileResult(
            fileName = fileName,
            displayPath = saved.displayPath,
            uriString = saved.uriString,
            mimeType = "application/json",
            sizeBytes = saved.sizeBytes,
            recordCount = weights.size,
            dateRange = dateRange,
            summary = if (weights.isEmpty()) {
                "未在本地数据库中找到体重记录 (WEIGHT_INFOS)。"
            } else {
                "已导出 ${weights.size} 条体重记录 (JSON)"
            }
        )
    }

    fun exportAllHealthDataZip(context: Context): ExportFileResult {
        val (users, weights) = collectUsersAndWeights(context)
        val appVersion = getAppVersion(context)
        val dbFiles = SqliteSnapshotHelper.discoverSqliteDatabases(context)
        val fileName = "zepp_health_all_${ExportFormatUtils.formatFileTimestamp()}.zip"
        val dateRange = buildDateRange(weights)
        val counts = LinkedHashMap<String, Int>()

        val saved = ExportStorage.saveStream(context, fileName, "application/zip") { rawOut ->
            ZipOutputStream(BufferedOutputStream(rawOut)).use { zip ->
                // 1. weight.csv
                zip.putNextEntry(ZipEntry("weight.csv"))
                writeWeightsCsv(zip, weights)
                zip.closeEntry()
                counts["weight.csv"] = weights.size

                // 2. weight.json
                zip.putNextEntry(ZipEntry("weight.json"))
                writeWeightsJson(zip, context.packageName, appVersion, users, weights)
                zip.closeEntry()
                counts["weight.json"] = weights.size

                // 3. users.csv
                zip.putNextEntry(ZipEntry("users.csv"))
                counts["users.csv"] = writeUsersCsv(zip, users)
                zip.closeEntry()

                // 4. daily_activity_sleep.csv (DATE_DATA)
                val dailyRows = writeStreamedZipCsvEntry(context, zip, "daily_activity_sleep.csv") { out ->
                    exportDailyActivityCsv(context, dbFiles, out)
                }
                if (dailyRows > 0) counts["daily_activity_sleep.csv"] = dailyRows

                // 5. workouts.csv (TRACKRECORD)
                val workoutRows = writeStreamedZipCsvEntry(context, zip, "workouts.csv") { out ->
                    exportWorkoutsCsv(context, dbFiles, out)
                }
                if (workoutRows > 0) counts["workouts.csv"] = workoutRows

                // 6. heart_rate.csv (HEART_RATE)
                val hrRows = writeStreamedZipCsvEntry(context, zip, "heart_rate.csv") { out ->
                    exportGenericTableGroupCsv(context, dbFiles, listOf("HEART_RATE"), out)
                }
                if (hrRows > 0) counts["heart_rate.csv"] = hrRows

                // 7. Extra health tables if present and non-empty
                for ((entryName, tableNames) in HEALTH_EXTRA_TABLES) {
                    val rowCount = writeStreamedZipCsvEntry(context, zip, entryName) { out ->
                        exportGenericTableGroupCsv(context, dbFiles, tableNames, out)
                    }
                    if (rowCount > 0) {
                        counts[entryName] = rowCount
                    }
                }

                // 8. manifest.json
                val manifest = JSONObject().apply {
                    put("exported_at", ExportFormatUtils.formatIsoNow())
                    put("app_package", context.packageName)
                    put("app_version", appVersion)
                    put("databases_scanned", JSONArray(dbFiles.map { it.name }))
                    put("file_row_counts", JSONObject().apply {
                        for ((k, v) in counts) put(k, v)
                    })
                }
                zip.putNextEntry(ZipEntry("manifest.json"))
                zip.write(manifest.toString(2).toByteArray(StandardCharsets.UTF_8))
                zip.closeEntry()
            }
        }

        val summaryLines = counts.entries.joinToString("，") { "${it.key}: ${it.value}" }
        return ExportFileResult(
            fileName = fileName,
            displayPath = saved.displayPath,
            uriString = saved.uriString,
            mimeType = "application/zip",
            sizeBytes = saved.sizeBytes,
            recordCount = weights.size,
            dateRange = dateRange,
            summary = "已打包 ${counts.size} 个数据文件\n$summaryLines"
        )
    }

    fun exportRawDatabasesZip(context: Context): ExportFileResult {
        val dbFiles = SqliteSnapshotHelper.discoverSqliteDatabases(context)
        val fileName = "zepp_raw_dbs_${ExportFormatUtils.formatFileTimestamp()}.zip"
        var entryCount = 0
        val saved = ExportStorage.saveStream(context, fileName, "application/zip") { rawOut ->
            ZipOutputStream(BufferedOutputStream(rawOut)).use { zip ->
                for (dbFile in dbFiles) {
                    val related = listOf(
                        dbFile,
                        File(dbFile.parentFile, "${dbFile.name}-wal"),
                        File(dbFile.parentFile, "${dbFile.name}-shm")
                    )
                    for (f in related) {
                        if (f.exists() && f.isFile && f.canRead()) {
                            zip.putNextEntry(ZipEntry(f.name))
                            FileInputStream(f).use { input ->
                                input.copyTo(zip, bufferSize = 64 * 1024)
                            }
                            zip.closeEntry()
                            entryCount++
                        }
                    }
                }
            }
        }
        return ExportFileResult(
            fileName = fileName,
            displayPath = saved.displayPath,
            uriString = saved.uriString,
            mimeType = "application/zip",
            sizeBytes = saved.sizeBytes,
            recordCount = dbFiles.size,
            dateRange = null,
            summary = "已备份 ${dbFiles.size} 个原始 SQLite 数据库（共 $entryCount 个文件，含 WAL/SHM；不含 shared_prefs 与登录令牌）"
        )
    }

    private fun collectUsersAndWeights(context: Context): Pair<List<UserProfile>, List<WeightRecord>> {
        val dbFiles = SqliteSnapshotHelper.discoverSqliteDatabases(context)
        val usersById = LinkedHashMap<String, UserProfile>()
        val rawWeights = ArrayList<WeightRecord>()

        for (file in dbFiles) {
            try {
                SqliteSnapshotHelper.withReadOnlySnapshot(context, file) { db ->
                    val tables = SqliteSnapshotHelper.listUserTables(db)
                    if (tables.any { it.equals("USER_INFOS", ignoreCase = true) }) {
                        readUsers(db, file.name).forEach { user ->
                            if (user.userId.isNotEmpty() && !usersById.containsKey(user.userId)) {
                                usersById[user.userId] = user
                            }
                        }
                    }
                }
            } catch (_: Exception) {
            }
        }

        val userNames = usersById.mapValues { it.value.name }

        for (file in dbFiles) {
            try {
                SqliteSnapshotHelper.withReadOnlySnapshot(context, file) { db ->
                    val tables = SqliteSnapshotHelper.listUserTables(db)
                    val weightTable = tables.firstOrNull { it.equals("WEIGHT_INFOS", ignoreCase = true) }
                    if (weightTable != null) {
                        rawWeights.addAll(readWeightsFromTable(db, weightTable, file.name, userNames))
                    }
                }
            } catch (_: Exception) {
            }
        }

        return Pair(
            usersById.values.toList(),
            WeightRecordProcessor.deduplicateAndSort(rawWeights)
        )
    }

    private fun readUsers(db: SQLiteDatabase, dbSource: String): List<UserProfile> {
        val users = ArrayList<UserProfile>()
        db.rawQuery("SELECT * FROM \"USER_INFOS\"", null).use { c ->
            while (c.moveToNext()) {
                val uid = c.getStringOrNull("USER_ID") ?: ""
                users.add(
                    UserProfile(
                        userId = uid,
                        name = c.getStringOrNull("NAME") ?: "",
                        birthday = c.getStringOrNull("BIRTHDAY"),
                        gender = c.getIntOrNull("GENDER"),
                        heightCm = c.getIntOrNull("HEIGHT"),
                        weightKg = c.getDoubleOrNull("WEIGHT"),
                        targetWeightKg = c.getDoubleOrNull("TARGET_WEIGHT"),
                        city = c.getStringOrNull("CITY"),
                        createTime = c.getStringOrNull("CREAT_TIME"),
                        lastLoginTime = c.getStringOrNull("LAST_LOGIN_TIME"),
                        dbSource = dbSource
                    )
                )
            }
        }
        return users
    }

    private fun readWeightsFromTable(
        db: SQLiteDatabase,
        tableName: String,
        dbSource: String,
        userNames: Map<String, String>
    ): List<WeightRecord> {
        val list = ArrayList<WeightRecord>()
        db.rawQuery("SELECT * FROM \"$tableName\" ORDER BY TIMESTAMP ASC", null).use { c ->
            while (c.moveToNext()) {
                val tsRaw = c.getLongOrNull("TIMESTAMP") ?: 0L
                val tsMs = ExportFormatUtils.normalizeTimestampMs(tsRaw)
                val tzRaw = c.getIntOrNull("TIME_ZONE")
                val (dt, date, time) = ExportFormatUtils.formatDateTime(tsMs, tzRaw)
                val weightKg = c.getDoubleOrNull("WEIGHT")
                val weightJin = weightKg?.let { it * 2.0 }
                val userId = c.getStringOrNull("USER_ID") ?: ""
                val userName = userNames[userId] ?: ""
                val bodyFat = c.getDoubleOrNull("BODY_FAT")
                    ?: c.getStringOrNull("FAT_PERCENTAGE")?.toDoubleOrNull()

                list.add(
                    WeightRecord(
                        timestampRaw = tsRaw,
                        timestampMs = tsMs,
                        datetime = dt,
                        date = date,
                        time = time,
                        weightKg = weightKg,
                        weightJin = weightJin,
                        bmi = c.getDoubleOrNull("BMI"),
                        bodyFatPct = bodyFat,
                        muscleKg = c.getDoubleOrNull("MUSCLE"),
                        skeletalMusclePct = c.getDoubleOrNull("SKELETAL_MUSCLE"),
                        subcutaneousFatPct = c.getDoubleOrNull("SUBCUTANEOUS_FAT"),
                        visceralFat = c.getDoubleOrNull("VISCERAL_FAT"),
                        moisturePct = c.getDoubleOrNull("MOISTURE"),
                        boneMassKg = c.getDoubleOrNull("BONE_MASS"),
                        basalMetabolismKcal = c.getIntOrNull("BASAL_METABOLISM"),
                        heartRateBpm = c.getIntOrNull("HEART_RATE"),
                        bodyScore = c.getIntOrNull("SCORE"),
                        bodyShapeType = c.getIntOrNull("BODY_SHAPE_TYPE"),
                        heightCm = c.getIntOrNull("HEIGHT"),
                        impedance = c.getIntOrNull("IMPEDANCE"),
                        userId = userId,
                        userName = userName,
                        source = c.getIntOrNull("SOURCE"),
                        type = c.getIntOrNull("TYPE"),
                        deviceId = c.getStringOrNull("DEVICE_ID"),
                        dbSource = dbSource
                    )
                )
            }
        }
        return list
    }

    private fun writeWeightsCsv(out: OutputStream, weights: List<WeightRecord>) {
        val writer = OutputStreamWriter(out, StandardCharsets.UTF_8)
        writer.write(ExportFormatUtils.UTF8_BOM)
        writer.write(ExportFormatUtils.toCsvRow(WEIGHT_CSV_HEADER))
        writer.write("\n")
        for (w in weights) {
            val row = listOf(
                w.datetime,
                w.date,
                w.time,
                w.timestampRaw.toString(),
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
                w.bodyShapeType?.toString() ?: "",
                w.heightCm?.toString() ?: "",
                w.impedance?.toString() ?: "",
                w.userId,
                w.userName,
                w.source?.toString() ?: "",
                w.type?.toString() ?: "",
                w.deviceId ?: "",
                w.dbSource
            )
            writer.write(ExportFormatUtils.toCsvRow(row))
            writer.write("\n")
        }
        writer.flush()
    }

    private fun writeWeightsJson(
        out: OutputStream,
        appPackage: String,
        appVersion: String,
        users: List<UserProfile>,
        weights: List<WeightRecord>
    ) {
        val root = JSONObject().apply {
            put("exported_at", ExportFormatUtils.formatIsoNow())
            put("app_package", appPackage)
            put("app_version", appVersion)
            put("record_count", weights.size)
            put("users", JSONArray().apply {
                for (u in users) {
                    put(JSONObject().apply {
                        put("user_id", u.userId)
                        put("name", u.name)
                        put("birthday", u.birthday ?: JSONObject.NULL)
                        put("gender", u.gender ?: JSONObject.NULL)
                        put("height_cm", u.heightCm ?: JSONObject.NULL)
                        put("weight_kg", u.weightKg ?: JSONObject.NULL)
                        put("target_weight_kg", u.targetWeightKg ?: JSONObject.NULL)
                        put("city", u.city ?: JSONObject.NULL)
                        put("db_source", u.dbSource)
                    })
                }
            })
            put("weights", JSONArray().apply {
                for (w in weights) {
                    put(JSONObject().apply {
                        put("datetime", w.datetime)
                        put("date", w.date)
                        put("time", w.time)
                        put("timestamp_raw", w.timestampRaw)
                        put("timestamp_ms", w.timestampMs)
                        put("weight_kg", w.weightKg ?: JSONObject.NULL)
                        put("weight_jin", w.weightJin ?: JSONObject.NULL)
                        put("bmi", w.bmi ?: JSONObject.NULL)
                        put("body_fat_pct", w.bodyFatPct ?: JSONObject.NULL)
                        put("muscle_kg", w.muscleKg ?: JSONObject.NULL)
                        put("skeletal_muscle_pct", w.skeletalMusclePct ?: JSONObject.NULL)
                        put("subcutaneous_fat_pct", w.subcutaneousFatPct ?: JSONObject.NULL)
                        put("visceral_fat", w.visceralFat ?: JSONObject.NULL)
                        put("moisture_pct", w.moisturePct ?: JSONObject.NULL)
                        put("bone_mass_kg", w.boneMassKg ?: JSONObject.NULL)
                        put("basal_metabolism_kcal", w.basalMetabolismKcal ?: JSONObject.NULL)
                        put("heart_rate_bpm", w.heartRateBpm ?: JSONObject.NULL)
                        put("body_score", w.bodyScore ?: JSONObject.NULL)
                        put("body_shape_type", w.bodyShapeType ?: JSONObject.NULL)
                        put("height_cm", w.heightCm ?: JSONObject.NULL)
                        put("impedance", w.impedance ?: JSONObject.NULL)
                        put("user_id", w.userId)
                        put("user_name", w.userName)
                        put("source", w.source ?: JSONObject.NULL)
                        put("type", w.type ?: JSONObject.NULL)
                        put("device_id", w.deviceId ?: JSONObject.NULL)
                        put("db_source", w.dbSource)
                    })
                }
            })
        }
        val writer = OutputStreamWriter(out, StandardCharsets.UTF_8)
        writer.write(root.toString(2))
        writer.flush()
    }

    private fun writeUsersCsv(out: OutputStream, users: List<UserProfile>): Int {
        val writer = OutputStreamWriter(out, StandardCharsets.UTF_8)
        writer.write(ExportFormatUtils.UTF8_BOM)
        writer.write(
            ExportFormatUtils.toCsvRow(
                listOf(
                    "user_id", "name", "birthday", "gender", "height_cm",
                    "weight_kg", "target_weight_kg", "city", "create_time",
                    "last_login_time", "db_source"
                )
            )
        )
        writer.write("\n")
        for (u in users) {
            writer.write(
                ExportFormatUtils.toCsvRow(
                    listOf(
                        u.userId,
                        u.name,
                        u.birthday ?: "",
                        u.gender?.toString() ?: "",
                        u.heightCm?.toString() ?: "",
                        ExportFormatUtils.formatNumber(u.weightKg),
                        ExportFormatUtils.formatNumber(u.targetWeightKg),
                        u.city ?: "",
                        u.createTime ?: "",
                        u.lastLoginTime ?: "",
                        u.dbSource
                    )
                )
            )
            writer.write("\n")
        }
        writer.flush()
        return users.size
    }

    private fun exportDailyActivityCsv(
        context: Context,
        dbFiles: List<File>,
        out: OutputStream
    ): Int {
        val writer = OutputStreamWriter(out, StandardCharsets.UTF_8)
        writer.write(ExportFormatUtils.UTF8_BOM)
        writer.write(
            ExportFormatUtils.toCsvRow(
                listOf(
                    "date", "steps", "distance_m", "calories_kcal",
                    "run_distance_m", "walk_distance_m",
                    "deep_sleep_min", "light_sleep_min", "rem_sleep_min", "wake_sleep_min",
                    "sleep_start_raw", "sleep_end_raw",
                    "type", "source", "time_zone", "device_id",
                    "summary_decoded", "user_summary", "db_source"
                )
            )
        )
        writer.write("\n")
        var totalRows = 0
        for (file in dbFiles) {
            try {
                SqliteSnapshotHelper.withReadOnlySnapshot(context, file) { db ->
                    val table = SqliteSnapshotHelper.listUserTables(db)
                        .firstOrNull { it.equals("DATE_DATA", ignoreCase = true) } ?: return@withReadOnlySnapshot
                    db.rawQuery("SELECT * FROM \"$table\" ORDER BY DATE ASC", null).use { c ->
                        while (c.moveToNext()) {
                            val summary = ExportFormatUtils.parseDateDataSummary(c.getStringOrNull("SUMMARY"))
                            writer.write(
                                ExportFormatUtils.toCsvRow(
                                    listOf(
                                        c.getStringOrNull("DATE") ?: "",
                                        summary.steps?.toString() ?: "",
                                        summary.distanceMeters?.toString() ?: "",
                                        summary.caloriesKcal?.toString() ?: "",
                                        summary.runDistanceMeters?.toString() ?: "",
                                        summary.walkDistanceMeters?.toString() ?: "",
                                        summary.deepSleepMinutes?.toString() ?: "",
                                        summary.lightSleepMinutes?.toString() ?: "",
                                        summary.remSleepMinutes?.toString() ?: "",
                                        summary.wakeSleepMinutes?.toString() ?: "",
                                        summary.sleepStartRaw?.toString() ?: "",
                                        summary.sleepEndRaw?.toString() ?: "",
                                        c.getIntOrNull("TYPE")?.toString() ?: "",
                                        c.getIntOrNull("SOURCE")?.toString() ?: "",
                                        c.getIntOrNull("TIME_ZONE")?.toString() ?: "",
                                        c.getStringOrNull("DEVICE_ID") ?: "",
                                        summary.decodedSummary,
                                        c.getStringOrNull("USER_SUMMARY") ?: "",
                                        file.name
                                    )
                                )
                            )
                            writer.write("\n")
                            totalRows++
                        }
                    }
                }
            } catch (_: Exception) {
            }
        }
        writer.flush()
        return totalRows
    }

    private fun exportWorkoutsCsv(
        context: Context,
        dbFiles: List<File>,
        out: OutputStream
    ): Int {
        val writer = OutputStreamWriter(out, StandardCharsets.UTF_8)
        writer.write(ExportFormatUtils.UTF8_BOM)
        writer.write(
            ExportFormatUtils.toCsvRow(
                listOf(
                    "track_id", "start_datetime", "end_datetime", "date",
                    "type_code", "sport_name", "distance_m", "duration_sec",
                    "calories_kcal", "pace", "avg_hr", "max_hr", "min_hr",
                    "total_step", "avg_stride_length", "avg_cadence", "max_cadence",
                    "altitude_ascend", "altitude_descend",
                    "swim_swolf", "swim_strokes", "swim_pool_length",
                    "device", "location", "location_desc", "summary", "db_source"
                )
            )
        )
        writer.write("\n")
        var totalRows = 0
        for (file in dbFiles) {
            try {
                SqliteSnapshotHelper.withReadOnlySnapshot(context, file) { db ->
                    val table = SqliteSnapshotHelper.listUserTables(db)
                        .firstOrNull { it.equals("TRACKRECORD", ignoreCase = true) } ?: return@withReadOnlySnapshot
                    db.rawQuery("SELECT * FROM \"$table\" ORDER BY TRACKID ASC", null).use { c ->
                        while (c.moveToNext()) {
                            val trackId = c.getLongOrNull("TRACKID") ?: 0L
                            val endRaw = c.getLongOrNull("ENDTIME") ?: 0L
                            val startDt = ExportFormatUtils.formatDateTime(
                                ExportFormatUtils.normalizeTimestampMs(trackId)
                            ).first
                            val endDt = ExportFormatUtils.formatDateTime(
                                ExportFormatUtils.normalizeTimestampMs(endRaw)
                            ).first
                            val typeCode = c.getIntOrNull("TYPE") ?: -1
                            writer.write(
                                ExportFormatUtils.toCsvRow(
                                    listOf(
                                        trackId.toString(),
                                        startDt,
                                        endDt,
                                        c.getStringOrNull("DATE") ?: "",
                                        typeCode.toString(),
                                        ExportFormatUtils.sportTypeName(typeCode),
                                        c.getLongOrNull("DISTANCE")?.toString() ?: "",
                                        c.getLongOrNull("COSTTIME")?.toString() ?: "",
                                        c.getLongOrNull("CAL")?.toString() ?: "",
                                        ExportFormatUtils.formatNumber(c.getDoubleOrNull("PACE")),
                                        c.getIntOrNull("AVGHR")?.toString() ?: "",
                                        c.getIntOrNull("MAX_HR")?.toString() ?: "",
                                        c.getIntOrNull("MIN_HR")?.toString() ?: "",
                                        c.getIntOrNull("TOTAL_STEP")?.toString() ?: "",
                                        c.getIntOrNull("AVG_STRIDE_LENGTH")?.toString() ?: "",
                                        c.getIntOrNull("AVG_CADENCE")?.toString() ?: "",
                                        c.getIntOrNull("MAX_CADENCE")?.toString() ?: "",
                                        c.getIntOrNull("ALTITUDE_ASCEND")?.toString() ?: "",
                                        c.getIntOrNull("ALTITUDE_DESCEND")?.toString() ?: "",
                                        c.getIntOrNull("SWIM_SWOLF")?.toString() ?: "",
                                        c.getIntOrNull("SWIM_STROKES")?.toString() ?: "",
                                        c.getIntOrNull("SWIM_POOL_LENGTH")?.toString() ?: "",
                                        c.getStringOrNull("DEVICE") ?: "",
                                        c.getStringOrNull("LOCATION") ?: "",
                                        c.getStringOrNull("LOCATIONDESC") ?: "",
                                        c.getStringOrNull("SUMMARY") ?: "",
                                        file.name
                                    )
                                )
                            )
                            writer.write("\n")
                            totalRows++
                        }
                    }
                }
            } catch (_: Exception) {
            }
        }
        writer.flush()
        return totalRows
    }

    /**
     * Dynamically dumps all columns of the matching tables across all discovered SQLite DBs.
     * Ensures forward/backward compatibility across Zepp Life schema versions.
     */
    private fun exportGenericTableGroupCsv(
        context: Context,
        dbFiles: List<File>,
        targetTables: List<String>,
        out: OutputStream
    ): Int {
        val targetLower = targetTables.map { it.lowercase() }.toSet()
        // First collect union of columns preserving order
        val matchedSources = ArrayList<Pair<File, String>>()
        val columnUnion = LinkedHashSet<String>()
        for (file in dbFiles) {
            try {
                SqliteSnapshotHelper.withReadOnlySnapshot(context, file) { db ->
                    val tables = SqliteSnapshotHelper.listUserTables(db)
                    for (t in tables) {
                        if (t.lowercase() in targetLower) {
                            val count = SqliteSnapshotHelper.countRows(db, t)
                            if (count > 0) {
                                matchedSources.add(file to t)
                                columnUnion.addAll(SqliteSnapshotHelper.listColumns(db, t))
                            }
                        }
                    }
                }
            } catch (_: Exception) {
            }
        }
        if (matchedSources.isEmpty() || columnUnion.isEmpty()) return 0

        val columns = columnUnion.toList()
        val writer = OutputStreamWriter(out, StandardCharsets.UTF_8)
        writer.write(ExportFormatUtils.UTF8_BOM)
        writer.write(ExportFormatUtils.toCsvRow(listOf("db_source", "table_name") + columns))
        writer.write("\n")
        var totalRows = 0
        for ((file, tableName) in matchedSources) {
            try {
                SqliteSnapshotHelper.withReadOnlySnapshot(context, file) { db ->
                    val safeName = tableName.replace("\"", "\"\"")
                    db.rawQuery("SELECT * FROM \"$safeName\"", null).use { c ->
                        val colIndices = columns.map { c.getColumnIndex(it) }
                        while (c.moveToNext()) {
                            val values = ArrayList<String?>(columns.size + 2)
                            values.add(file.name)
                            values.add(tableName)
                            for (idx in colIndices) {
                                values.add(c.getValueAsString(idx))
                            }
                            writer.write(ExportFormatUtils.toCsvRow(values))
                            writer.write("\n")
                            totalRows++
                        }
                    }
                }
            } catch (_: Exception) {
            }
        }
        writer.flush()
        return totalRows
    }

    private fun writeStreamedZipCsvEntry(
        context: Context,
        zip: ZipOutputStream,
        entryName: String,
        writer: (OutputStream) -> Int
    ): Int {
        val tempFile = File.createTempFile("zepp_csv_", ".tmp", context.cacheDir)
        return try {
            val rows = BufferedOutputStream(tempFile.outputStream(), 64 * 1024).use { out ->
                writer(out)
            }
            if (rows > 0 && tempFile.length() > 0L) {
                zip.putNextEntry(ZipEntry(entryName))
                FileInputStream(tempFile).use { input ->
                    input.copyTo(zip, bufferSize = 64 * 1024)
                }
                zip.closeEntry()
            }
            rows
        } finally {
            tempFile.delete()
        }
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
            val info = context.packageManager.getPackageInfo(context.packageName, 0)
            info.versionName ?: "unknown"
        } catch (_: Exception) {
            "unknown"
        }
    }
}

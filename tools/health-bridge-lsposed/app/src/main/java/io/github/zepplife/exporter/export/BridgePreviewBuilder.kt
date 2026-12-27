package io.github.zepplife.exporter.export

import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

data class PreviewItem(
    val title: String,
    val badge: String,
    val metricsLine: String,
    val extraLine: String
)

data class BridgePreviewSnapshot(
    val sourceApp: String,
    val sourceLabel: String,
    val totalWeights: Int,
    val totalWorkouts: Int,
    val weightDateRange: String?,
    val workoutDateRange: String?,
    val sportTypeCounts: Map<String, Int>,
    val anomalies: List<String>,
    val workoutItems: List<PreviewItem>,
    val weightItems: List<PreviewItem>,
    val sampleBridgeJson: String,
    val totalDailyActivity: Int = 0,
    val dailyActivityDateRange: String? = null,
    val dailyActivityItems: List<PreviewItem> = emptyList()
)

object BridgePreviewBuilder {
    const val DEFAULT_MAX_ITEMS = 50

    fun fromPayload(payload: BridgePayload, maxItems: Int = DEFAULT_MAX_ITEMS): BridgePreviewSnapshot {
        val safeMax = maxItems.coerceAtLeast(1)
        val sourceLabel = if (payload.sourceApp == RehabBridgeSerializer.SOURCE_HEYTAP) "欢太健康" else "Zepp Life"

        val sortedWeights = payload.weights
            .filter { it.weightKg != null && it.weightKg > 0.0 && it.date.isNotBlank() }
            .sortedByDescending { it.timestampMs }

        val sortedWorkouts = payload.workouts
            .filter { it.date.isNotBlank() }
            .sortedByDescending { it.startTimeMs }

        val sortedDaily = payload.dailyActivity
            .filter { it.date.isNotBlank() }
            .sortedByDescending { it.date }

        val weightRange = buildDateRange(sortedWeights.map { it.date })
        val workoutRange = buildDateRange(sortedWorkouts.map { it.date })
        val dailyRange = buildDateRange(sortedDaily.map { it.date })

        val typeCounter = HashMap<String, Int>()
        for (wk in sortedWorkouts) {
            val key = wk.sportType.ifBlank { "custom" }
            typeCounter[key] = (typeCounter[key] ?: 0) + 1
        }
        val sportTypeCounts = LinkedHashMap<String, Int>()
        typeCounter.entries
            .sortedWith(compareByDescending<Map.Entry<String, Int>> { it.value }.thenBy { it.key })
            .forEach { sportTypeCounts[it.key] = it.value }

        val anomalies = detectAnomalies(sortedWeights, sortedWorkouts)

        val workoutItems = sortedWorkouts.take(safeMax).map { wk -> toWorkoutItem(wk) }
        val weightItems = sortedWeights.take(safeMax).map { w -> toWeightItem(w) }
        val dailyItems = sortedDaily.take(safeMax).map { d -> toDailyActivityItem(d) }

        val samplePayload = BridgePayload(
            sourceApp = payload.sourceApp,
            appPackage = payload.appPackage,
            appVersion = payload.appVersion,
            exportedAt = payload.exportedAt,
            users = payload.users.take(2),
            weights = sortedWeights.take(2),
            workouts = sortedWorkouts.take(2),
            dailyActivity = sortedDaily.take(2)
        )
        val sampleJson = RehabBridgeSerializer.toBridgeJson(samplePayload, prettyPrint = true)

        return BridgePreviewSnapshot(
            sourceApp = payload.sourceApp,
            sourceLabel = sourceLabel,
            totalWeights = sortedWeights.size,
            totalWorkouts = sortedWorkouts.size,
            weightDateRange = weightRange,
            workoutDateRange = workoutRange,
            sportTypeCounts = sportTypeCounts,
            anomalies = anomalies,
            workoutItems = workoutItems,
            weightItems = weightItems,
            sampleBridgeJson = sampleJson,
            totalDailyActivity = sortedDaily.size,
            dailyActivityDateRange = dailyRange,
            dailyActivityItems = dailyItems
        )
    }

    fun toJson(snapshot: BridgePreviewSnapshot): String {
        return JSONObject().apply {
            put("sourceApp", snapshot.sourceApp)
            put("sourceLabel", snapshot.sourceLabel)
            put("totalWeights", snapshot.totalWeights)
            put("totalWorkouts", snapshot.totalWorkouts)
            put("totalDailyActivity", snapshot.totalDailyActivity)
            if (snapshot.weightDateRange != null) put("weightDateRange", snapshot.weightDateRange)
            if (snapshot.workoutDateRange != null) put("workoutDateRange", snapshot.workoutDateRange)
            if (snapshot.dailyActivityDateRange != null) put("dailyActivityDateRange", snapshot.dailyActivityDateRange)
            put("sportTypeCounts", JSONObject().apply {
                for ((k, v) in snapshot.sportTypeCounts) put(k, v)
            })
            put("anomalies", JSONArray().apply {
                for (a in snapshot.anomalies) put(a)
            })
            put("workoutItems", itemsToJsonArray(snapshot.workoutItems))
            put("weightItems", itemsToJsonArray(snapshot.weightItems))
            put("dailyActivityItems", itemsToJsonArray(snapshot.dailyActivityItems))
            put("sampleBridgeJson", snapshot.sampleBridgeJson)
        }.toString()
    }

    fun fromJson(json: String): BridgePreviewSnapshot {
        val obj = JSONObject(json)
        val countsObj = obj.optJSONObject("sportTypeCounts")
        val counts = LinkedHashMap<String, Int>()
        if (countsObj != null) {
            val keys = countsObj.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                counts[k] = countsObj.optInt(k, 0)
            }
        }
        val anomalies = ArrayList<String>()
        val anomArr = obj.optJSONArray("anomalies")
        if (anomArr != null) {
            for (i in 0 until anomArr.length()) {
                val s = anomArr.optString(i, "")
                if (s.isNotBlank()) anomalies.add(s)
            }
        }
        return BridgePreviewSnapshot(
            sourceApp = obj.optString("sourceApp", ""),
            sourceLabel = obj.optString("sourceLabel", "健康数据源"),
            totalWeights = obj.optInt("totalWeights", 0),
            totalWorkouts = obj.optInt("totalWorkouts", 0),
            weightDateRange = obj.optString("weightDateRange", "").ifBlank { null },
            workoutDateRange = obj.optString("workoutDateRange", "").ifBlank { null },
            sportTypeCounts = counts,
            anomalies = anomalies,
            workoutItems = jsonArrayToItems(obj.optJSONArray("workoutItems")),
            weightItems = jsonArrayToItems(obj.optJSONArray("weightItems")),
            sampleBridgeJson = obj.optString("sampleBridgeJson", "{}"),
            totalDailyActivity = obj.optInt("totalDailyActivity", 0),
            dailyActivityDateRange = obj.optString("dailyActivityDateRange", "").ifBlank { null },
            dailyActivityItems = jsonArrayToItems(obj.optJSONArray("dailyActivityItems"))
        )
    }

    fun toCopyableText(snapshot: BridgePreviewSnapshot, maxPerSection: Int = 15): String {
        val safeMax = maxPerSection.coerceAtLeast(1)
        return buildString {
            append("[").append(snapshot.sourceLabel).append(" · 解析数据预览]\n")
            append("体重：").append(snapshot.totalWeights).append(" 条")
            snapshot.weightDateRange?.let { append(" (").append(it).append(")") }
            append("\n")
            append("运动：").append(snapshot.totalWorkouts).append(" 条")
            snapshot.workoutDateRange?.let { append(" (").append(it).append(")") }
            append("\n")
            append("每日活动：").append(snapshot.totalDailyActivity).append(" 天")
            snapshot.dailyActivityDateRange?.let { append(" (").append(it).append(")") }
            append("\n")
            if (snapshot.sportTypeCounts.isNotEmpty()) {
                append("运动类型分布：")
                append(snapshot.sportTypeCounts.entries.joinToString(" · ") { "${it.key}: ${it.value}" })
                append("\n")
            }
            if (snapshot.anomalies.isNotEmpty()) {
                append("\n异常提示：\n")
                for (a in snapshot.anomalies) append("• ").append(a).append("\n")
            } else {
                append("单位与字段检查：未发现异常\n")
            }
            if (snapshot.dailyActivityItems.isNotEmpty()) {
                val slice = snapshot.dailyActivityItems.take(safeMax)
                append("\n最近每日活动（展示 ${slice.size}/${snapshot.totalDailyActivity} 天）：\n")
                for (item in slice) {
                    append("- ").append(item.title).append(" [").append(item.badge).append("]\n")
                    if (item.metricsLine.isNotBlank()) append("  ").append(item.metricsLine).append("\n")
                    if (item.extraLine.isNotBlank()) append("  ").append(item.extraLine).append("\n")
                }
            }
            if (snapshot.workoutItems.isNotEmpty()) {
                val slice = snapshot.workoutItems.take(safeMax)
                append("\n最近运动（展示 ${slice.size}/${snapshot.totalWorkouts} 条）：\n")
                for (item in slice) {
                    append("- ").append(item.title).append(" [").append(item.badge).append("]\n")
                    if (item.metricsLine.isNotBlank()) append("  ").append(item.metricsLine).append("\n")
                    if (item.extraLine.isNotBlank()) append("  ").append(item.extraLine).append("\n")
                }
            }
            if (snapshot.weightItems.isNotEmpty()) {
                val slice = snapshot.weightItems.take(safeMax)
                append("\n最近体重（展示 ${slice.size}/${snapshot.totalWeights} 条）：\n")
                for (item in slice) {
                    append("- ").append(item.title).append(" [").append(item.badge).append("]\n")
                    if (item.metricsLine.isNotBlank()) append("  ").append(item.metricsLine).append("\n")
                    if (item.extraLine.isNotBlank()) append("  ").append(item.extraLine).append("\n")
                }
            }
            append("\nJSON 样例：\n").append(snapshot.sampleBridgeJson)
        }.trim()
    }

    private fun detectAnomalies(
        weights: List<WeightRecord>,
        workouts: List<WorkoutRecord>
    ): List<String> {
        val list = ArrayList<String>()
        val zeroDur = workouts.count { it.durationMin == null || it.durationMin <= 0.0 }
        if (zeroDur > 0) list.add("有 $zeroDur 条运动缺少时长或时长为 0 分钟")

        val hugeDur = workouts.count { it.durationMin != null && it.durationMin > 600.0 }
        if (hugeDur > 0) list.add("有 $hugeDur 条运动时长超过 600 分钟（可能存在毫秒/秒单位偏差）")

        val hugeCal = workouts.count { it.caloriesKcal != null && it.caloriesKcal > 5000 }
        if (hugeCal > 0) list.add("有 $hugeCal 条运动热量超过 5000 kcal（可能存在卡/千卡单位偏差）")

        val customWorkouts = workouts.filter { it.sportType == "custom" }
        if (customWorkouts.isNotEmpty()) {
            val samples = customWorkouts.mapNotNull { it.sportName.ifBlank { null } }
                .distinct()
                .take(4)
            val suffix = if (samples.isNotEmpty()) "（例如：${samples.joinToString("、")}）" else ""
            list.add("有 ${customWorkouts.size} 条运动归类为 custom$suffix")
        }

        val oddWeights = weights.count {
            val kg = it.weightKg ?: return@count false
            kg < 20.0 || kg > 300.0
        }
        if (oddWeights > 0) list.add("有 $oddWeights 条体重数值超出 20~300 kg 常规范围")
        return list
    }

    private fun toDailyActivityItem(day: DailyActivityRecord): PreviewItem {
        val metrics = ArrayList<String>()
        day.steps?.let { metrics.add("步数 $it") }
        day.walkingAvgHeartRate?.let { if (it > 0) metrics.add("步行心率 $it bpm") }
        day.floors?.let { metrics.add("爬楼 $it 层") }

        val extras = ArrayList<String>()
        day.distanceMeters?.let { m ->
            if (m >= 1000L) {
                extras.add("步行距离 ${formatTwoDecimals(m / 1000.0)} km")
            } else {
                extras.add("步行距离 $m m")
            }
        }
        day.exerciseMinutes?.let { extras.add("锻炼 ${formatOneDecimal(it)} 分钟") }
        day.activeCaloriesKcal?.let { extras.add("活动消耗 ${formatOneDecimal(it)} kcal") }

        return PreviewItem(
            title = day.date,
            badge = day.steps?.let { "$it 步" } ?: "每日活动",
            metricsLine = metrics.joinToString(" · "),
            extraLine = extras.joinToString(" · ")
        )
    }

    private fun toWorkoutItem(wk: WorkoutRecord): PreviewItem {
        val timeStr = if (wk.startTimeMs > 0L) {
            val (_, date, time) = ExportFormatUtils.formatDateTime(wk.startTimeMs)
            "$date ${time.take(5)}"
        } else {
            wk.date
        }
        val name = wk.sportName.ifBlank { wk.sportType }
        val metrics = ArrayList<String>()
        wk.durationMin?.let { if (it > 0.0) metrics.add("${formatOneDecimal(it)} 分钟") }
        wk.distanceMeters?.let { m ->
            if (m >= 1000.0) {
                metrics.add("${formatTwoDecimals(m / 1000.0)} km")
            } else if (m > 0.0) {
                metrics.add("${m.toInt()} m")
            }
        }
        wk.caloriesKcal?.let { if (it > 0) metrics.add("$it kcal") }
        wk.strengthSetsCount?.let { if (it > 0) metrics.add("$it 组") }

        val extras = ArrayList<String>()
        val avgHr = wk.avgHeartRate?.takeIf { it > 0 }
        val maxHr = wk.maxHeartRate?.takeIf { it > 0 }
        when {
            avgHr != null && maxHr != null -> extras.add("心率 $avgHr / 最高 $maxHr bpm")
            avgHr != null -> extras.add("平均心率 $avgHr bpm")
            maxHr != null -> extras.add("最高心率 $maxHr bpm")
        }
        wk.vo2Max?.let { if (it > 0.0) extras.add("VO2max ${formatOneDecimal(it)}") }
        wk.totalSteps?.let { if (it > 0) extras.add("$it 步") }

        return PreviewItem(
            title = "$timeStr · $name",
            badge = wk.sportType.ifBlank { "custom" },
            metricsLine = metrics.joinToString(" · "),
            extraLine = extras.joinToString(" · ")
        )
    }

    private fun toWeightItem(w: WeightRecord): PreviewItem {
        val timePart = if (w.time.isNotBlank()) " ${w.time.take(5)}" else ""
        val weightStr = formatTwoDecimals(w.weightKg ?: 0.0)
        val metrics = ArrayList<String>()
        w.bodyFatPct?.let { if (it > 0.0) metrics.add("体脂 ${formatOneDecimal(it)}%") }
        w.muscleKg?.let { if (it > 0.0) metrics.add("肌肉 ${formatOneDecimal(it)} kg") }
        w.skeletalMusclePct?.let { if (it > 0.0) metrics.add("骨骼肌 ${formatOneDecimal(it)}%") }
        w.bmi?.let { if (it > 0.0) metrics.add("BMI ${formatOneDecimal(it)}") }

        val extras = ArrayList<String>()
        w.visceralFat?.let { if (it > 0.0) extras.add("内脏脂肪 ${formatOneDecimal(it)}") }
        w.moisturePct?.let { if (it > 0.0) extras.add("水分 ${formatOneDecimal(it)}%") }
        w.basalMetabolismKcal?.let { if (it > 0) extras.add("基础代谢 $it kcal") }
        w.heartRateBpm?.let { if (it > 0) extras.add("心率 $it bpm") }
        w.bodyScore?.let { if (it > 0) extras.add("评分 $it") }

        return PreviewItem(
            title = "${w.date}$timePart · $weightStr kg",
            badge = w.userName.ifBlank { "体重" },
            metricsLine = metrics.joinToString(" · "),
            extraLine = extras.joinToString(" · ")
        )
    }

    private fun buildDateRange(dates: List<String>): String? {
        val valid = dates.filter { it.isNotBlank() }
        if (valid.isEmpty()) return null
        val min = valid.minOrNull() ?: return null
        val max = valid.maxOrNull() ?: return null
        return if (min == max) min else "$min ~ $max"
    }

    private fun itemsToJsonArray(items: List<PreviewItem>): JSONArray {
        return JSONArray().apply {
            for (item in items) {
                put(JSONObject().apply {
                    put("title", item.title)
                    put("badge", item.badge)
                    put("metricsLine", item.metricsLine)
                    put("extraLine", item.extraLine)
                })
            }
        }
    }

    private fun jsonArrayToItems(arr: JSONArray?): List<PreviewItem> {
        if (arr == null) return emptyList()
        val list = ArrayList<PreviewItem>(arr.length())
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            list.add(
                PreviewItem(
                    title = obj.optString("title", ""),
                    badge = obj.optString("badge", ""),
                    metricsLine = obj.optString("metricsLine", ""),
                    extraLine = obj.optString("extraLine", "")
                )
            )
        }
        return list
    }

    private fun formatOneDecimal(value: Double): String = String.format(Locale.US, "%.1f", value)
    private fun formatTwoDecimals(value: Double): String = String.format(Locale.US, "%.2f", value)
}

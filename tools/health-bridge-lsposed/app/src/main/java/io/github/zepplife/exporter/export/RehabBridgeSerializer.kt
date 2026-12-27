package io.github.zepplife.exporter.export

import org.json.JSONArray
import org.json.JSONObject
import java.nio.charset.StandardCharsets
import java.util.Base64
import java.util.Locale

object RehabBridgeSerializer {
    const val SCHEMA = "rehab-health-bridge-v1"
    const val SOURCE_ZEPP = "zepp-life"
    const val SOURCE_HEYTAP = "heytap-health"
    const val DEFAULT_MAX_HASH_BYTES = 6000

    fun weightSourceId(sourceApp: String, record: WeightRecord): String {
        if (!record.externalId.isNullOrBlank()) {
            return if (sourceApp == SOURCE_HEYTAP) {
                "heytap:w:${record.externalId}"
            } else {
                "zepp:w:${record.externalId}"
            }
        }
        val weightKey = record.weightKg?.let { String.format(Locale.US, "%.2f", it) } ?: "0"
        val prefix = if (sourceApp == SOURCE_HEYTAP) "heytap:w" else "zepp:w"
        val userPart = if (record.userId.isNotBlank()) "${record.userId}:" else ""
        return "$prefix:$userPart${record.timestampMs}:$weightKey"
    }

    fun toBridgeJson(payload: BridgePayload, prettyPrint: Boolean = false): String {
        val root = JSONObject().apply {
            put("schema", SCHEMA)
            put("sourceApp", payload.sourceApp)
            put("appPackage", payload.appPackage)
            put("appVersion", payload.appVersion)
            put("exportedAt", payload.exportedAt)
            put("users", JSONArray().apply {
                for (u in payload.users) {
                    put(JSONObject().apply {
                        put("userId", u.userId)
                        put("name", u.name)
                        u.heightCm?.let { if (it > 0) put("heightCm", it) }
                        u.targetWeightKg?.let { if (it > 0) put("targetWeightKg", it) }
                    })
                }
            })
            put("weights", JSONArray().apply {
                for (w in payload.weights) {
                    if (w.weightKg == null || w.weightKg <= 0 || w.date.isBlank()) continue
                    put(weightToJson(payload.sourceApp, w))
                }
            })
            if (payload.dailyActivity.isNotEmpty()) put("dailyActivity", JSONArray().apply {
                for (day in payload.dailyActivity) put(dailyActivityToJson(day))
            })
            put("workouts", JSONArray().apply {
                for (wk in payload.workouts) {
                    if (wk.date.isBlank()) continue
                    put(workoutToJson(wk))
                }
            })
        }
        return if (prettyPrint) root.toString(2) else root.toString()
    }

    fun buildCompactHashPayload(
        sourceApp: String,
        weights: List<WeightRecord>,
        workouts: List<WorkoutRecord>,
        exportedAt: String = ExportFormatUtils.formatIsoNow(),
        maxBytes: Int = DEFAULT_MAX_HASH_BYTES,
        dailyActivity: List<DailyActivityRecord> = emptyList()
    ): String? {
        val validWeights = weights.filter { it.weightKg != null && it.weightKg > 0 && it.date.isNotBlank() }
            .sortedByDescending { it.timestampMs }
        val validWorkouts = workouts.filter { it.date.isNotBlank() }
            .sortedByDescending { it.startTimeMs }
        val validDaily = dailyActivity.sortedByDescending { it.date }
        if (validWeights.isEmpty() && validWorkouts.isEmpty() && validDaily.isEmpty()) return null

        val encoder = Base64.getUrlEncoder().withoutPadding()
        var wTake = validWeights.size.coerceAtMost(20)
        var eTake = validWorkouts.size.coerceAtMost(10)

        var dTake = validDaily.size.coerceAtMost(7)
        while (wTake > 0 || eTake > 0 || dTake > 0) {
            val payload = BridgePayload(
                sourceApp = sourceApp,
                appPackage = if (sourceApp == SOURCE_HEYTAP) "com.heytap.health" else "com.xiaomi.hm.health",
                appVersion = "",
                exportedAt = exportedAt,
                users = emptyList(),
                weights = validWeights.take(wTake),
                workouts = validWorkouts.take(eTake),
                dailyActivity = validDaily.take(dTake)
            )
            val encoded = encoder.encodeToString(toBridgeJson(payload, prettyPrint = false).toByteArray(StandardCharsets.UTF_8))
            if (encoded.length <= maxBytes) return encoded

            if (dTake > 1) {
                dTake = (dTake / 2).coerceAtLeast(1)
            } else if (eTake > 0) {
                eTake = if (eTake > 1) eTake / 2 else 0
            } else if (wTake > 1) {
                wTake = (wTake / 2).coerceAtLeast(1)
            } else {
                return null
            }
        }
        return null
    }

    fun buildRehabHashUri(rehabUrl: String, compactPayload: String): String {
        val base = rehabUrl.trim().trimEnd('/').ifBlank { "https://kettly1260.github.io/rehab" }
        val page = if (base.endsWith(".html", ignoreCase = true)) base else "$base/index.html"
        return "$page?shortcut=records#bridge=$compactPayload"
    }

    private fun weightToJson(sourceApp: String, w: WeightRecord): JSONObject {
        val bodyComp = JSONObject().apply {
            w.bodyFatPct?.let { if (it > 0) put("bodyFatPct", it) }
            w.muscleKg?.let { if (it > 0) put("muscleKg", it) }
            w.skeletalMusclePct?.let { if (it > 0) put("skeletalMusclePct", it) }
            w.subcutaneousFatPct?.let { if (it > 0) put("subcutaneousFatPct", it) }
            w.visceralFat?.let { if (it > 0) put("visceralFat", it) }
            w.moisturePct?.let { if (it > 0) put("moisturePct", it) }
            w.boneMassKg?.let { if (it > 0) put("boneMassKg", it) }
            w.basalMetabolismKcal?.let { if (it > 0) put("bmr", it) }
            w.heartRateBpm?.let { if (it > 0) put("heartRate", it) }
            w.bodyScore?.let { if (it > 0) put("score", it) }
            w.impedance?.let { if (it > 0) put("impedance", it) }
        }
        return JSONObject().apply {
            put("sourceId", weightSourceId(sourceApp, w))
            put("date", w.date)
            if (w.time.isNotBlank()) put("time", w.time)
            if (w.timestampMs > 0) put("measuredAt", w.timestampMs)
            put("weightKg", w.weightKg)
            w.bmi?.let { if (it > 0) put("bmi", it) }
            w.heightCm?.let { if (it > 0) put("heightCm", it) }
            if (w.userId.isNotBlank()) put("userId", w.userId)
            if (w.userName.isNotBlank()) put("userName", w.userName)
            if (bodyComp.length() > 0) put("bodyComposition", bodyComp)
        }
    }

    private fun dailyActivityToJson(day: DailyActivityRecord) = JSONObject().apply {
        put("date", day.date)
        put("sourceId", day.sourceId)
        day.steps?.let { if (it >= 0) put("steps", it) }
        day.walkingAvgHeartRate?.let { if (it > 0) put("walkingAvgHeartRate", it) }
        day.floors?.let { if (it >= 0) put("floors", it) }
        day.distanceMeters?.let { if (it >= 0) put("distanceMeters", it) }
        day.exerciseMinutes?.let { if (it.isFinite() && it >= 0) put("exerciseMinutes", it) }
        day.activeCaloriesKcal?.let { if (it.isFinite() && it >= 0) put("activeCaloriesKcal", it) }
    }

    private fun workoutToJson(wk: WorkoutRecord): JSONObject {
        return JSONObject().apply {
            put("sourceId", wk.sourceId)
            put("date", wk.date)
            if (wk.startTimeMs > 0) put("startTimeMs", wk.startTimeMs)
            if (wk.endTimeMs > 0) put("endTimeMs", wk.endTimeMs)
            wk.durationMin?.let { if (it >= 0) put("durationMin", it) }
            wk.caloriesKcal?.let { if (it >= 0) put("caloriesKcal", it) }
            wk.distanceMeters?.let { if (it >= 0) put("distanceMeters", it) }
            put("sportType", wk.sportType)
            put("sportName", wk.sportName)
            wk.avgHeartRate?.let { if (it > 0) put("avgHeartRate", it) }
            wk.maxHeartRate?.let { if (it > 0) put("maxHeartRate", it) }
            wk.vo2Max?.let { if (it > 0) put("vo2Max", it) }
            wk.totalSteps?.let { if (it > 0) put("totalSteps", it) }
            wk.strengthSetsCount?.let { if (it > 0) put("strengthSetsCount", it) }
        }
    }
}

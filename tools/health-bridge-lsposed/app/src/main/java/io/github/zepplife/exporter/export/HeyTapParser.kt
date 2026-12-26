package io.github.zepplife.exporter.export

import org.json.JSONObject

data class HeyTapBodyComposition(
    val bodyFatPct: Double? = null,
    val muscleKg: Double? = null,
    val skeletalMusclePct: Double? = null,
    val subcutaneousFatPct: Double? = null,
    val visceralFat: Double? = null,
    val moisturePct: Double? = null,
    val boneMassKg: Double? = null,
    val basalMetabolismKcal: Int? = null,
    val heartRateBpm: Int? = null,
    val bodyScore: Int? = null,
    val heightCm: Int? = null,
    val impedance: Int? = null
)

object HeyTapParser {

    fun parseDoubleFlexible(raw: Any?): Double? {
        return when (raw) {
            null -> null
            is Number -> raw.toDouble().takeIf { !it.isNaN() && !it.isInfinite() }
            is String -> raw.trim().replace(",", "").toDoubleOrNull()?.takeIf { !it.isNaN() && !it.isInfinite() }
            else -> raw.toString().trim().toDoubleOrNull()?.takeIf { !it.isNaN() && !it.isInfinite() }
        }
    }

    fun parseIntFlexible(raw: Any?): Int? {
        val d = parseDoubleFlexible(raw) ?: return null
        return d.toInt()
    }

    fun normalizeWeightKg(raw: Any?): Double? {
        val v = parseDoubleFlexible(raw) ?: return null
        if (v <= 0.0) return null
        return if (v > 300.0 && v < 300_000.0) v / 1000.0 else v
    }

    fun normalizeHeyTapDate(raw: Long, fallbackTsMs: Long = 0L): String {
        if (raw in 19700101L..29991231L) {
            val s = raw.toString()
            return "${s.substring(0, 4)}-${s.substring(4, 6)}-${s.substring(6, 8)}"
        }
        if (raw > 0L) {
            val ms = ExportFormatUtils.normalizeTimestampMs(raw)
            val d = ExportFormatUtils.formatDateTime(ms).second
            if (d.isNotBlank()) return d
        }
        if (fallbackTsMs > 0L) {
            return ExportFormatUtils.formatDateTime(ExportFormatUtils.normalizeTimestampMs(fallbackTsMs)).second
        }
        return ""
    }

    fun normalizeScaledPercent(raw: Int?): Double? {
        if (raw == null || raw <= 0) return null
        return when {
            raw <= 100 -> raw.toDouble()
            raw <= 1000 -> raw / 10.0
            raw <= 10000 -> raw / 100.0
            else -> null
        }
    }

    fun normalizeTempCelsius(raw: Int?): Double? {
        if (raw == null || raw <= 0) return null
        return when {
            raw in 30..45 -> raw.toDouble()
            raw in 300..450 -> raw / 10.0
            raw in 3000..4500 -> raw / 100.0
            else -> null
        }
    }

    fun normalizeCaloriesKcal(raw: Long?): Int? {
        if (raw == null || raw <= 0L) return null
        return if (raw > 5_000L) (raw / 1000L).toInt() else raw.toInt()
    }

    fun normalizeDurationMin(raw: Long?, elapsedMs: Long = 0L): Double? {
        if (raw == null || raw <= 0L) return null
        if (elapsedMs > 0L) {
            val elapsedMin = elapsedMs / 60000.0
            if (elapsedMin in 0.2..1440.0) {
                val asMs = raw / 60000.0
                val asSec = raw / 60.0
                val msDiff = kotlin.math.abs(asMs - elapsedMin)
                val secDiff = kotlin.math.abs(asSec - elapsedMin)
                val msOk = asMs <= elapsedMin * 1.5 + 2.0
                val secOk = asSec <= elapsedMin * 1.5 + 2.0
                return when {
                    msOk && msDiff <= secDiff -> asMs
                    secOk -> asSec
                    else -> elapsedMin
                }
            }
        }
        return if (raw > 36_000L) raw / 60000.0 else raw / 60.0
    }

    fun normalizeSleepMin(raw: Long?): Int? {
        if (raw == null || raw <= 0L) return null
        return when {
            raw > 100_000L -> (raw / 60000L).toInt()
            raw > 1440L -> (raw / 60L).toInt()
            else -> raw.toInt()
        }
    }

    fun parseBodyFatMetadata(metadataJson: String?, resistanceRaw: String? = null): HeyTapBodyComposition {
        val impedanceFromCol = parseIntFlexible(resistanceRaw)
        if (metadataJson.isNullOrBlank()) {
            return HeyTapBodyComposition(impedance = impedanceFromCol)
        }
        return try {
            val root = JSONObject(metadataJson.trim())
            HeyTapBodyComposition(
                bodyFatPct = pickDouble(root, "bodyFatRate", "fatRate", "body_fat", "bodyFat", "bodyFatPct", "fat"),
                muscleKg = pickDouble(root, "muscleMass", "muscle", "muscle_mass", "muscleKg"),
                skeletalMusclePct = pickDouble(root, "skeletalMuscleRate", "skeletalMuscle", "skeletal_muscle"),
                subcutaneousFatPct = pickDouble(root, "subcutaneousFatRate", "subcutaneousFat", "subcutaneous_fat"),
                visceralFat = pickDouble(root, "visceralFat", "visceralFatGrade", "visceral_fat", "visceralFatLevel"),
                moisturePct = pickDouble(root, "waterRate", "moisture", "bodyWaterRate", "water"),
                boneMassKg = pickDouble(root, "boneMass", "bone", "bone_mass", "boneMassKg"),
                basalMetabolismKcal = pickInt(root, "basalMetabolism", "bmr", "basal_metabolism", "metabolism"),
                heartRateBpm = pickInt(root, "heartRate", "heart_rate", "hr"),
                bodyScore = pickInt(root, "bodyScore", "score", "body_score"),
                heightCm = pickInt(root, "height", "heightCm", "height_cm"),
                impedance = impedanceFromCol ?: pickInt(root, "impedance", "resistance")
            )
        } catch (_: Exception) {
            HeyTapBodyComposition(impedance = impedanceFromCol)
        }
    }

    private fun pickDouble(root: JSONObject, vararg keys: String): Double? {
        for (k in keys) {
            if (root.has(k) && !root.isNull(k)) {
                val parsed = parseDoubleFlexible(root.opt(k))
                if (parsed != null && parsed > 0.0) return parsed
            }
        }
        val nested = root.optJSONObject("data") ?: root.optJSONObject("detail") ?: return null
        for (k in keys) {
            if (nested.has(k) && !nested.isNull(k)) {
                val parsed = parseDoubleFlexible(nested.opt(k))
                if (parsed != null && parsed > 0.0) return parsed
            }
        }
        return null
    }

    private fun pickInt(root: JSONObject, vararg keys: String): Int? = pickDouble(root, *keys)?.toInt()

    fun mapHeyTapSportMode(sportMode: Int, sportNameHint: String? = null): Pair<String, String> {
        val hint = sportNameHint?.trim().orEmpty()
        if (hint.isNotEmpty()) {
            val h = hint.lowercase()
            val inferred = when {
                "跑" in hint || "run" in h -> "run"
                "走" in hint || "步" in hint || "walk" in h -> "walk"
                "骑" in hint || "单车" in hint || "cycl" in h || "bike" in h -> "cycling"
                "泳" in hint || "swim" in h -> "swim"
                "椭圆" in hint || "elliptical" in h -> "elliptical"
                "划船" in hint || "row" in h -> "rowing"
                "力量" in hint || "器械" in hint || "举重" in hint || "哑铃" in hint || "健身" in hint || "strength" in h || "weight" in h -> "strength"
                "瑜伽" in hint || "拉伸" in hint || "普拉提" in hint || "yoga" in h || "stretch" in h -> "stretch"
                else -> codeToSportType(sportMode)
            }
            return inferred to hint
        }
        return codeToSportType(sportMode) to codeToSportName(sportMode)
    }

    private fun codeToSportType(sportMode: Int): String = when (sportMode) {
        1, 2, 1001, 1002, 1003 -> "run"
        3, 1004 -> "walk"
        4, 5, 1005, 1006 -> "cycling"
        6, 1007 -> "swim"
        9, 1010 -> "elliptical"
        10, 1011 -> "rowing"
        11, 1012 -> "stretch"
        12, 1013 -> "strength"
        else -> "custom"
    }

    private fun codeToSportName(sportMode: Int): String = when (sportMode) {
        1, 1001, 1002 -> "户外跑"
        2, 1003 -> "室内跑"
        3, 1004 -> "健走"
        4, 1005 -> "户外骑行"
        5, 1006 -> "室内骑行"
        6, 1007 -> "游泳"
        7, 1008 -> "登山"
        8, 1009 -> "徒步"
        9, 1010 -> "椭圆机"
        10, 1011 -> "划船机"
        11, 1012 -> "瑜伽"
        12, 1013 -> "力量训练"
        13, 1014 -> "跳绳"
        else -> "运动($sportMode)"
    }
}

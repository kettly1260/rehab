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

    /**
     * Normalizes HeyTap weight values: if clearly stored in grams (> 300), convert to kg.
     */
    fun normalizeWeightKg(raw: Any?): Double? {
        val v = parseDoubleFlexible(raw) ?: return null
        if (v <= 0.0) return null
        return if (v > 300.0 && v < 300_000.0) v / 1000.0 else v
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

    private fun pickInt(root: JSONObject, vararg keys: String): Int? {
        return pickDouble(root, *keys)?.toInt()
    }

    /**
     * Maps HeyTap Health sport_mode integers to normalized Rehab sportType + Chinese label.
     */
    fun mapHeyTapSportMode(sportMode: Int): Pair<String, String> = when (sportMode) {
        1, 1001, 1002 -> "run" to "跑步"
        2, 1003 -> "run" to "室内跑"
        3, 1004 -> "walk" to "健走"
        4, 1005 -> "cycle" to "骑行"
        5, 1006 -> "cycle" to "室内骑行"
        6, 1007 -> "swim" to "游泳"
        7, 1008 -> "hike" to "登山"
        8, 1009 -> "hike" to "徒步"
        9, 1010 -> "elliptical" to "椭圆机"
        10, 1011 -> "row" to "划船机"
        11, 1012 -> "yoga" to "瑜伽"
        12, 1013 -> "strength" to "力量训练"
        13, 1014 -> "jump_rope" to "跳绳"
        else -> "other" to "运动($sportMode)"
    }
}

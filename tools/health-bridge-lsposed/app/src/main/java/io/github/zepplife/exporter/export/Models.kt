package io.github.zepplife.exporter.export

data class UserProfile(
    val userId: String,
    val name: String,
    val birthday: String?,
    val gender: Int?,
    val heightCm: Int?,
    val weightKg: Double?,
    val targetWeightKg: Double?,
    val city: String?,
    val createTime: String?,
    val lastLoginTime: String?,
    val dbSource: String
)

data class WeightRecord(
    val timestampRaw: Long,
    val timestampMs: Long,
    val datetime: String,
    val date: String,
    val time: String,
    val weightKg: Double?,
    val weightJin: Double?,
    val bmi: Double?,
    val bodyFatPct: Double?,
    val muscleKg: Double?,
    val skeletalMusclePct: Double?,
    val subcutaneousFatPct: Double?,
    val visceralFat: Double?,
    val moisturePct: Double?,
    val boneMassKg: Double?,
    val basalMetabolismKcal: Int?,
    val heartRateBpm: Int?,
    val bodyScore: Int?,
    val bodyShapeType: Int?,
    val heightCm: Int?,
    val impedance: Int?,
    val userId: String,
    val userName: String,
    val source: Int?,
    val type: Int?,
    val deviceId: String?,
    val dbSource: String,
    val externalId: String? = null
)

data class WorkoutRecord(
    val sourceId: String,
    val date: String,
    val startTimeMs: Long,
    val endTimeMs: Long,
    val durationMin: Double?,
    val caloriesKcal: Int?,
    val distanceMeters: Double?,
    val sportType: String,
    val sportName: String,
    val avgHeartRate: Int? = null,
    val maxHeartRate: Int? = null,
    val vo2Max: Double? = null,
    val totalSteps: Int? = null,
    val strengthSetsCount: Int? = null,
    val dbSource: String = ""
)

/** Calendar-day device totals, not derived from individual workouts. */
data class DailyActivityRecord(
    val date: String,
    val sourceId: String,
    val steps: Long? = null,
    val walkingAvgHeartRate: Int? = null,
    val floors: Long? = null,
    val distanceMeters: Long? = null,
    val exerciseMinutes: Double? = null,
    val activeCaloriesKcal: Double? = null
)

data class BridgePayload(
    val sourceApp: String,
    val appPackage: String,
    val appVersion: String,
    val exportedAt: String,
    val users: List<UserProfile>,
    val weights: List<WeightRecord>,
    val workouts: List<WorkoutRecord>,
    val dailyActivity: List<DailyActivityRecord> = emptyList()
)

data class DbSummary(
    val fileName: String,
    val sizeBytes: Long,
    val tableRowCounts: Map<String, Long>,
    val weightCount: Long,
    val earliestWeightDate: String?,
    val latestWeightDate: String?
)

data class ExportFileResult(
    val fileName: String,
    val displayPath: String,
    val uriString: String?,
    val mimeType: String,
    val sizeBytes: Long,
    val recordCount: Int,
    val dateRange: String?,
    val summary: String
)

object WeightRecordProcessor {
    fun deduplicateAndSort(records: List<WeightRecord>): List<WeightRecord> {
        val seen = HashSet<String>(records.size)
        val sorted = records.sortedWith(
            compareBy<WeightRecord>({ it.timestampMs }, { it.userId }, { it.weightKg ?: 0.0 })
        )
        val result = ArrayList<WeightRecord>(sorted.size)
        for (rec in sorted) {
            val weightKey = rec.weightKg?.let { String.format(java.util.Locale.US, "%.3f", it) } ?: "null"
            val key = if (!rec.externalId.isNullOrBlank()) {
                "ext|${rec.externalId}"
            } else {
                "${rec.userId}|${rec.timestampMs}|$weightKey"
            }
            if (seen.add(key)) {
                result.add(rec)
            }
        }
        return result
    }
}

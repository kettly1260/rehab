package io.github.zepplife.exporter.export

import org.json.JSONObject
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Locale
import kotlin.math.round

object DailyActivityParser {
    // The existing DATE_DATA CSV importer maps SUMMARY.stp.ttl to steps and
    // SUMMARY.stp.wk to walking distance in metres. No other daily metric is
    // inferred from workouts, sleep, or unverified vendor columns.
    fun fromZepp(rawDate: String?, rawSummary: String?): DailyActivityRecord? {
        val day = calendarDate(rawDate) ?: return null
        val summary = ExportFormatUtils.parseDateDataSummary(rawSummary)
        val steps = summary.steps?.takeIf { it >= 0 }
        val distance = summary.walkDistanceMeters?.takeIf { it >= 0 }
        if (steps == null && distance == null) return null
        return DailyActivityRecord(day, "zepp:d:$day", steps = steps, distanceMeters = distance)
    }

    /**
     * Parses HeyTap daily walking-average heart rate from DBHeartRateDataStatTable.
     * Prefer the direct `walk_avg_hr` column; fall back to `metadata.walkAvgHR`
     * (matching StepDetailRepository in classes15.dex). Zero / missing is omitted.
     */
    fun parseHeyTapWalkAvgHr(walkAvgHrCol: Int?, metadataJson: String?): Int? {
        walkAvgHrCol?.takeIf { it in 30..250 }?.let { return it }
        if (metadataJson.isNullOrBlank()) return null
        return try {
            val obj = JSONObject(metadataJson.trim())
            if (obj.has("walkAvgHR") && !obj.isNull("walkAvgHR")) {
                obj.optInt("walkAvgHR", 0).takeIf { it in 30..250 }
            } else {
                null
            }
        } catch (_: Throwable) {
            null
        }
    }

    /**
     * Verified HeyTap Health v6.10.15 daily activity mapping from DBSportDataStat
     * (sport_mode BETWEEN -3 AND -2) joined with DBHeartRateDataStatTable:
     * - total_steps -> steps (count, explicit 0 retained)
     * - total_distance -> distanceMeters (meters, explicit 0 retained)
     * - total_altitude_offset -> floors (0.1m units / 30 = 3m/floor, explicit 0 retained)
     * - total_workout_minutes -> exerciseMinutes (minutes, explicit 0 retained)
     * - total_calories -> activeCaloriesKcal (small cal / 1000.0, explicit 0 retained)
     * - walk_avg_hr / metadata.walkAvgHR -> walkingAvgHeartRate (bpm, 0 omitted)
     */
    fun fromHeyTap(
        rawDate: Long?,
        totalSteps: Long?,
        totalDistanceMeters: Long?,
        totalCaloriesSmall: Long?,
        totalAltitudeOffsetDm: Long?,
        totalWorkoutMinutes: Long?,
        walkingAvgHeartRate: Int? = null
    ): DailyActivityRecord? {
        val day = calendarDate(rawDate?.toString()) ?: return null
        val steps = totalSteps?.takeIf { it in 0L..200_000L }
        val distanceMeters = totalDistanceMeters?.takeIf { it in 0L..300_000L }
        val floors = totalAltitudeOffsetDm?.takeIf { it >= 0L }?.let { it / 30L }?.takeIf { it in 0L..2_000L }
        val exerciseMinutes = totalWorkoutMinutes?.takeIf { it in 0L..1_440L }?.toDouble()
        val activeCaloriesKcal = totalCaloriesSmall?.takeIf { it >= 0L }
            ?.let { round((it / 1000.0) * 10.0) / 10.0 }
            ?.takeIf { it in 0.0..20_000.0 }
        val walkHr = walkingAvgHeartRate?.takeIf { it in 30..250 }
        if (
            steps == null &&
            walkHr == null &&
            floors == null &&
            distanceMeters == null &&
            exerciseMinutes == null &&
            activeCaloriesKcal == null
        ) {
            return null
        }
        return DailyActivityRecord(
            date = day,
            sourceId = "heytap:d:$day",
            steps = steps,
            walkingAvgHeartRate = walkHr,
            floors = floors,
            distanceMeters = distanceMeters,
            exerciseMinutes = exerciseMinutes,
            activeCaloriesKcal = activeCaloriesKcal
        )
    }

    private fun calendarDate(raw: String?): String? {
        val date = raw?.trim() ?: return null
        val iso = when {
            date.matches(Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}")) -> date
            date.matches(Regex("[0-9]{8}")) ->
                "${date.substring(0, 4)}-${date.substring(4, 6)}-${date.substring(6, 8)}"
            else -> return null
        }
        val parser = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { isLenient = false }
        return try {
            val parsed = parser.parse(iso) ?: return null
            iso.takeIf { parser.format(parsed) == iso && iso.substring(0, 4).toInt() >= 1970 }
        } catch (_: Exception) { null }
    }

    // Multiple device/account rows are not necessarily additive. Only export
    // unambiguous identical snapshots or a single source row for a date.
    fun unambiguousDays(rows: List<DailyActivityRecord>): List<DailyActivityRecord> =
        rows.groupBy { it.sourceId }.values.mapNotNull { day ->
            day.distinct().singleOrNull()
        }.sortedBy { it.date }

    fun watermarkSignature(rows: List<DailyActivityRecord>): String {
        val canonical = unambiguousDays(rows).joinToString("\n")
        return MessageDigest.getInstance("SHA-256")
            .digest(canonical.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it.toInt() and 0xff) }
    }
}

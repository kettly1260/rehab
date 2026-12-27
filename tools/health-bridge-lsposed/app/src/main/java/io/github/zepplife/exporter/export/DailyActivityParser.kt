package io.github.zepplife.exporter.export

import java.text.SimpleDateFormat
import java.util.Locale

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
}

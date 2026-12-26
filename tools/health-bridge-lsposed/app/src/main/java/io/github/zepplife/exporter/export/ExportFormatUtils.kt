package io.github.zepplife.exporter.export

import org.json.JSONObject
import java.nio.charset.StandardCharsets
import java.text.DecimalFormat
import java.text.DecimalFormatSymbols
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlin.math.abs

data class DailySummaryFields(
    val steps: Long? = null,
    val distanceMeters: Long? = null,
    val caloriesKcal: Long? = null,
    val runDistanceMeters: Long? = null,
    val walkDistanceMeters: Long? = null,
    val deepSleepMinutes: Long? = null,
    val lightSleepMinutes: Long? = null,
    val remSleepMinutes: Long? = null,
    val wakeSleepMinutes: Long? = null,
    val sleepStartRaw: Long? = null,
    val sleepEndRaw: Long? = null,
    val decodedSummary: String = ""
)

object ExportFormatUtils {
    const val UTF8_BOM = "\uFEFF"

    private val TWO_DECIMAL = ThreadLocal.withInitial {
        DecimalFormat("0.##", DecimalFormatSymbols.getInstance(Locale.US))
    }

    /**
     * Converts second- or millisecond-based Unix timestamps to milliseconds.
     */
    fun normalizeTimestampMs(raw: Long): Long {
        if (raw <= 0L) return 0L
        return if (raw < 10_000_000_000L) raw * 1000L else raw
    }

    /**
     * Resolves Zepp Life TIME_ZONE column values which vary across tables/versions:
     * - seconds offset (e.g. 28800 for UTC+8)
     * - quarter-hour units (e.g. 32 for UTC+8 in some Mi Band records)
     * - minutes offset (e.g. 480 for UTC+8)
     * - hours offset (e.g. 8 for UTC+8)
     */
    fun resolveTimeZone(tzOffsetRaw: Int?): TimeZone {
        if (tzOffsetRaw == null) return TimeZone.getDefault()
        val absVal = abs(tzOffsetRaw)
        val offsetMs = when {
            tzOffsetRaw == 0 -> 0
            // Seconds: typical range +/- 50400 (14h)
            absVal >= 1800 && absVal <= 64800 -> tzOffsetRaw * 1000
            // Minutes: e.g. 480 for UTC+8
            absVal in 60..840 -> tzOffsetRaw * 60_000
            // Quarter-hours: e.g. 32 for UTC+8 (range +/- 56)
            absVal in 15..56 -> tzOffsetRaw * 15 * 60_000
            // Hours: e.g. -12..14
            absVal <= 14 -> tzOffsetRaw * 3_600_000
            else -> return TimeZone.getDefault()
        }
        val sign = if (offsetMs >= 0) "+" else "-"
        val totalMinutes = abs(offsetMs) / 60_000
        val hours = totalMinutes / 60
        val minutes = totalMinutes % 60
        val gmtId = String.format(Locale.US, "GMT%s%02d:%02d", sign, hours, minutes)
        return TimeZone.getTimeZone(gmtId)
    }

    fun formatDateTime(epochMs: Long, tzOffsetRaw: Int? = null): Triple<String, String, String> {
        if (epochMs <= 0L) return Triple("", "", "")
        val tz = resolveTimeZone(tzOffsetRaw)
        val sdf = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US)
        sdf.timeZone = tz
        val full = sdf.format(Date(epochMs))
        return Triple(full, full.substring(0, 10), full.substring(11, 19))
    }

    fun formatFileTimestamp(epochMs: Long = System.currentTimeMillis()): String {
        val sdf = SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US)
        sdf.timeZone = TimeZone.getDefault()
        return sdf.format(Date(epochMs))
    }

    fun formatIsoNow(): String {
        val sdf = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX", Locale.US)
        sdf.timeZone = TimeZone.getDefault()
        return try {
            sdf.format(Date())
        } catch (_: IllegalArgumentException) {
            val fallback = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssZ", Locale.US)
            fallback.timeZone = TimeZone.getDefault()
            fallback.format(Date())
        }
    }

    fun formatNumber(value: Double?): String {
        if (value == null || value.isNaN() || value.isInfinite()) return ""
        return TWO_DECIMAL.get()?.format(value) ?: value.toString()
    }

    fun formatBytes(bytes: Long): String {
        if (bytes < 1024) return "$bytes B"
        val kb = bytes / 1024.0
        if (kb < 1024) return String.format(Locale.US, "%.1f KB", kb)
        val mb = kb / 1024.0
        return String.format(Locale.US, "%.2f MB", mb)
    }

    fun csvEscape(value: String?): String {
        if (value == null) return ""
        val needsQuote = value.indexOf(',') >= 0 ||
            value.indexOf('"') >= 0 ||
            value.indexOf('\n') >= 0 ||
            value.indexOf('\r') >= 0
        if (!needsQuote) return value
        return "\"" + value.replace("\"", "\"\"") + "\""
    }

    fun toCsvRow(values: List<String?>): String = values.joinToString(",") { csvEscape(it) }

    fun parseDateDataSummary(summaryRaw: String?): DailySummaryFields {
        if (summaryRaw.isNullOrBlank()) return DailySummaryFields()
        val trimmed = summaryRaw.trim()
        val jsonText = when {
            trimmed.startsWith("{") -> trimmed
            else -> tryDecodeBase64Json(trimmed) ?: trimmed
        }
        if (!jsonText.startsWith("{")) {
            return DailySummaryFields(decodedSummary = jsonText)
        }
        return try {
            val root = JSONObject(jsonText)
            val stp = root.optJSONObject("stp")
            val slp = root.optJSONObject("slp")
            DailySummaryFields(
                steps = stp.optLongOrNull("ttl"),
                distanceMeters = stp.optLongOrNull("dis"),
                caloriesKcal = stp.optLongOrNull("cal"),
                runDistanceMeters = stp.optLongOrNull("rn"),
                walkDistanceMeters = stp.optLongOrNull("wk"),
                deepSleepMinutes = slp.optLongOrNull("dp"),
                lightSleepMinutes = slp.optLongOrNull("lt"),
                remSleepMinutes = slp.optLongOrNull("rem"),
                wakeSleepMinutes = slp.optLongOrNull("wk"),
                sleepStartRaw = slp.optLongOrNull("st"),
                sleepEndRaw = slp.optLongOrNull("ed"),
                decodedSummary = jsonText
            )
        } catch (_: Exception) {
            DailySummaryFields(decodedSummary = jsonText)
        }
    }

    private fun JSONObject?.optLongOrNull(key: String): Long? {
        if (this == null || !has(key) || isNull(key)) return null
        return try {
            getLong(key)
        } catch (_: Exception) {
            optString(key).toLongOrNull()
        }
    }

    /**
     * Pure-Kotlin Base64 decoder (works on Android API 24+ and JVM tests alike).
     */
    fun decodeBase64OrNull(input: String): ByteArray? {
        val clean = buildString(input.length) {
            for (c in input) {
                if (c != '\n' && c != '\r' && c != ' ' && c != '\t') append(c)
            }
        }
        if (clean.isEmpty() || clean.length % 4 != 0) return null
        val out = ByteArray((clean.length / 4) * 3)
        var outLen = 0
        var i = 0
        while (i < clean.length) {
            val c0 = b64Val(clean[i])
            val c1 = b64Val(clean[i + 1])
            val c2 = if (clean[i + 2] == '=') -2 else b64Val(clean[i + 2])
            val c3 = if (clean[i + 3] == '=') -2 else b64Val(clean[i + 3])
            if (c0 < 0 || c1 < 0 || c2 == -1 || c3 == -1) return null
            val triple = (c0 shl 18) or (c1 shl 12) or
                ((if (c2 == -2) 0 else c2) shl 6) or
                (if (c3 == -2) 0 else c3)
            out[outLen++] = ((triple shr 16) and 0xFF).toByte()
            if (c2 != -2) out[outLen++] = ((triple shr 8) and 0xFF).toByte()
            if (c3 != -2) out[outLen++] = (triple and 0xFF).toByte()
            i += 4
        }
        return out.copyOf(outLen)
    }

    private fun b64Val(c: Char): Int = when (c) {
        in 'A'..'Z' -> c - 'A'
        in 'a'..'z' -> c - 'a' + 26
        in '0'..'9' -> c - '0' + 52
        '+', '-' -> 62
        '/', '_' -> 63
        else -> -1
    }

    private fun tryDecodeBase64Json(raw: String): String? {
        val bytes = decodeBase64OrNull(raw) ?: return null
        val decoded = String(bytes, StandardCharsets.UTF_8).trim()
        return if (decoded.startsWith("{")) decoded else null
    }

    fun sportTypeName(type: Int): String = when (type) {
        1 -> "户外跑"
        6 -> "健走"
        7 -> "越野跑"
        8 -> "室内跑"
        9 -> "户外骑行"
        10 -> "室内骑行"
        11 -> "椭圆机"
        12 -> "自由训练"
        13 -> "登山"
        14 -> "泳池游泳"
        15 -> "公开水域游泳"
        16 -> "自由训练"
        17 -> "跳绳"
        23 -> "瑜伽"
        24 -> "划船机"
        60 -> "户外徒步"
        else -> "运动($type)"
    }
}

package io.github.zepplife.exporter.config

import org.json.JSONObject

enum class AutoSyncMode(val wireValue: String, val label: String) {
    OFF("off", "仅手动"),
    LOCAL_NOTIFY("local-notify", "纯本地通知直达"),
    CLOUD_INBOX("cloud-inbox", "云端收件箱全自动");

    companion object {
        fun fromWire(value: String?): AutoSyncMode {
            return entries.firstOrNull { it.wireValue.equals(value?.trim(), ignoreCase = true) }
                ?: LOCAL_NOTIFY
        }
    }
}

enum class CloudMode(val wireValue: String, val label: String) {
    NONE("none", "未配置"),
    WEBDAV("webdav", "WebDAV"),
    S3("s3", "S3 对象存储");

    companion object {
        fun fromWire(value: String?): CloudMode {
            return entries.firstOrNull { it.wireValue.equals(value?.trim(), ignoreCase = true) }
                ?: NONE
        }
    }
}

enum class SyncFrequency(val wireValue: String, val label: String, val minIntervalMs: Long) {
    ON_CHANGE("on-change", "数据变动自动传", 0L),
    TWICE_DAILY("twice-daily", "每日 2 次（≥12h）", 12 * 3600_000L),
    ONCE_DAILY("once-daily", "每日 1 次（≥24h）", 24 * 3600_000L);

    companion object {
        fun fromWire(value: String?): SyncFrequency {
            return entries.firstOrNull { it.wireValue.equals(value?.trim(), ignoreCase = true) }
                ?: ON_CHANGE
        }
    }
}

data class BridgeConfig(
    val autoSyncMode: AutoSyncMode = AutoSyncMode.LOCAL_NOTIFY,
    val syncFrequency: SyncFrequency = SyncFrequency.ON_CHANGE,
    val rehabUrl: String = DEFAULT_REHAB_URL,
    val includeWorkouts: Boolean = true,
    val cloudNotify: Boolean = true,
    val fallbackNotify: Boolean = true,
    val cloudMode: CloudMode = CloudMode.NONE,
    val davUrl: String = "",
    val davUser: String = "",
    val davPass: String = "",
    val davPath: String = "",
    val s3Endpoint: String = "",
    val s3Region: String = "",
    val s3Bucket: String = "",
    val s3Key: String = "",
    val s3Secret: String = ""
) {
    fun hasValidCloudConfig(): Boolean {
        return when (cloudMode) {
            CloudMode.WEBDAV -> davUrl.isNotBlank()
            CloudMode.S3 -> s3Endpoint.isNotBlank() &&
                s3Region.isNotBlank() &&
                s3Bucket.isNotBlank() &&
                s3Key.isNotBlank() &&
                s3Secret.isNotBlank()
            CloudMode.NONE -> false
        }
    }

    fun toJson(): String {
        return JSONObject().apply {
            put("autoSyncMode", autoSyncMode.wireValue)
            put("syncFrequency", syncFrequency.wireValue)
            put("rehabUrl", rehabUrl.trim().trimEnd('/').ifBlank { DEFAULT_REHAB_URL })
            put("includeWorkouts", includeWorkouts)
            put("cloudNotify", cloudNotify)
            put("fallbackNotify", fallbackNotify)
            put("cloudMode", cloudMode.wireValue)
            put("davUrl", davUrl.trim())
            put("davUser", davUser.trim())
            put("davPass", davPass)
            put("davPath", davPath.trim())
            put("s3Endpoint", s3Endpoint.trim())
            put("s3Region", s3Region.trim())
            put("s3Bucket", s3Bucket.trim())
            put("s3Key", s3Key.trim())
            put("s3Secret", s3Secret)
        }.toString()
    }

    companion object {
        const val DEFAULT_REHAB_URL = "https://kettly1260.github.io/rehab"
        const val PAIRING_SCHEMA = "rehab-health-bridge-pairing-v1"

        fun fromJson(raw: String?): BridgeConfig {
            if (raw.isNullOrBlank()) return BridgeConfig()
            return try {
                val o = JSONObject(raw)
                BridgeConfig(
                    autoSyncMode = AutoSyncMode.fromWire(o.optString("autoSyncMode")),
                    syncFrequency = SyncFrequency.fromWire(o.optString("syncFrequency")),
                    rehabUrl = o.optString("rehabUrl").trim().trimEnd('/').ifBlank { DEFAULT_REHAB_URL },
                    includeWorkouts = o.optBoolean("includeWorkouts", true),
                    cloudNotify = o.optBoolean("cloudNotify", true),
                    fallbackNotify = o.optBoolean("fallbackNotify", true),
                    cloudMode = CloudMode.fromWire(o.optString("cloudMode")),
                    davUrl = o.optString("davUrl"),
                    davUser = o.optString("davUser"),
                    davPass = o.optString("davPass"),
                    davPath = o.optString("davPath"),
                    s3Endpoint = o.optString("s3Endpoint"),
                    s3Region = o.optString("s3Region"),
                    s3Bucket = o.optString("s3Bucket"),
                    s3Key = o.optString("s3Key"),
                    s3Secret = o.optString("s3Secret")
                )
            } catch (_: Exception) {
                BridgeConfig()
            }
        }

        /**
         * Parses pairing JSON copied from Rehab PWA ("复制配置给插件").
         * Never throws on malformed input; returns null when unrecognized.
         */
        fun fromRehabClipboardJson(raw: String?, current: BridgeConfig = BridgeConfig()): BridgeConfig? {
            if (raw.isNullOrBlank()) return null
            val trimmed = raw.trim()
            if (!trimmed.startsWith("{")) return null
            return try {
                val o = JSONObject(trimmed)
                val schema = o.optString("schema")
                val hasCloudShape = o.has("dav") || o.has("s3") || o.has("cloudMode") || o.has("mode")
                if (schema != PAIRING_SCHEMA && !hasCloudShape) return null

                val modeRaw = o.optString("cloudMode").ifBlank { o.optString("mode") }
                val dav = o.optJSONObject("dav")
                val s3 = o.optJSONObject("s3")
                val cloudMode = when {
                    modeRaw.equals("webdav", ignoreCase = true) -> CloudMode.WEBDAV
                    modeRaw.equals("s3", ignoreCase = true) -> CloudMode.S3
                    modeRaw.equals("none", ignoreCase = true) -> CloudMode.NONE
                    dav != null && dav.optString("url").isNotBlank() -> CloudMode.WEBDAV
                    s3 != null && s3.optString("endpoint").isNotBlank() -> CloudMode.S3
                    else -> current.cloudMode
                }

                val rehabUrl = o.optString("rehabUrl").trim().trimEnd('/').ifBlank { current.rehabUrl }
                val autoSyncMode = when {
                    o.has("autoSyncMode") -> AutoSyncMode.fromWire(o.optString("autoSyncMode"))
                    cloudMode == CloudMode.WEBDAV || cloudMode == CloudMode.S3 -> AutoSyncMode.CLOUD_INBOX
                    else -> AutoSyncMode.LOCAL_NOTIFY
                }

                BridgeConfig(
                    autoSyncMode = autoSyncMode,
                    syncFrequency = if (o.has("syncFrequency")) SyncFrequency.fromWire(o.optString("syncFrequency")) else current.syncFrequency,
                    rehabUrl = rehabUrl,
                    includeWorkouts = if (o.has("includeWorkouts")) o.optBoolean("includeWorkouts", true) else current.includeWorkouts,
                    cloudNotify = if (o.has("cloudNotify")) o.optBoolean("cloudNotify", true) else current.cloudNotify,
                    fallbackNotify = if (o.has("fallbackNotify")) o.optBoolean("fallbackNotify", true) else current.fallbackNotify,
                    cloudMode = cloudMode,
                    davUrl = dav?.optString("url") ?: o.optString("davUrl").ifBlank { current.davUrl },
                    davUser = dav?.optString("user") ?: o.optString("davUser").ifBlank { current.davUser },
                    davPass = dav?.optString("pass") ?: o.optString("davPass").ifBlank { current.davPass },
                    davPath = dav?.optString("path") ?: o.optString("davPath").ifBlank { current.davPath },
                    s3Endpoint = s3?.optString("endpoint") ?: o.optString("s3Endpoint").ifBlank { current.s3Endpoint },
                    s3Region = s3?.optString("region") ?: o.optString("s3Region").ifBlank { current.s3Region },
                    s3Bucket = s3?.optString("bucket") ?: o.optString("s3Bucket").ifBlank { current.s3Bucket },
                    s3Key = s3?.optString("key") ?: o.optString("s3Key").ifBlank { current.s3Key },
                    s3Secret = s3?.optString("secret") ?: o.optString("s3Secret").ifBlank { current.s3Secret }
                )
            } catch (_: Exception) {
                null
            }
        }
    }
}

data class SyncStatusRecord(
    val sourceApp: String,
    val timestampMs: Long,
    val mode: String,
    val ok: Boolean,
    val detail: String
)

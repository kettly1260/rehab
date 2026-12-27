package io.github.zepplife.exporter.config

import android.annotation.SuppressLint
import android.content.Context
import android.content.SharedPreferences
import android.net.Uri
import android.os.Bundle
import de.robv.android.xposed.XSharedPreferences

object BridgeConfigStore {
    const val SELF_PACKAGE = "io.github.zepplife.exporter"
    const val PREFS_NAME = "bridge_config"
    const val KEY_CONFIG_JSON = "config_json"
    const val KEY_STATUS_PREFIX = "status_"
    const val AUTHORITY = "io.github.zepplife.exporter.bridgeconfig"
    val CONTENT_URI: Uri = Uri.parse("content://$AUTHORITY")

    const val METHOD_GET_CONFIG = "get_config"
    const val METHOD_REPORT_STATUS = "report_status"
    const val METHOD_GET_STATUS = "get_status"

    const val EXTRA_CONFIG_JSON = "config_json"
    const val EXTRA_SOURCE_APP = "source_app"
    const val EXTRA_MODE = "mode"
    const val EXTRA_OK = "ok"
    const val EXTRA_DETAIL = "detail"
    const val EXTRA_TIMESTAMP_MS = "timestamp_ms"
    const val EXTRA_NOTIFY_TITLE = "notify_title"
    const val EXTRA_TARGET_URL = "target_url"
    const val EXTRA_FALLBACK_URI = "fallback_uri"
    const val EXTRA_NOTIFIED = "notified"
    const val EXTRA_STATUS_FOUND = "status_found"

    @SuppressLint("WorldReadableFiles")
    @Suppress("DEPRECATION")
    private fun openPrefs(context: Context): SharedPreferences {
        return try {
            context.getSharedPreferences(PREFS_NAME, Context.MODE_WORLD_READABLE)
        } catch (_: SecurityException) {
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        }
    }

    fun loadLocal(context: Context): BridgeConfig {
        val prefs = openPrefs(context)
        return BridgeConfig.fromJson(prefs.getString(KEY_CONFIG_JSON, null))
    }

    fun saveLocal(context: Context, config: BridgeConfig) {
        openPrefs(context).edit()
            .putString(KEY_CONFIG_JSON, config.toJson())
            .apply()
    }

    fun saveStatus(context: Context, record: SyncStatusRecord) {
        val value = "${record.timestampMs}|${if (record.ok) "1" else "0"}|${record.mode}|${record.detail}"
        openPrefs(context).edit()
            .putString(KEY_STATUS_PREFIX + record.sourceApp, value)
            .apply()
    }

    fun loadStatus(context: Context, sourceApp: String): SyncStatusRecord? {
        val raw = openPrefs(context).getString(KEY_STATUS_PREFIX + sourceApp, null) ?: return null
        val parts = raw.split("|", limit = 4)
        if (parts.size < 4) return null
        return SyncStatusRecord(
            sourceApp = sourceApp,
            timestampMs = parts[0].toLongOrNull() ?: 0L,
            ok = parts[1] == "1",
            mode = parts[2],
            detail = parts[3]
        )
    }

    /**
     * Reads BridgeConfig from inside a hooked target app.
     * Queries BridgeConfigProvider first (always fresh, works with credentials),
     * then falls back to LSPosed XSharedPreferences.
     */
    fun loadFromHookedApp(context: Context): BridgeConfig {
        try {
            val res = context.contentResolver.call(CONTENT_URI, METHOD_GET_CONFIG, null, null)
            val json = res?.getString(EXTRA_CONFIG_JSON)
            if (!json.isNullOrBlank()) {
                return BridgeConfig.fromJson(json)
            }
        } catch (_: Throwable) {
        }
        return try {
            val xprefs = XSharedPreferences(SELF_PACKAGE, PREFS_NAME)
            xprefs.reload()
            BridgeConfig.fromJson(xprefs.getString(KEY_CONFIG_JSON, null))
        } catch (_: Throwable) {
            BridgeConfig()
        }
    }

    fun reportStatusFromHookedApp(
        context: Context,
        sourceApp: String,
        mode: String,
        ok: Boolean,
        detail: String,
        notifyTitle: String? = null,
        targetUrl: String? = null,
        fallbackDeepUri: String? = null
    ): Boolean {
        return try {
            val extras = Bundle().apply {
                putString(EXTRA_SOURCE_APP, sourceApp)
                putString(EXTRA_MODE, mode)
                putBoolean(EXTRA_OK, ok)
                putString(EXTRA_DETAIL, detail.take(240))
                putLong(EXTRA_TIMESTAMP_MS, System.currentTimeMillis())
                if (!notifyTitle.isNullOrBlank()) putString(EXTRA_NOTIFY_TITLE, notifyTitle.take(100))
                if (!targetUrl.isNullOrBlank()) putString(EXTRA_TARGET_URL, targetUrl)
                if (!fallbackDeepUri.isNullOrBlank()) putString(EXTRA_FALLBACK_URI, fallbackDeepUri)
            }
            val res = context.contentResolver.call(CONTENT_URI, METHOD_REPORT_STATUS, null, extras)
            res?.getBoolean(EXTRA_NOTIFIED, false) == true
        } catch (_: Throwable) {
            false
        }
    }

    fun loadStatusFromHookedApp(context: Context, sourceApp: String): SyncStatusRecord? {
        try {
            val res = context.contentResolver.call(CONTENT_URI, METHOD_GET_STATUS, sourceApp, null)
            if (res != null && res.getBoolean(EXTRA_STATUS_FOUND, false)) {
                return SyncStatusRecord(
                    sourceApp = sourceApp,
                    timestampMs = res.getLong(EXTRA_TIMESTAMP_MS, 0L),
                    mode = res.getString(EXTRA_MODE) ?: "",
                    ok = res.getBoolean(EXTRA_OK, false),
                    detail = res.getString(EXTRA_DETAIL) ?: ""
                )
            }
        } catch (_: Throwable) {
        }
        return try {
            val xprefs = XSharedPreferences(SELF_PACKAGE, PREFS_NAME)
            xprefs.reload()
            val raw = xprefs.getString(KEY_STATUS_PREFIX + sourceApp, null) ?: return null
            val parts = raw.split("|", limit = 4)
            if (parts.size < 4) return null
            SyncStatusRecord(
                sourceApp = sourceApp,
                timestampMs = parts[0].toLongOrNull() ?: 0L,
                ok = parts[1] == "1",
                mode = parts[2],
                detail = parts[3]
            )
        } catch (_: Throwable) {
            null
        }
    }
}

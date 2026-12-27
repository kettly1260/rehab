package io.github.zepplife.exporter.config

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri
import android.os.Binder
import android.os.Bundle
import io.github.zepplife.exporter.sync.SyncNotifier

class BridgeConfigProvider : ContentProvider() {

    companion object {
        private val ALLOWED_CALLERS = setOf(
            "io.github.zepplife.exporter",
            "com.xiaomi.hm.health",
            "com.heytap.health"
        )
    }

    override fun onCreate(): Boolean = true

    override fun call(method: String, arg: String?, extras: Bundle?): Bundle? {
        val ctx = context ?: return null
        val uid = Binder.getCallingUid()
        val callerPackages = ctx.packageManager.getPackagesForUid(uid).orEmpty()
        if (callerPackages.none { it in ALLOWED_CALLERS }) {
            throw SecurityException("Caller not allowed for BridgeConfigProvider: $uid")
        }

        return when (method) {
            BridgeConfigStore.METHOD_GET_CONFIG -> {
                val cfg = BridgeConfigStore.loadLocal(ctx)
                Bundle().apply {
                    putString(BridgeConfigStore.EXTRA_CONFIG_JSON, cfg.toJson())
                }
            }

            BridgeConfigStore.METHOD_REPORT_STATUS -> {
                val sourceApp = extras?.getString(BridgeConfigStore.EXTRA_SOURCE_APP) ?: return null
                val mode = extras.getString(BridgeConfigStore.EXTRA_MODE) ?: ""
                val ok = extras.getBoolean(BridgeConfigStore.EXTRA_OK, false)
                val detail = extras.getString(BridgeConfigStore.EXTRA_DETAIL) ?: ""
                val ts = extras.getLong(BridgeConfigStore.EXTRA_TIMESTAMP_MS, System.currentTimeMillis())
                BridgeConfigStore.saveStatus(
                    ctx,
                    SyncStatusRecord(
                        sourceApp = sourceApp,
                        timestampMs = ts,
                        mode = mode,
                        ok = ok,
                        detail = detail
                    )
                )
                val notifyTitle = extras.getString(BridgeConfigStore.EXTRA_NOTIFY_TITLE)
                val notified = if (!notifyTitle.isNullOrBlank()) {
                    SyncNotifier.postCloudSyncNotification(
                        context = ctx,
                        sourceApp = sourceApp,
                        ok = ok,
                        title = notifyTitle,
                        detail = detail,
                        targetUrl = extras.getString(BridgeConfigStore.EXTRA_TARGET_URL),
                        fallbackDeepUri = extras.getString(BridgeConfigStore.EXTRA_FALLBACK_URI)
                    )
                } else {
                    false
                }
                Bundle().apply {
                    putBoolean("saved", true)
                    putBoolean(BridgeConfigStore.EXTRA_NOTIFIED, notified)
                }
            }

            BridgeConfigStore.METHOD_GET_STATUS -> {
                val rec = BridgeConfigStore.loadStatus(ctx, arg ?: "")
                Bundle().apply {
                    putBoolean(BridgeConfigStore.EXTRA_STATUS_FOUND, rec != null)
                    if (rec != null) {
                        putLong(BridgeConfigStore.EXTRA_TIMESTAMP_MS, rec.timestampMs)
                        putString(BridgeConfigStore.EXTRA_MODE, rec.mode)
                        putBoolean(BridgeConfigStore.EXTRA_OK, rec.ok)
                        putString(BridgeConfigStore.EXTRA_DETAIL, rec.detail)
                    }
                }
            }

            else -> null
        }
    }

    override fun query(
        uri: Uri,
        projection: Array<out String>?,
        selection: String?,
        selectionArgs: Array<out String>?,
        sortOrder: String?
    ): Cursor? = null

    override fun getType(uri: Uri): String? = null
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0
    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int = 0
}

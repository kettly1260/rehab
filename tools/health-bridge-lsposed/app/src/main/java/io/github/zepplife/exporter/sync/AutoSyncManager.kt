package io.github.zepplife.exporter.sync

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import de.robv.android.xposed.XposedBridge
import io.github.zepplife.exporter.config.AutoSyncMode
import io.github.zepplife.exporter.config.BridgeConfig
import io.github.zepplife.exporter.config.BridgeConfigStore
import io.github.zepplife.exporter.export.BridgePayload
import io.github.zepplife.exporter.export.ExportFileResult
import io.github.zepplife.exporter.export.RehabBridgeSerializer
import java.nio.charset.StandardCharsets
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

object AutoSyncManager {
    private const val TAG = "HealthBridgeAutoSync"
    private const val PREFS_STATE = "rehab_bridge_auto_sync_state"
    private const val CHANNEL_ID = "rehab_health_bridge_sync"
    private const val DEBOUNCE_MS = 8_000L

    private val scheduler = Executors.newSingleThreadScheduledExecutor()
    private val pendingTasks = ConcurrentHashMap<String, ScheduledFuture<*>>()

    data class SourceHooks(
        val readWatermark: (Context) -> String,
        val buildPayload: (Context, Boolean) -> BridgePayload,
        val exportBridgeFile: (Context, Boolean) -> ExportFileResult
    )

    fun scheduleCheck(
        context: Context,
        sourceApp: String,
        hooks: SourceHooks,
        forceImmediate: Boolean = false
    ) {
        val appCtx = context.applicationContext ?: context
        val prev = pendingTasks[sourceApp]
        prev?.cancel(false)
        val delay = if (forceImmediate) 200L else DEBOUNCE_MS
        val future = scheduler.schedule({
            try {
                runCheck(appCtx, sourceApp, hooks, forceUpload = forceImmediate)
            } catch (t: Throwable) {
                XposedBridge.log("[$TAG] auto sync error ($sourceApp): $t")
            }
        }, delay, TimeUnit.MILLISECONDS)
        pendingTasks[sourceApp] = future
    }

    fun uploadNow(context: Context, sourceApp: String, hooks: SourceHooks): UploadResult {
        val appCtx = context.applicationContext ?: context
        val config = BridgeConfigStore.loadFromHookedApp(appCtx)
        if (!config.hasValidCloudConfig()) {
            return UploadResult(false, 0, "请先在「健康数据同步桥」App 中配置 WebDAV 或 S3")
        }
        val payload = hooks.buildPayload(appCtx, config.includeWorkouts)
        val bytes = RehabBridgeSerializer.toBridgeJson(payload, prettyPrint = false).toByteArray(StandardCharsets.UTF_8)
        val result = CloudInboxUploader.upload(config, sourceApp, bytes)
        BridgeConfigStore.reportStatusFromHookedApp(
            appCtx,
            sourceApp,
            "manual-cloud",
            result.ok,
            if (result.ok) "已同步 ${payload.weights.size} 条体重 / ${payload.workouts.size} 条运动" else result.message
        )
        if (result.ok) {
            saveState(appCtx, sourceApp, hooks.readWatermark(appCtx), payload)
        }
        return result
    }

    private fun runCheck(context: Context, sourceApp: String, hooks: SourceHooks, forceUpload: Boolean) {
        val config = BridgeConfigStore.loadFromHookedApp(context)
        if (config.autoSyncMode == AutoSyncMode.OFF && !forceUpload) return

        val currentWm = hooks.readWatermark(context)
        val statePrefs = context.getSharedPreferences(PREFS_STATE, Context.MODE_PRIVATE)
        val lastWm = statePrefs.getString("wm_$sourceApp", null)
        val lastMaxWeightTs = statePrefs.getLong("max_w_$sourceApp", 0L)
        val lastMaxWorkoutTs = statePrefs.getLong("max_e_$sourceApp", 0L)

        // Seed watermark on first sight so existing historical archive doesn't spam notifications.
        if (lastWm == null && !forceUpload) {
            val parts = currentWm.split("|")
            statePrefs.edit()
                .putString("wm_$sourceApp", currentWm)
                .putLong("max_w_$sourceApp", parts.getOrNull(1)?.toLongOrNull() ?: 0L)
                .putLong("max_e_$sourceApp", parts.getOrNull(3)?.toLongOrNull() ?: 0L)
                .apply()
            return
        }

        if (currentWm == lastWm && !forceUpload) return

        val payload = hooks.buildPayload(context, config.includeWorkouts)
        val deltaWeights = payload.weights.filter { it.timestampMs > lastMaxWeightTs }
        val deltaWorkouts = payload.workouts.filter { it.startTimeMs > lastMaxWorkoutTs }
        if (deltaWeights.isEmpty() && deltaWorkouts.isEmpty() && !forceUpload) {
            saveState(context, sourceApp, currentWm, payload)
            return
        }

        when (config.autoSyncMode) {
            AutoSyncMode.CLOUD_INBOX -> {
                val bytes = RehabBridgeSerializer.toBridgeJson(payload, prettyPrint = false).toByteArray(StandardCharsets.UTF_8)
                val res = CloudInboxUploader.upload(config, sourceApp, bytes)
                BridgeConfigStore.reportStatusFromHookedApp(
                    context,
                    sourceApp,
                    "cloud-inbox",
                    res.ok,
                    if (res.ok) "自动上传 ${deltaWeights.size} 条新体重 / ${deltaWorkouts.size} 条新运动" else res.message
                )
                if (res.ok) {
                    saveState(context, sourceApp, currentWm, payload)
                } else if (config.fallbackNotify) {
                    postLocalNotification(context, config, sourceApp, deltaWeights, deltaWorkouts, payload, hooks, fallbackReason = res.message)
                    saveState(context, sourceApp, currentWm, payload)
                }
            }

            AutoSyncMode.LOCAL_NOTIFY -> {
                postLocalNotification(context, config, sourceApp, deltaWeights, deltaWorkouts, payload, hooks, fallbackReason = null)
                saveState(context, sourceApp, currentWm, payload)
            }

            AutoSyncMode.OFF -> Unit
        }
    }

    private fun saveState(context: Context, sourceApp: String, watermark: String, payload: BridgePayload) {
        val maxW = payload.weights.maxOfOrNull { it.timestampMs } ?: 0L
        val maxE = payload.workouts.maxOfOrNull { it.startTimeMs } ?: 0L
        context.getSharedPreferences(PREFS_STATE, Context.MODE_PRIVATE).edit()
            .putString("wm_$sourceApp", watermark)
            .putLong("max_w_$sourceApp", maxW)
            .putLong("max_e_$sourceApp", maxE)
            .apply()
    }

    private fun postLocalNotification(
        context: Context,
        config: BridgeConfig,
        sourceApp: String,
        deltaWeights: List<io.github.zepplife.exporter.export.WeightRecord>,
        deltaWorkouts: List<io.github.zepplife.exporter.export.WorkoutRecord>,
        fullPayload: BridgePayload,
        hooks: SourceHooks,
        fallbackReason: String?
    ) {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        ensureChannel(nm)

        val notifyWeights = if (deltaWeights.isNotEmpty()) deltaWeights else fullPayload.weights.takeLast(3)
        val notifyWorkouts = if (deltaWorkouts.isNotEmpty()) deltaWorkouts else emptyList()
        val appLabel = if (sourceApp == RehabBridgeSerializer.SOURCE_HEYTAP) "欢太健康" else "Zepp Life"

        val latestWeight = notifyWeights.maxByOrNull { it.timestampMs }
        val title = if (latestWeight?.weightKg != null) {
            "检测到新体重 ${String.format(java.util.Locale.US, "%.2f", latestWeight.weightKg)} kg（$appLabel）"
        } else {
            "检测到 ${notifyWorkouts.size} 条新运动（$appLabel）"
        }
        val content = if (fallbackReason != null) {
            "云端暂不可用（已降级），点此直达训练助手导入"
        } else {
            "点此一键同步至训练助手 (Rehab，纯本地不经过云端)"
        }

        val compact = RehabBridgeSerializer.buildCompactHashPayload(sourceApp, notifyWeights, notifyWorkouts)
        val intent: Intent = if (compact != null) {
            val deepUri = Uri.parse(RehabBridgeSerializer.buildRehabHashUri(config.rehabUrl, compact))
            Intent(Intent.ACTION_VIEW, deepUri).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
        } else {
            val fileRes = hooks.exportBridgeFile(context, config.includeWorkouts)
            val shareIntent = Intent(Intent.ACTION_SEND).apply {
                type = "application/json"
                if (fileRes.uriString != null) {
                    putExtra(Intent.EXTRA_STREAM, Uri.parse(fileRes.uriString))
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
            }
            Intent.createChooser(shareIntent, "分享到训练助手 (Rehab)").apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
        }

        val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val pendingIntent = PendingIntent.getActivity(context, sourceApp.hashCode(), intent, piFlags)

        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(context, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(context)
        }
        builder.setSmallIcon(android.R.drawable.stat_sys_upload_done)
            .setContentTitle(title)
            .setContentText(content)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)

        nm.notify(sourceApp.hashCode() and 0x7FFF, builder.build())
        BridgeConfigStore.reportStatusFromHookedApp(
            context,
            sourceApp,
            if (fallbackReason != null) "fallback-notify" else "local-notify",
            true,
            "已发出本地同步通知：${notifyWeights.size} 条体重 / ${notifyWorkouts.size} 条运动"
        )
    }

    private fun ensureChannel(nm: NotificationManager) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val existing = nm.getNotificationChannel(CHANNEL_ID)
            if (existing == null) {
                val ch = NotificationChannel(
                    CHANNEL_ID,
                    "健康数据同步提醒",
                    NotificationManager.IMPORTANCE_DEFAULT
                ).apply {
                    description = "检测到新体重或运动记录后，提醒一键同步至训练助手 (Rehab)"
                }
                nm.createNotificationChannel(ch)
            }
        }
    }
}

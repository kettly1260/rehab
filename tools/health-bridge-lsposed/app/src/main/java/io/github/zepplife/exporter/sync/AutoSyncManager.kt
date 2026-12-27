package io.github.zepplife.exporter.sync

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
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

    private const val WRITE_THROTTLE_MS = 10 * 60_000L
    private const val WRITE_DEBOUNCE_MS = 60_000L
    private const val ACTIVE_THROTTLE_MS = 15 * 60_000L
    private const val ACTIVE_DELAY_MS = 4_000L

    private val scheduler = Executors.newSingleThreadScheduledExecutor()
    private val pendingTasks = ConcurrentHashMap<String, ScheduledFuture<*>>()
    private val lastWriteGateMs = ConcurrentHashMap<String, Long>()
    private val lastActiveGateMs = ConcurrentHashMap<String, Long>()

    data class SourceHooks(
        val readWatermark: (Context) -> String,
        val buildPayload: (Context, Boolean) -> BridgePayload,
        val exportBridgeFile: (Context, Boolean) -> ExportFileResult,
        val onAutoSyncAlert: ((Boolean, String, String) -> Unit)? = null
    )

    /**
     * Ultra-cheap write hook entry point: rejects bursts in-memory with zero allocations,
     * zero DB reads, and zero IPC until the throttle window expires.
     */
    fun notifyPossibleWrite(context: Context, sourceApp: String, hooks: SourceHooks) {
        val now = System.currentTimeMillis()
        val prev = lastWriteGateMs[sourceApp] ?: 0L
        if (now - prev < WRITE_THROTTLE_MS) return
        lastWriteGateMs[sourceApp] = now
        scheduleInternal(context, sourceApp, hooks, delayMs = WRITE_DEBOUNCE_MS, forceImmediate = false)
    }

    /**
     * Passive app-resume / DB-ready check. Never polls in background; runs at most once
     * per 15-minute window and skips immediately when watermark is unchanged.
     */
    fun notifyAppActive(context: Context, sourceApp: String, hooks: SourceHooks) {
        val now = System.currentTimeMillis()
        val prev = lastActiveGateMs[sourceApp] ?: 0L
        if (now - prev < ACTIVE_THROTTLE_MS) return
        lastActiveGateMs[sourceApp] = now
        scheduleInternal(context, sourceApp, hooks, delayMs = ACTIVE_DELAY_MS, forceImmediate = false)
    }

    fun scheduleCheck(
        context: Context,
        sourceApp: String,
        hooks: SourceHooks,
        forceImmediate: Boolean = false
    ) {
        if (forceImmediate) {
            scheduleInternal(context, sourceApp, hooks, delayMs = 200L, forceImmediate = true)
        } else {
            notifyPossibleWrite(context, sourceApp, hooks)
        }
    }

    private fun scheduleInternal(
        context: Context,
        sourceApp: String,
        hooks: SourceHooks,
        delayMs: Long,
        forceImmediate: Boolean
    ) {
        val appCtx = context.applicationContext ?: context
        pendingTasks[sourceApp]?.cancel(false)
        val future = scheduler.schedule({
            try {
                runCheck(appCtx, sourceApp, hooks, forceUpload = forceImmediate)
            } catch (t: Throwable) {
                XposedBridge.log("[$TAG] auto sync error ($sourceApp): $t")
            }
        }, delayMs, TimeUnit.MILLISECONDS)
        pendingTasks[sourceApp] = future
    }

    fun uploadNow(context: Context, sourceApp: String, hooks: SourceHooks): UploadResult {
        val appCtx = context.applicationContext ?: context
        val config = BridgeConfigStore.loadFromHookedApp(appCtx)
        if (!config.hasValidCloudConfig()) {
            return UploadResult(false, 0, "请先在「健康数据同步桥」App 中配置 WebDAV 或 S3")
        }
        val now = System.currentTimeMillis()
        val payload = hooks.buildPayload(appCtx, config.includeWorkouts)
        val bytes = RehabBridgeSerializer.toBridgeJson(payload, prettyPrint = false).toByteArray(StandardCharsets.UTF_8)
        val result = CloudInboxUploader.upload(config, sourceApp, bytes)
        BridgeConfigStore.reportStatusFromHookedApp(
            appCtx,
            sourceApp,
            "manual-cloud",
            result.ok,
            if (result.ok) "已同步 ${payload.weights.size} 条体重 / ${payload.workouts.size} 条运动 / ${payload.dailyActivity.size} 天活动" else result.message
        )
        if (result.ok) {
            saveSuccessState(appCtx, sourceApp, hooks.readWatermark(appCtx), payload, now)
        } else {
            saveAttemptTime(appCtx, sourceApp, now)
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
        val lastSuccessAt = statePrefs.getLong("last_ok_$sourceApp", 0L)
        val lastAttemptAt = statePrefs.getLong("last_try_$sourceApp", 0L)
        val now = System.currentTimeMillis()

        val decision = if (forceUpload) {
            SyncDecision.RUN_DELTA_SYNC
        } else {
            AutoSyncPolicy.decide(
                mode = config.autoSyncMode,
                frequency = config.syncFrequency,
                hasValidCloud = config.hasValidCloudConfig(),
                nowMs = now,
                lastSuccessAtMs = lastSuccessAt,
                lastAttemptAtMs = lastAttemptAt,
                lastWatermark = lastWm,
                currentWatermark = currentWm
            )
        }

        when (decision) {
            SyncDecision.SEED_LOCAL_BASELINE -> {
                val parts = currentWm.split("|")
                statePrefs.edit()
                    .putString("wm_$sourceApp", currentWm)
                    .putLong("max_w_$sourceApp", parts.getOrNull(1)?.toLongOrNull() ?: 0L)
                    .putLong("max_e_$sourceApp", parts.getOrNull(3)?.toLongOrNull() ?: 0L)
                    .apply()
                return
            }

            SyncDecision.SKIP_DISABLED,
            SyncDecision.SKIP_NO_CLOUD,
            SyncDecision.SKIP_NO_DATA,
            SyncDecision.SKIP_NO_CHANGE,
            SyncDecision.SKIP_FREQUENCY_WINDOW,
            SyncDecision.SKIP_FAILURE_BACKOFF -> return

            SyncDecision.RUN_INITIAL_CLOUD,
            SyncDecision.RUN_DELTA_SYNC -> Unit
        }

        val appLabel = if (sourceApp == RehabBridgeSerializer.SOURCE_HEYTAP) "欢太健康" else "Zepp Life"
        try {
            val payload = hooks.buildPayload(context, config.includeWorkouts)
            val isInitialCloud = decision == SyncDecision.RUN_INITIAL_CLOUD
            val deltaWeights = payload.weights.filter { it.timestampMs > lastMaxWeightTs }
            val deltaWorkouts = payload.workouts.filter { it.startTimeMs > lastMaxWorkoutTs }
            val dailyChanged = payload.dailyActivity.isNotEmpty() && AutoSyncPolicy.hasDailyChange(lastWm, currentWm)
            if (!isInitialCloud && !forceUpload && deltaWeights.isEmpty() && deltaWorkouts.isEmpty() && !dailyChanged) {
                // Watermark changed due to deletion or metadata edit; update baseline without wasting bandwidth.
                saveBaselineState(context, sourceApp, currentWm, payload)
                return
            }

            if (config.autoSyncMode == AutoSyncMode.CLOUD_INBOX && !isNetworkLikelyOnline(context)) {
                saveAttemptTime(context, sourceApp, now)
                emitCloudAlert(
                    context = context,
                    config = config,
                    sourceApp = sourceApp,
                    ok = false,
                    title = "云端自动同步失败 · $appLabel",
                    detail = "当前无网络连接，恢复网络后将自动重试",
                    fallbackDeepUri = null,
                    hooks = hooks
                )
                return
            }

            saveAttemptTime(context, sourceApp, now)

            when (config.autoSyncMode) {
                AutoSyncMode.CLOUD_INBOX -> {
                    val bytes = RehabBridgeSerializer.toBridgeJson(payload, prettyPrint = false).toByteArray(StandardCharsets.UTF_8)
                    val res = CloudInboxUploader.upload(config, sourceApp, bytes)
                    if (res.ok) {
                        val detail = if (isInitialCloud) {
                            "首次自动上传 ${payload.weights.size} 条体重 / ${payload.workouts.size} 条运动 / ${payload.dailyActivity.size} 天活动"
                        } else {
                            buildString {
                                append("已自动上传：")
                                val parts = ArrayList<String>()
                                if (deltaWeights.isNotEmpty()) parts.add("新体重 ${deltaWeights.size} 条")
                                if (deltaWorkouts.isNotEmpty()) parts.add("新运动 ${deltaWorkouts.size} 条")
                                if (dailyChanged) parts.add("每日活动已更新")
                                if (parts.isEmpty()) {
                                    parts.add("${payload.weights.size} 体重 / ${payload.workouts.size} 运动 / ${payload.dailyActivity.size} 天活动")
                                }
                                append(parts.joinToString(" · "))
                            }
                        }
                        saveSuccessState(context, sourceApp, currentWm, payload, now)
                        emitCloudAlert(
                            context = context,
                            config = config,
                            sourceApp = sourceApp,
                            ok = true,
                            title = "云端自动同步成功 · $appLabel",
                            detail = detail,
                            fallbackDeepUri = null,
                            hooks = hooks
                        )
                    } else {
                        val fallbackDeepUri = if (config.fallbackNotify) {
                            val notifyWeights = if (deltaWeights.isNotEmpty()) deltaWeights else payload.weights.takeLast(3)
                            val notifyDaily = payload.dailyActivity.sortedByDescending { it.date }.take(7)
                            RehabBridgeSerializer.buildCompactHashPayload(
                                sourceApp = sourceApp,
                                weights = notifyWeights,
                                workouts = deltaWorkouts,
                                dailyActivity = notifyDaily
                            )?.let { RehabBridgeSerializer.buildRehabHashUri(config.rehabUrl, it) }
                        } else {
                            null
                        }
                        val detail = if (fallbackDeepUri != null) {
                            "${res.message}（点通知可本地直达 Rehab 导入）"
                        } else {
                            res.message
                        }
                        // Preserve last watermark so AutoSyncPolicy retries after FAILURE_BACKOFF_MS.
                        emitCloudAlert(
                            context = context,
                            config = config,
                            sourceApp = sourceApp,
                            ok = false,
                            title = "云端自动同步失败 · $appLabel",
                            detail = detail,
                            fallbackDeepUri = fallbackDeepUri,
                            hooks = hooks
                        )
                    }
                }

                AutoSyncMode.LOCAL_NOTIFY -> {
                    postLocalNotification(context, config, sourceApp, deltaWeights, deltaWorkouts, payload, hooks, fallbackReason = null)
                    saveSuccessState(context, sourceApp, currentWm, payload, now)
                }

                AutoSyncMode.OFF -> Unit
            }
        } catch (t: Throwable) {
            saveAttemptTime(context, sourceApp, now)
            if (config.autoSyncMode == AutoSyncMode.CLOUD_INBOX) {
                emitCloudAlert(
                    context = context,
                    config = config,
                    sourceApp = sourceApp,
                    ok = false,
                    title = "云端自动同步失败 · $appLabel",
                    detail = "同步异常：${t.message ?: t.javaClass.simpleName}",
                    fallbackDeepUri = null,
                    hooks = hooks
                )
            }
        }
    }

    private fun emitCloudAlert(
        context: Context,
        config: BridgeConfig,
        sourceApp: String,
        ok: Boolean,
        title: String,
        detail: String,
        fallbackDeepUri: String?,
        hooks: SourceHooks
    ) {
        val shouldSystemNotify = config.cloudNotify || (!ok && config.fallbackNotify)
        val providerNotified = BridgeConfigStore.reportStatusFromHookedApp(
            context = context,
            sourceApp = sourceApp,
            mode = "cloud-inbox",
            ok = ok,
            detail = detail,
            notifyTitle = if (shouldSystemNotify) title else null,
            targetUrl = config.rehabUrl,
            fallbackDeepUri = fallbackDeepUri
        )
        if (shouldSystemNotify && !providerNotified) {
            SyncNotifier.postCloudSyncNotification(
                context = context,
                sourceApp = sourceApp,
                ok = ok,
                title = title,
                detail = detail,
                targetUrl = config.rehabUrl,
                fallbackDeepUri = fallbackDeepUri
            )
        }
        if (config.cloudNotify || !ok) {
            hooks.onAutoSyncAlert?.invoke(ok, title, detail)
        }
    }

    private fun isNetworkLikelyOnline(context: Context): Boolean {
        return try {
            val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return true
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val network = cm.activeNetwork ?: return false
                val caps = cm.getNetworkCapabilities(network) ?: return false
                caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            } else {
                @Suppress("DEPRECATION")
                cm.activeNetworkInfo?.isConnected == true
            }
        } catch (_: Throwable) {
            true
        }
    }

    private fun saveAttemptTime(context: Context, sourceApp: String, nowMs: Long) {
        context.getSharedPreferences(PREFS_STATE, Context.MODE_PRIVATE).edit()
            .putLong("last_try_$sourceApp", nowMs)
            .apply()
    }

    private fun saveBaselineState(context: Context, sourceApp: String, watermark: String, payload: BridgePayload) {
        val maxW = payload.weights.maxOfOrNull { it.timestampMs } ?: 0L
        val maxE = payload.workouts.maxOfOrNull { it.startTimeMs } ?: 0L
        context.getSharedPreferences(PREFS_STATE, Context.MODE_PRIVATE).edit()
            .putString("wm_$sourceApp", watermark)
            .putLong("max_w_$sourceApp", maxW)
            .putLong("max_e_$sourceApp", maxE)
            .apply()
    }

    private fun saveSuccessState(context: Context, sourceApp: String, watermark: String, payload: BridgePayload, nowMs: Long) {
        val maxW = payload.weights.maxOfOrNull { it.timestampMs } ?: 0L
        val maxE = payload.workouts.maxOfOrNull { it.startTimeMs } ?: 0L
        context.getSharedPreferences(PREFS_STATE, Context.MODE_PRIVATE).edit()
            .putString("wm_$sourceApp", watermark)
            .putLong("max_w_$sourceApp", maxW)
            .putLong("max_e_$sourceApp", maxE)
            .putLong("last_ok_$sourceApp", nowMs)
            .putLong("last_try_$sourceApp", nowMs)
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
        val notifyDaily = fullPayload.dailyActivity.sortedByDescending { it.date }.take(7)
        val appLabel = if (sourceApp == RehabBridgeSerializer.SOURCE_HEYTAP) "欢太健康" else "Zepp Life"

        val latestWeight = deltaWeights.maxByOrNull { it.timestampMs }
        val title = if (latestWeight?.weightKg != null) {
            "检测到新体重 ${String.format(java.util.Locale.US, "%.2f", latestWeight.weightKg)} kg（$appLabel）"
        } else if (notifyWorkouts.isNotEmpty()) {
            "检测到 ${notifyWorkouts.size} 条新运动（$appLabel）"
        } else if (notifyDaily.isNotEmpty()) {
            "每日活动数据已更新（$appLabel）"
        } else {
            "健康数据已更新（$appLabel）"
        }
        val content = if (fallbackReason != null) {
            "云端暂不可用（已降级），点此直达训练助手导入"
        } else {
            "点此一键同步至训练助手 (Rehab，纯本地不经过云端)"
        }

        val compact = RehabBridgeSerializer.buildCompactHashPayload(sourceApp, notifyWeights, notifyWorkouts, dailyActivity = notifyDaily)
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
            "已发出本地同步通知：${notifyWeights.size} 条体重 / ${notifyWorkouts.size} 条运动 / ${notifyDaily.size} 天活动"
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

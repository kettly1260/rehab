package io.github.zepplife.exporter.xposed

import android.annotation.SuppressLint
import android.app.Activity
import android.app.ProgressDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import android.widget.Toast
import de.robv.android.xposed.XposedBridge
import io.github.zepplife.exporter.BuildConfig
import io.github.zepplife.exporter.config.BridgeConfig
import io.github.zepplife.exporter.config.BridgeConfigStore
import io.github.zepplife.exporter.export.BridgePreviewBuilder
import io.github.zepplife.exporter.export.ExportFileResult
import io.github.zepplife.exporter.export.ExportFormatUtils
import io.github.zepplife.exporter.export.RehabBridgeSerializer
import io.github.zepplife.exporter.export.ZeppDataExporter
import io.github.zepplife.exporter.sync.AutoSyncManager
import java.lang.ref.WeakReference
import java.util.concurrent.Executors
import kotlin.math.abs

object ExportOverlayController {
    private const val FAB_TAG = "rehab_health_bridge_fab"
    private const val TAG = "HealthBridgeOverlay"

    private val executor = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())

    @Volatile
    private var sessionHidden: Boolean = false

    @Volatile
    private var resumedActivityRef: WeakReference<Activity>? = null

    val zeppAutoSyncHooks = AutoSyncManager.SourceHooks(
        readWatermark = { ctx -> ZeppDataExporter.readWatermark(ctx) },
        buildPayload = { ctx, includeWorkouts -> ZeppDataExporter.buildBridgePayload(ctx, includeWorkouts) },
        exportBridgeFile = { ctx, includeWorkouts -> ZeppDataExporter.exportForRehabJson(ctx, includeWorkouts) },
        onAutoSyncAlert = { ok, title, detail -> showSyncPopupBanner(ok, title, detail) }
    )

    fun onActivityResumed(activity: Activity) {
        if (!activity.isFinishing && !activity.isDestroyed) {
            resumedActivityRef = WeakReference(activity)
        }
    }

    fun onActivityPaused(activity: Activity) {
        if (resumedActivityRef?.get() === activity) {
            resumedActivityRef = null
        }
    }

    fun showSyncPopupBanner(ok: Boolean, title: String, detail: String) {
        mainHandler.post {
            val act = resumedActivityRef?.get() ?: return@post
            if (act.isFinishing || act.isDestroyed) return@post
            LiquidGlassUi.showTopGlassBanner(act, ok, title, detail)
        }
    }

    fun attachIfNeeded(activity: Activity, sourceApp: String) {
        if (sessionHidden || activity.isFinishing || activity.isDestroyed) return
        val decor = activity.window?.decorView as? FrameLayout ?: return
        val existing = decor.findViewWithTag<View>(FAB_TAG)
        if (existing != null) {
            existing.visibility = View.VISIBLE
            existing.bringToFront()
            return
        }

        val fab = createFloatingButton(activity, sourceApp)
        val density = activity.resources.displayMetrics.density
        val params = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ).apply {
            gravity = Gravity.BOTTOM or Gravity.END
            setMargins(0, 0, LiquidGlassUi.dp(16f, density), LiquidGlassUi.dp(92f, density))
        }
        decor.addView(fab, params)
        fab.bringToFront()
    }

    fun detach(activity: Activity) {
        LiquidGlassUi.removeTopGlassBanner(activity)
        if (resumedActivityRef?.get() === activity) {
            resumedActivityRef = null
        }
        val decor = activity.window?.decorView as? FrameLayout ?: return
        val existing = decor.findViewWithTag<View>(FAB_TAG) ?: return
        decor.removeView(existing)
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun createFloatingButton(activity: Activity, sourceApp: String): TextView {
        val density = activity.resources.displayMetrics.density
        val isDark = LiquidGlassUi.isDarkMode(activity)
        val touchSlop = ViewConfiguration.get(activity).scaledTouchSlop

        val button = TextView(activity).apply {
            tag = FAB_TAG
            text = "同步 / 导出"
            setTextColor(if (isDark) Color.parseColor("#E0F2FE") else Color.parseColor("#0F172A"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            setPadding(
                LiquidGlassUi.dp(15f, density),
                LiquidGlassUi.dp(10f, density),
                LiquidGlassUi.dp(15f, density),
                LiquidGlassUi.dp(10f, density)
            )
            background = LiquidGlassUi.createGlassPillDrawable(density, isDark)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                elevation = LiquidGlassUi.dp(10f, density).toFloat()
            }
        }

        var downRawX = 0f
        var downRawY = 0f
        var startX = 0f
        var startY = 0f
        var dragging = false
        var longPressTriggered = false

        val longPressRunnable = Runnable {
            longPressTriggered = true
            sessionHidden = true
            button.visibility = View.GONE
            Toast.makeText(activity, "已隐藏同步按钮（本次进程有效，重启 App 恢复）", Toast.LENGTH_SHORT).show()
        }

        button.setOnTouchListener { v, event ->
            val parent = v.parent as? View ?: return@setOnTouchListener false
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downRawX = event.rawX
                    downRawY = event.rawY
                    startX = v.x
                    startY = v.y
                    dragging = false
                    longPressTriggered = false
                    mainHandler.postDelayed(longPressRunnable, 700L)
                    true
                }

                MotionEvent.ACTION_MOVE -> {
                    val dx = event.rawX - downRawX
                    val dy = event.rawY - downRawY
                    if (!dragging && (abs(dx) > touchSlop || abs(dy) > touchSlop)) {
                        dragging = true
                        mainHandler.removeCallbacks(longPressRunnable)
                    }
                    if (dragging) {
                        val maxX = (parent.width - v.width).coerceAtLeast(0).toFloat()
                        val maxY = (parent.height - v.height).coerceAtLeast(0).toFloat()
                        v.x = (startX + dx).coerceIn(0f, maxX)
                        v.y = (startY + dy).coerceIn(0f, maxY)
                    }
                    true
                }

                MotionEvent.ACTION_UP -> {
                    mainHandler.removeCallbacks(longPressRunnable)
                    if (!dragging && !longPressTriggered) {
                        showGlassMenu(activity, sourceApp)
                    }
                    true
                }

                MotionEvent.ACTION_CANCEL -> {
                    mainHandler.removeCallbacks(longPressRunnable)
                    true
                }

                else -> false
            }
        }
        return button
    }

    private fun showGlassMenu(activity: Activity, sourceApp: String) {
        if (activity.isFinishing || activity.isDestroyed) return
        val isHeyTap = sourceApp == RehabBridgeSerializer.SOURCE_HEYTAP
        val appName = if (isHeyTap) "欢太健康" else "Zepp Life"
        val config = BridgeConfigStore.loadFromHookedApp(activity.applicationContext)

        val actions = ArrayList<LiquidGlassUi.GlassAction>()
        actions.add(
            LiquidGlassUi.GlassAction(
                title = "同步到训练助手 (Rehab)",
                subtitle = "生成 rehab-health-bridge-v1 轻量包并一键分享导入",
                primary = true
            ) {
                runExportTask(activity, "正在生成 Rehab 桥接包...", shareImmediately = true) {
                    if (isHeyTap) {
                        HeyTapSqlCipherBridge.executeCommand(activity.applicationContext, HeyTapSqlCipherBridge.CMD_EXPORT_BRIDGE)
                    } else {
                        ZeppDataExporter.exportForRehabJson(activity.applicationContext, config.includeWorkouts)
                    }
                }
            }
        )

        actions.add(
            LiquidGlassUi.GlassAction(
                title = "预览已解析数据（导出前核对）",
                subtitle = "查看运动、每日活动、体重与 Rehab 桥接 JSON 样例"
            ) {
                runPreviewTask(activity, isHeyTap, config)
            }
        )

        if (config.hasValidCloudConfig()) {
            actions.add(
                LiquidGlassUi.GlassAction(
                    title = "立即上传到云端收件箱",
                    subtitle = "推送至 ${config.cloudMode.label} 隔离收件箱（不修改主同步清单）"
                ) {
                    runMessageTask(activity, "正在上传至云端收件箱...", "云端收件箱同步结果") {
                        if (isHeyTap) {
                            HeyTapSqlCipherBridge.triggerCloudSyncNow(activity.applicationContext)
                        } else {
                            AutoSyncManager.uploadNow(activity.applicationContext, sourceApp, zeppAutoSyncHooks).message
                        }
                    }
                }
            )
        }

        actions.add(
            LiquidGlassUi.GlassAction(
                title = "导出体重数据 (CSV - Excel 兼容)",
                subtitle = "UTF-8 BOM，含体重、BMI 与体成分字段"
            ) {
                runExportTask(activity, "正在导出体重 CSV...", shareImmediately = false) {
                    if (isHeyTap) {
                        HeyTapSqlCipherBridge.executeCommand(activity.applicationContext, HeyTapSqlCipherBridge.CMD_EXPORT_WEIGHT_CSV)
                    } else {
                        ZeppDataExporter.exportWeightCsv(activity.applicationContext)
                    }
                }
            }
        )

        actions.add(
            LiquidGlassUi.GlassAction(
                title = "导出体重数据 (JSON)",
                subtitle = "结构化个人体重与体成分 JSON 文件"
            ) {
                runExportTask(activity, "正在导出体重 JSON...", shareImmediately = false) {
                    if (isHeyTap) {
                        HeyTapSqlCipherBridge.executeCommand(activity.applicationContext, HeyTapSqlCipherBridge.CMD_EXPORT_WEIGHT_JSON)
                    } else {
                        ZeppDataExporter.exportWeightJson(activity.applicationContext)
                    }
                }
            }
        )

        actions.add(
            LiquidGlassUi.GlassAction(
                title = "导出全部个人健康与运动数据 (ZIP)",
                subtitle = if (isHeyTap) "包含体重、运动、力量动作、睡眠、心率等" else "包含体重、每日活动、睡眠、运动轨迹、心率等"
            ) {
                runExportTask(activity, "正在打包全部健康数据...", shareImmediately = false) {
                    if (isHeyTap) {
                        HeyTapSqlCipherBridge.executeCommand(activity.applicationContext, HeyTapSqlCipherBridge.CMD_EXPORT_ALL_ZIP)
                    } else {
                        ZeppDataExporter.exportAllHealthDataZip(activity.applicationContext)
                    }
                }
            }
        )

        if (!isHeyTap) {
            actions.add(
                LiquidGlassUi.GlassAction(
                    title = "备份全部原始 SQLite 数据库 (ZIP)",
                    subtitle = "仅含数据库文件（不含 shared_prefs 与登录凭据）"
                ) {
                    runExportTask(activity, "正在备份原始 SQLite 数据库...", shareImmediately = false) {
                        ZeppDataExporter.exportRawDatabasesZip(activity.applicationContext)
                    }
                }
            )
        }

        actions.add(
            LiquidGlassUi.GlassAction(
                title = "查看本地数据库与体重记录统计",
                subtitle = "检查可读取的表与日期范围"
            ) {
                runMessageTask(activity, "正在扫描本地数据库...", "本地数据库诊断", allowCopy = true) {
                    if (isHeyTap) {
                        HeyTapSqlCipherBridge.fetchStatsText(activity.applicationContext)
                    } else {
                        formatZeppStats(activity)
                    }
                }
            }
        )

        val lastStatus = BridgeConfigStore.loadStatusFromHookedApp(activity.applicationContext, sourceApp)
        val subtitleText = if (lastStatus != null) {
            val tsShort = ExportFormatUtils.formatDateTime(lastStatus.timestampMs).first.let {
                if (it.length >= 16) it.substring(5, 16) else it
            }
            val flag = if (lastStatus.ok) "成功" else "失败"
            "自动同步：${config.autoSyncMode.label}\n最近同步：[$flag] $tsShort · ${lastStatus.detail}"
        } else {
            "自动同步模式：${config.autoSyncMode.label} · 暂无自动同步记录"
        }

        LiquidGlassUi.showGlassActionSheet(
            activity = activity,
            title = "$appName · 健康数据桥",
            subtitle = subtitleText,
            badge = "v${BuildConfig.VERSION_NAME}",
            actions = actions,
            onHideSession = {
                sessionHidden = true
                detach(activity)
                Toast.makeText(activity, "已隐藏同步按钮（重启 App 恢复）", Toast.LENGTH_SHORT).show()
            }
        )
    }

    @Suppress("DEPRECATION")
    private fun runPreviewTask(
        activity: Activity,
        isHeyTap: Boolean,
        config: BridgeConfig
    ) {
        val progress = try {
            ProgressDialog.show(activity, "请稍候", "正在解析并生成数据预览...", true, false)
        } catch (_: Throwable) {
            null
        }
        executor.execute {
            try {
                val snapshot = if (isHeyTap) {
                    HeyTapSqlCipherBridge.fetchPreview(activity.applicationContext)
                } else {
                    val payload = ZeppDataExporter.buildBridgePayload(activity.applicationContext, includeWorkouts = true)
                    BridgePreviewBuilder.fromPayload(payload, maxItems = BridgePreviewBuilder.DEFAULT_MAX_ITEMS)
                }
                val hasCloud = config.hasValidCloudConfig()
                val primaryLabel = if (hasCloud) "立即上传云端" else "同步到训练助手 (Rehab)"
                mainHandler.post {
                    safeDismiss(progress)
                    LiquidGlassUi.showGlassPreviewSheet(
                        activity = activity,
                        snapshot = snapshot,
                        badge = "v${BuildConfig.VERSION_NAME}",
                        primaryActionLabel = primaryLabel,
                        onPrimaryAction = {
                            if (hasCloud) {
                                runMessageTask(activity, "正在上传至云端收件箱...", "云端收件箱同步结果") {
                                    if (isHeyTap) {
                                        HeyTapSqlCipherBridge.triggerCloudSyncNow(activity.applicationContext)
                                    } else {
                                        AutoSyncManager.uploadNow(activity.applicationContext, snapshot.sourceApp, zeppAutoSyncHooks).message
                                    }
                                }
                            } else {
                                runExportTask(activity, "正在生成 Rehab 桥接包...", shareImmediately = true) {
                                    if (isHeyTap) {
                                        HeyTapSqlCipherBridge.executeCommand(activity.applicationContext, HeyTapSqlCipherBridge.CMD_EXPORT_BRIDGE)
                                    } else {
                                        ZeppDataExporter.exportForRehabJson(activity.applicationContext, config.includeWorkouts)
                                    }
                                }
                            }
                        },
                        onCopySummary = {
                            val text = BridgePreviewBuilder.toCopyableText(snapshot)
                            val cm = activity.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                            cm?.setPrimaryClip(ClipData.newPlainText("health_bridge_preview", text))
                            Toast.makeText(activity, "已复制预览摘要", Toast.LENGTH_SHORT).show()
                        }
                    )
                }
            } catch (t: Throwable) {
                XposedBridge.log("[$TAG] preview failed: $t")
                mainHandler.post {
                    safeDismiss(progress)
                    LiquidGlassUi.showGlassMessageDialog(
                        activity,
                        "预览失败",
                        t.message ?: t.javaClass.simpleName
                    )
                }
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun runExportTask(
        activity: Activity,
        message: String,
        shareImmediately: Boolean,
        task: () -> ExportFileResult
    ) {
        val progress = try {
            ProgressDialog.show(activity, "请稍候", message, true, false)
        } catch (_: Throwable) {
            null
        }
        executor.execute {
            try {
                val result = task()
                mainHandler.post {
                    safeDismiss(progress)
                    if (shareImmediately && result.uriString != null) {
                        shareExportedFile(activity, result)
                    } else {
                        showResultDialog(activity, result)
                    }
                }
            } catch (t: Throwable) {
                XposedBridge.log("[$TAG] export failed: $t")
                mainHandler.post {
                    safeDismiss(progress)
                    LiquidGlassUi.showGlassMessageDialog(
                        activity,
                        "导出失败",
                        t.message ?: t.javaClass.simpleName
                    )
                }
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun runMessageTask(
        activity: Activity,
        progressMessage: String,
        dialogTitle: String,
        allowCopy: Boolean = false,
        task: () -> String
    ) {
        val progress = try {
            ProgressDialog.show(activity, "请稍候", progressMessage, true, false)
        } catch (_: Throwable) {
            null
        }
        executor.execute {
            try {
                val text = task()
                mainHandler.post {
                    safeDismiss(progress)
                    LiquidGlassUi.showGlassMessageDialog(
                        activity = activity,
                        title = dialogTitle,
                        body = text,
                        primaryLabel = "确定",
                        secondaryLabel = if (allowCopy) "复制诊断信息" else null,
                        onSecondary = if (allowCopy) {
                            {
                                val cm = activity.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                                cm?.setPrimaryClip(ClipData.newPlainText("health_bridge_diag", text))
                                Toast.makeText(activity, "已复制诊断信息（仅含表名与行数）", Toast.LENGTH_SHORT).show()
                            }
                        } else null
                    )
                }
            } catch (t: Throwable) {
                mainHandler.post {
                    safeDismiss(progress)
                    LiquidGlassUi.showGlassMessageDialog(
                        activity,
                        "操作失败",
                        t.message ?: t.javaClass.simpleName
                    )
                }
            }
        }
    }

    private fun formatZeppStats(activity: Activity): String {
        val summaries = ZeppDataExporter.inspectDatabases(activity.applicationContext)
        if (summaries.isEmpty()) return "未发现任何本地数据库文件。"
        val totalWeight = summaries.sumOf { it.weightCount }
        val totalWorkouts = ZeppDataExporter.collectWorkouts(activity.applicationContext).size
        val totalDaily = ZeppDataExporter.collectDailyActivity(activity.applicationContext).size
        return buildString {
            append("[Zepp Life 主进程]\n")
            append("共发现 ").append(summaries.size).append(" 个 SQLite 数据库\n")
            append("可解析：体重 ").append(totalWeight).append(" 条 / 运动 ").append(totalWorkouts).append(" 条 / 每日活动 ").append(totalDaily).append(" 天\n\n")
            for (s in summaries) {
                append("• ").append(s.fileName)
                    .append(" (").append(ExportFormatUtils.formatBytes(s.sizeBytes)).append(")\n")
                if (s.weightCount > 0) {
                    append("   体重记录: ").append(s.weightCount)
                    if (s.earliestWeightDate != null && s.latestWeightDate != null) {
                        append(" [").append(s.earliestWeightDate).append(" ~ ").append(s.latestWeightDate).append("]")
                    }
                    append("\n")
                }
                val nonEmpty = s.tableRowCounts.entries.filter { it.value > 0 }.sortedByDescending { it.value }.take(15)
                if (nonEmpty.isNotEmpty()) {
                    append("   主要表: ").append(nonEmpty.joinToString(", ") { "${it.key}(${it.value})" }).append("\n")
                }
            }
        }.trim()
    }

    private fun showResultDialog(activity: Activity, result: ExportFileResult) {
        val msg = buildString {
            append(result.summary).append("\n\n")
            append("文件：").append(result.fileName).append("\n")
            append("大小：").append(ExportFormatUtils.formatBytes(result.sizeBytes)).append("\n")
            if (result.dateRange != null) {
                append("日期范围：").append(result.dateRange).append("\n")
            }
            append("保存位置：").append(result.displayPath)
        }
        val canShare = result.uriString != null
        LiquidGlassUi.showGlassMessageDialog(
            activity = activity,
            title = "导出完成",
            body = msg,
            primaryLabel = "确定",
            secondaryLabel = if (canShare) "分享文件" else null,
            onSecondary = if (canShare) {
                { shareExportedFile(activity, result) }
            } else null
        )
    }

    private fun shareExportedFile(activity: Activity, result: ExportFileResult) {
        val uriStr = result.uriString ?: return
        try {
            val intent = Intent(Intent.ACTION_SEND).apply {
                type = result.mimeType
                putExtra(Intent.EXTRA_STREAM, Uri.parse(uriStr))
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            activity.startActivity(Intent.createChooser(intent, "同步 / 分享到训练助手 (Rehab)"))
        } catch (t: Throwable) {
            Toast.makeText(activity, "打开分享面板失败: ${t.message}", Toast.LENGTH_SHORT).show()
        }
    }

    @Suppress("DEPRECATION")
    private fun safeDismiss(dialog: ProgressDialog?) {
        try {
            if (dialog != null && dialog.isShowing) dialog.dismiss()
        } catch (_: Throwable) {
        }
    }
}

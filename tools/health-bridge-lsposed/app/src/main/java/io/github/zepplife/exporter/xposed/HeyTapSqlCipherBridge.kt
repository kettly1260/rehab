package io.github.zepplife.exporter.xposed

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Handler
import android.os.Looper
import de.robv.android.xposed.XC_MethodHook
import de.robv.android.xposed.XposedBridge
import de.robv.android.xposed.XposedHelpers
import io.github.zepplife.exporter.config.BridgeConfigStore
import io.github.zepplife.exporter.export.BridgePreviewBuilder
import io.github.zepplife.exporter.export.BridgePreviewSnapshot
import io.github.zepplife.exporter.export.ExportFileResult
import io.github.zepplife.exporter.export.HeyTapDataExporter
import io.github.zepplife.exporter.export.RehabBridgeSerializer
import io.github.zepplife.exporter.sync.AutoSyncManager
import java.lang.ref.WeakReference
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

/**
 * Hooks HeyTap Health's SQLCipher SQLiteDatabase in both :SportDaemonService and main process.
 * Executes read-only exports inside the process holding the health/sport DB tables (NEVER
 * short-circuiting on unrelated auxiliary DBs in the main process) and bridges results via
 * package-private BroadcastReceiver with nonce correlation.
 */
object HeyTapSqlCipherBridge {
    private const val TAG = "HealthBridgeHeyTap"
    private const val HEYTAP_PKG = "com.heytap.health"
    private const val SQLCIPHER_DB_CLASS = "net.zetetic.database.sqlcipher.SQLiteDatabase"

    const val ACTION_CMD = "io.github.zepplife.exporter.HEYTAP_CMD"
    const val ACTION_RES = "io.github.zepplife.exporter.HEYTAP_RES"
    const val ACTION_SYNC_BANNER = "io.github.zepplife.exporter.HEYTAP_SYNC_BANNER"

    const val CMD_STATS = "stats"
    const val CMD_PREVIEW = "preview"
    const val CMD_EXPORT_BRIDGE = "export_bridge"
    const val CMD_EXPORT_WEIGHT_CSV = "export_weight_csv"
    const val CMD_EXPORT_WEIGHT_JSON = "export_weight_json"
    const val CMD_EXPORT_ALL_ZIP = "export_all_zip"
    const val CMD_CLOUD_SYNC_NOW = "cloud_sync_now"
    const val CMD_AUTO_CHECK = "auto_check"

    private const val MAIN_NUDGE_THROTTLE_MS = 15 * 60_000L

    private val openDatabases = ConcurrentHashMap<String, WeakReference<Any>>()
    private val seenDbIdentity = ConcurrentHashMap<Int, Boolean>()
    private val lastMainNudgeMs = AtomicLong(0L)
    private val worker = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())

    @Volatile
    private var hookedClassLoader = false

    @Volatile
    private var receiverRegistered = false

    @Volatile
    private var mainBannerReceiverRegistered = false

    @Volatile
    private var currentProcessLabel = "unknown"

    @Volatile
    private var appContextRef: WeakReference<Context>? = null

    val autoSyncHooks = AutoSyncManager.SourceHooks(
        readWatermark = { HeyTapDataExporter.readWatermark(activeDatabases()) },
        buildPayload = { ctx, includeWorkouts ->
            HeyTapDataExporter.buildBridgePayload(ctx, activeDatabases(), includeWorkouts)
        },
        exportBridgeFile = { ctx, includeWorkouts ->
            HeyTapDataExporter.exportForRehabJson(ctx, activeDatabases(), includeWorkouts)
        },
        onAutoSyncAlert = { ok, title, detail -> broadcastSyncBanner(ok, title, detail) }
    )

    private fun broadcastSyncBanner(ok: Boolean, title: String, detail: String) {
        if (currentProcessLabel == "main") {
            ExportOverlayController.showSyncPopupBanner(ok, title, detail)
            return
        }
        val ctx = appContextRef?.get() ?: return
        try {
            ctx.sendBroadcast(Intent(ACTION_SYNC_BANNER).apply {
                setPackage(HEYTAP_PKG)
                putExtra("ok", ok)
                putExtra("title", title)
                putExtra("detail", detail)
            })
        } catch (_: Throwable) {
        }
    }

    fun installHooks(classLoader: ClassLoader, isDaemonProcess: Boolean) {
        currentProcessLabel = if (isDaemonProcess) ":SportDaemonService" else "main"
        if (hookedClassLoader) return
        hookedClassLoader = true
        try {
            val dbClass = XposedHelpers.findClass(SQLCIPHER_DB_CLASS, classLoader)
            val resultCapture = object : XC_MethodHook() {
                override fun afterHookedMethod(param: MethodHookParam) {
                    param.result?.let { captureIfNew(it, isDaemonProcess) }
                }
            }
            XposedBridge.hookAllMethods(dbClass, "openDatabase", resultCapture)
            XposedBridge.hookAllMethods(dbClass, "openOrCreateDatabase", resultCapture)

            val selfCapture = object : XC_MethodHook() {
                override fun afterHookedMethod(param: MethodHookParam) {
                    param.thisObject?.let { captureIfNew(it, isDaemonProcess) }
                }
            }
            for (m in listOf("open", "query", "rawQuery")) {
                try {
                    XposedBridge.hookAllMethods(dbClass, m, selfCapture)
                } catch (_: Throwable) {
                }
            }

            if (isDaemonProcess) {
                val writeHook = object : XC_MethodHook() {
                    override fun afterHookedMethod(param: MethodHookParam) {
                        val db = param.thisObject ?: return
                        captureIfNew(db, isDaemonProcess = true)
                        val ctx = appContextRef?.get() ?: return
                        AutoSyncManager.notifyPossibleWrite(ctx, RehabBridgeSerializer.SOURCE_HEYTAP, autoSyncHooks)
                    }
                }
                for (methodName in listOf("endTransaction", "insertWithOnConflict", "replaceWithOnConflict")) {
                    try {
                        XposedBridge.hookAllMethods(dbClass, methodName, writeHook)
                    } catch (_: Throwable) {
                    }
                }
            }
            XposedBridge.log("[$TAG] Hooked SQLCipher in daemon=$isDaemonProcess")
        } catch (t: Throwable) {
            XposedBridge.log("[$TAG] SQLCipher hook unavailable (daemon=$isDaemonProcess): $t")
        }
    }

    fun ensureContextAndReceiver(context: Context, isDaemonProcess: Boolean) {
        val appCtx = context.applicationContext ?: context
        appContextRef = WeakReference(appCtx)
        if (!isDaemonProcess) {
            if (!mainBannerReceiverRegistered) {
                mainBannerReceiverRegistered = true
                val bannerReceiver = object : BroadcastReceiver() {
                    override fun onReceive(ctx: Context, intent: Intent) {
                        val ok = intent.getBooleanExtra("ok", false)
                        val title = intent.getStringExtra("title") ?: ""
                        val detail = intent.getStringExtra("detail") ?: ""
                        if (title.isNotBlank()) {
                            ExportOverlayController.showSyncPopupBanner(ok, title, detail)
                        }
                    }
                }
                val bannerFilter = IntentFilter(ACTION_SYNC_BANNER)
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        appCtx.registerReceiver(bannerReceiver, bannerFilter, Context.RECEIVER_NOT_EXPORTED)
                    } else {
                        appCtx.registerReceiver(bannerReceiver, bannerFilter)
                    }
                } catch (t: Throwable) {
                    mainBannerReceiverRegistered = false
                    XposedBridge.log("[$TAG] registerBannerReceiver failed: $t")
                }
            }
            return
        }
        if (receiverRegistered) return
        receiverRegistered = true

        val receiver = object : BroadcastReceiver() {
            override fun onReceive(ctx: Context, intent: Intent) {
                val cmd = intent.getStringExtra("cmd") ?: return
                if (cmd == CMD_AUTO_CHECK) {
                    AutoSyncManager.notifyAppActive(ctx, RehabBridgeSerializer.SOURCE_HEYTAP, autoSyncHooks)
                    return
                }
                val nonce = intent.getStringExtra("nonce") ?: return
                worker.execute {
                    val reply = Intent(ACTION_RES).apply {
                        setPackage(HEYTAP_PKG)
                        putExtra("nonce", nonce)
                    }
                    try {
                        val dbs = activeDatabases()
                        when (cmd) {
                            CMD_STATS -> {
                                reply.putExtra("ok", true)
                                reply.putExtra("text", formatStats(dbs, ":SportDaemonService"))
                            }
                            CMD_PREVIEW -> {
                                val payload = HeyTapDataExporter.buildBridgePayload(ctx, dbs, includeWorkouts = true)
                                val snapshot = BridgePreviewBuilder.fromPayload(payload, maxItems = BridgePreviewBuilder.DEFAULT_MAX_ITEMS)
                                reply.putExtra("ok", true)
                                reply.putExtra("text", BridgePreviewBuilder.toJson(snapshot))
                            }
                            CMD_EXPORT_BRIDGE -> {
                                val cfg = BridgeConfigStore.loadFromHookedApp(ctx)
                                val res = HeyTapDataExporter.exportForRehabJson(ctx, dbs, cfg.includeWorkouts)
                                putResult(reply, res)
                            }
                            CMD_EXPORT_WEIGHT_CSV -> {
                                val res = HeyTapDataExporter.exportWeightCsv(ctx, dbs)
                                putResult(reply, res)
                            }
                            CMD_EXPORT_WEIGHT_JSON -> {
                                val res = HeyTapDataExporter.exportWeightJson(ctx, dbs)
                                putResult(reply, res)
                            }
                            CMD_EXPORT_ALL_ZIP -> {
                                val res = HeyTapDataExporter.exportAllHealthDataZip(ctx, dbs)
                                putResult(reply, res)
                            }
                            CMD_CLOUD_SYNC_NOW -> {
                                val res = AutoSyncManager.uploadNow(ctx, RehabBridgeSerializer.SOURCE_HEYTAP, autoSyncHooks)
                                reply.putExtra("ok", res.ok)
                                reply.putExtra("text", res.message)
                            }
                        }
                    } catch (t: Throwable) {
                        reply.putExtra("ok", false)
                        reply.putExtra("error", t.message ?: t.javaClass.simpleName)
                    }
                    ctx.sendBroadcast(reply)
                }
            }
        }
        val filter = IntentFilter(ACTION_CMD)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                appCtx.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                appCtx.registerReceiver(receiver, filter)
            }
        } catch (t: Throwable) {
            receiverRegistered = false
            XposedBridge.log("[$TAG] registerReceiver failed: $t")
        }
    }

    fun activeDatabases(): List<Any> {
        val list = ArrayList<Any>()
        val it = openDatabases.entries.iterator()
        while (it.hasNext()) {
            val entry = it.next()
            val db = entry.value.get()
            if (db == null || !HeyTapDataExporter.isDatabaseOpen(db)) {
                it.remove()
            } else {
                list.add(db)
            }
        }
        return list
    }

    fun executeCommand(context: Context, cmd: String): ExportFileResult {
        val local = activeDatabases()
        if (HeyTapDataExporter.hasHealthTables(local)) {
            val cfg = BridgeConfigStore.loadFromHookedApp(context)
            return when (cmd) {
                CMD_EXPORT_BRIDGE -> HeyTapDataExporter.exportForRehabJson(context, local, cfg.includeWorkouts)
                CMD_EXPORT_WEIGHT_CSV -> HeyTapDataExporter.exportWeightCsv(context, local)
                CMD_EXPORT_WEIGHT_JSON -> HeyTapDataExporter.exportWeightJson(context, local)
                CMD_EXPORT_ALL_ZIP -> HeyTapDataExporter.exportAllHealthDataZip(context, local)
                else -> throw IllegalArgumentException("Unsupported command: $cmd")
            }
        }
        val timeoutSec = when (cmd) {
            CMD_EXPORT_ALL_ZIP -> 120L
            CMD_EXPORT_BRIDGE -> 45L
            else -> 30L
        }
        val intent = requestDaemon(context, cmd, timeoutSec = timeoutSec)
        if (!intent.getBooleanExtra("ok", false)) {
            throw IllegalStateException(intent.getStringExtra("error") ?: "欢太健康数据服务未就绪，请先打开首页或运动页面后再试")
        }
        return ExportFileResult(
            fileName = intent.getStringExtra("fileName") ?: "",
            displayPath = intent.getStringExtra("displayPath") ?: "",
            uriString = intent.getStringExtra("uriString"),
            mimeType = intent.getStringExtra("mimeType") ?: "application/octet-stream",
            sizeBytes = intent.getLongExtra("sizeBytes", 0L),
            recordCount = intent.getIntExtra("recordCount", 0),
            dateRange = intent.getStringExtra("dateRange"),
            summary = intent.getStringExtra("summary") ?: ""
        )
    }

    fun fetchStatsText(context: Context): String {
        val localReport = formatStats(activeDatabases(), "主进程 ($currentProcessLabel)")
        val daemonReport = try {
            val intent = requestDaemon(context, CMD_STATS, timeoutSec = 10L)
            if (intent.getBooleanExtra("ok", false)) {
                intent.getStringExtra("text") ?: "守护进程返回为空"
            } else {
                "守护进程错误：${intent.getStringExtra("error") ?: "未知"}"
            }
        } catch (t: Throwable) {
            "守护进程未响应：${t.message ?: t.javaClass.simpleName}"
        }
        return "$localReport\n\n────────────\n$daemonReport"
    }

    fun fetchPreview(context: Context): BridgePreviewSnapshot {
        val local = activeDatabases()
        if (HeyTapDataExporter.hasHealthTables(local)) {
            val payload = HeyTapDataExporter.buildBridgePayload(context, local, includeWorkouts = true)
            return BridgePreviewBuilder.fromPayload(payload, maxItems = BridgePreviewBuilder.DEFAULT_MAX_ITEMS)
        }
        val intent = requestDaemon(context, CMD_PREVIEW, timeoutSec = 20L)
        if (!intent.getBooleanExtra("ok", false)) {
            throw IllegalStateException(intent.getStringExtra("error") ?: "获取预览数据失败")
        }
        val json = intent.getStringExtra("text") ?: throw IllegalStateException("预览数据返回为空")
        return BridgePreviewBuilder.fromJson(json)
    }

    fun triggerCloudSyncNow(context: Context): String {
        val local = activeDatabases()
        if (HeyTapDataExporter.hasHealthTables(local)) {
            return AutoSyncManager.uploadNow(context, RehabBridgeSerializer.SOURCE_HEYTAP, autoSyncHooks).message
        }
        val intent = requestDaemon(context, CMD_CLOUD_SYNC_NOW, timeoutSec = 45L)
        return intent.getStringExtra("text")
            ?: intent.getStringExtra("error")
            ?: "未收到数据服务响应"
    }

    private fun requestDaemon(context: Context, cmd: String, timeoutSec: Long): Intent {
        val appCtx = context.applicationContext ?: context
        val nonce = UUID.randomUUID().toString()
        val latch = CountDownLatch(1)
        val resultRef = AtomicReference<Intent?>(null)

        val receiver = object : BroadcastReceiver() {
            override fun onReceive(c: Context, intent: Intent) {
                if (intent.getStringExtra("nonce") == nonce) {
                    resultRef.set(intent)
                    latch.countDown()
                }
            }
        }
        val filter = IntentFilter(ACTION_RES)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            appCtx.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            appCtx.registerReceiver(receiver, filter)
        }
        try {
            val req = Intent(ACTION_CMD).apply {
                setPackage(HEYTAP_PKG)
                putExtra("cmd", cmd)
                putExtra("nonce", nonce)
            }
            appCtx.sendBroadcast(req)
            val ok = latch.await(timeoutSec, TimeUnit.SECONDS)
            if (!ok) {
                throw IllegalStateException("等待 :SportDaemonService 响应超时（${timeoutSec}s）")
            }
            return resultRef.get() ?: throw IllegalStateException("未收到有效响应")
        } finally {
            mainHandler.post {
                try {
                    appCtx.unregisterReceiver(receiver)
                } catch (_: Throwable) {
                }
            }
        }
    }

    fun nudgeAutoSyncFromMain(context: Context) {
        val now = System.currentTimeMillis()
        val prev = lastMainNudgeMs.get()
        if (now - prev < MAIN_NUDGE_THROTTLE_MS) return
        if (!lastMainNudgeMs.compareAndSet(prev, now)) return
        val appCtx = context.applicationContext ?: context
        try {
            appCtx.sendBroadcast(Intent(ACTION_CMD).apply {
                setPackage(HEYTAP_PKG)
                putExtra("cmd", CMD_AUTO_CHECK)
            })
        } catch (_: Throwable) {
        }
    }

    private fun captureIfNew(db: Any, isDaemonProcess: Boolean) {
        val id = System.identityHashCode(db)
        if (seenDbIdentity.containsKey(id)) return
        recordDatabase(db, id, isDaemonProcess)
    }

    private fun recordDatabase(db: Any, identity: Int, isDaemonProcess: Boolean) {
        val path = HeyTapDataExporter.getDatabasePath(db)
        if (path.isNotBlank() && HeyTapDataExporter.isDatabaseOpen(db)) {
            openDatabases[path] = WeakReference(db)
            seenDbIdentity[identity] = true
            if (isDaemonProcess && path.endsWith("database.db", ignoreCase = true)) {
                appContextRef?.get()?.let { ctx ->
                    AutoSyncManager.notifyAppActive(ctx, RehabBridgeSerializer.SOURCE_HEYTAP, autoSyncHooks)
                }
            }
        }
    }

    private fun formatStats(databases: List<Any>, processLabel: String): String {
        val summaries = HeyTapDataExporter.inspectDatabases(databases)
        val hasTarget = HeyTapDataExporter.hasHealthTables(databases)
        val parsedWeights = if (hasTarget) HeyTapDataExporter.collectUsersAndWeights(databases).second.size else 0
        val parsedWorkouts = if (hasTarget) HeyTapDataExporter.collectWorkouts(databases).size else 0
        val parsedDaily = if (hasTarget) HeyTapDataExporter.collectDailyActivity(databases).size else 0
        return buildString {
            append("[").append(processLabel).append("]\n")
            append("已捕获加密库：").append(databases.size).append(" 个")
            append(if (hasTarget) " · 含体重/运动主表\n" else " · 无体重/运动主表\n")
            if (hasTarget) {
                append("可解析：体重 ").append(parsedWeights).append(" 条 / 运动 ").append(parsedWorkouts).append(" 条 / 每日活动 ").append(parsedDaily).append(" 天\n")
            }
            for (s in summaries) {
                append("\n• ").append(s.fileName)
                if (s.weightCount > 0) {
                    append(" [体重 ").append(s.weightCount)
                    if (s.earliestWeightDate != null && s.latestWeightDate != null) {
                        append(": ").append(s.earliestWeightDate).append("~").append(s.latestWeightDate)
                    }
                    append("]")
                }
                val top = s.tableRowCounts.entries
                    .filter { it.value > 0 }
                    .sortedByDescending { it.value }
                    .take(25)
                if (top.isNotEmpty()) {
                    append("\n  表(").append(s.tableRowCounts.count { it.value > 0 }).append("非空): ")
                    append(top.joinToString(", ") { "${it.key}(${it.value})" })
                } else {
                    append("\n  无非空用户表")
                }
            }
        }.trim()
    }

    private fun putResult(intent: Intent, res: ExportFileResult) {
        intent.putExtra("ok", true)
        intent.putExtra("fileName", res.fileName)
        intent.putExtra("displayPath", res.displayPath)
        intent.putExtra("uriString", res.uriString)
        intent.putExtra("mimeType", res.mimeType)
        intent.putExtra("sizeBytes", res.sizeBytes)
        intent.putExtra("recordCount", res.recordCount)
        intent.putExtra("dateRange", res.dateRange)
        intent.putExtra("summary", res.summary)
    }
}

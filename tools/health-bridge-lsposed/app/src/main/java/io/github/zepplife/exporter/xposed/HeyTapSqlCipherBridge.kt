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
import io.github.zepplife.exporter.export.ExportFileResult
import io.github.zepplife.exporter.export.ExportFormatUtils
import io.github.zepplife.exporter.export.HeyTapDataExporter
import io.github.zepplife.exporter.export.RehabBridgeSerializer
import io.github.zepplife.exporter.sync.AutoSyncManager
import java.lang.ref.WeakReference
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * Hooks HeyTap Health's SQLCipher SQLiteDatabase in both :SportDaemonService and main process.
 * Executes read-only exports inside the process holding the decrypted DB handle and bridges
 * results back to the UI process via package-private BroadcastReceiver with nonce correlation.
 */
object HeyTapSqlCipherBridge {
    private const val TAG = "HealthBridgeHeyTap"
    private const val HEYTAP_PKG = "com.heytap.health"
    private const val SQLCIPHER_DB_CLASS = "net.zetetic.database.sqlcipher.SQLiteDatabase"

    const val ACTION_CMD = "io.github.zepplife.exporter.HEYTAP_CMD"
    const val ACTION_RES = "io.github.zepplife.exporter.HEYTAP_RES"

    const val CMD_STATS = "stats"
    const val CMD_EXPORT_BRIDGE = "export_bridge"
    const val CMD_EXPORT_WEIGHT_CSV = "export_weight_csv"
    const val CMD_EXPORT_WEIGHT_JSON = "export_weight_json"
    const val CMD_EXPORT_ALL_ZIP = "export_all_zip"
    const val CMD_CLOUD_SYNC_NOW = "cloud_sync_now"

    private val openDatabases = ConcurrentHashMap<String, WeakReference<Any>>()
    private val worker = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())

    @Volatile
    private var hookedClassLoader = false

    @Volatile
    private var receiverRegistered = false

    @Volatile
    private var appContextRef: WeakReference<Context>? = null

    val autoSyncHooks = AutoSyncManager.SourceHooks(
        readWatermark = { HeyTapDataExporter.readWatermark(activeDatabases()) },
        buildPayload = { ctx, includeWorkouts ->
            HeyTapDataExporter.buildBridgePayload(ctx, activeDatabases(), includeWorkouts)
        },
        exportBridgeFile = { ctx, includeWorkouts ->
            HeyTapDataExporter.exportForRehabJson(ctx, activeDatabases(), includeWorkouts)
        }
    )

    fun installHooks(classLoader: ClassLoader, isDaemonProcess: Boolean) {
        if (!hookedClassLoader) {
            hookedClassLoader = true
            try {
                val dbClass = XposedHelpers.findClass(SQLCIPHER_DB_CLASS, classLoader)
                XposedBridge.hookAllMethods(dbClass, "openDatabase", object : XC_MethodHook() {
                    override fun afterHookedMethod(param: MethodHookParam) {
                        val db = param.result ?: return
                        recordDatabase(db)
                    }
                })
                XposedBridge.hookAllMethods(dbClass, "openOrCreateDatabase", object : XC_MethodHook() {
                    override fun afterHookedMethod(param: MethodHookParam) {
                        val db = param.result ?: return
                        recordDatabase(db)
                    }
                })
                val writeHook = object : XC_MethodHook() {
                    override fun afterHookedMethod(param: MethodHookParam) {
                        val db = param.thisObject ?: return
                        recordDatabase(db)
                        val ctx = appContextRef?.get() ?: return
                        AutoSyncManager.scheduleCheck(ctx, RehabBridgeSerializer.SOURCE_HEYTAP, autoSyncHooks)
                    }
                }
                for (methodName in listOf("endTransaction", "insertWithOnConflict", "replaceWithOnConflict")) {
                    try {
                        XposedBridge.hookAllMethods(dbClass, methodName, writeHook)
                    } catch (_: Throwable) {
                    }
                }
                XposedBridge.log("[$TAG] Hooked SQLCipher in daemon=$isDaemonProcess")
            } catch (t: Throwable) {
                XposedBridge.log("[$TAG] SQLCipher hook unavailable (daemon=$isDaemonProcess): $t")
            }
        }
    }

    fun ensureContextAndReceiver(context: Context, isDaemonProcess: Boolean) {
        val appCtx = context.applicationContext ?: context
        appContextRef = WeakReference(appCtx)
        if (!isDaemonProcess || receiverRegistered) return
        receiverRegistered = true

        val receiver = object : BroadcastReceiver() {
            override fun onReceive(ctx: Context, intent: Intent) {
                val cmd = intent.getStringExtra("cmd") ?: return
                val nonce = intent.getStringExtra("nonce") ?: return
                worker.execute {
                    val reply = Intent(ACTION_RES).apply {
                        setPackage(HEYTAP_PKG)
                        putExtra("nonce", nonce)
                    }
                    try {
                        when (cmd) {
                            CMD_STATS -> {
                                val text = formatStats(activeDatabases())
                                reply.putExtra("ok", true)
                                reply.putExtra("text", text)
                            }
                            CMD_EXPORT_BRIDGE -> {
                                val cfg = BridgeConfigStore.loadFromHookedApp(ctx)
                                val res = HeyTapDataExporter.exportForRehabJson(ctx, activeDatabases(), cfg.includeWorkouts)
                                putResult(reply, res)
                            }
                            CMD_EXPORT_WEIGHT_CSV -> {
                                val res = HeyTapDataExporter.exportWeightCsv(ctx, activeDatabases())
                                putResult(reply, res)
                            }
                            CMD_EXPORT_WEIGHT_JSON -> {
                                val res = HeyTapDataExporter.exportWeightJson(ctx, activeDatabases())
                                putResult(reply, res)
                            }
                            CMD_EXPORT_ALL_ZIP -> {
                                val res = HeyTapDataExporter.exportAllHealthDataZip(ctx, activeDatabases())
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
        if (local.isNotEmpty()) {
            val cfg = BridgeConfigStore.loadFromHookedApp(context)
            return when (cmd) {
                CMD_EXPORT_BRIDGE -> HeyTapDataExporter.exportForRehabJson(context, local, cfg.includeWorkouts)
                CMD_EXPORT_WEIGHT_CSV -> HeyTapDataExporter.exportWeightCsv(context, local)
                CMD_EXPORT_WEIGHT_JSON -> HeyTapDataExporter.exportWeightJson(context, local)
                CMD_EXPORT_ALL_ZIP -> HeyTapDataExporter.exportAllHealthDataZip(context, local)
                else -> throw IllegalArgumentException("Unsupported command: $cmd")
            }
        }
        val intent = requestDaemon(context, cmd)
        if (!intent.getBooleanExtra("ok", false)) {
            throw IllegalStateException(intent.getStringExtra("error") ?: "欢太健康数据服务未就绪，请先打开首页或体脂页面后再试")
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
        val local = activeDatabases()
        if (local.isNotEmpty()) return formatStats(local)
        val intent = requestDaemon(context, CMD_STATS)
        if (!intent.getBooleanExtra("ok", false)) {
            throw IllegalStateException(intent.getStringExtra("error") ?: "欢太健康数据服务未就绪，请先进入体重/体脂页加载数据后重试")
        }
        return intent.getStringExtra("text") ?: "未发现可读取的数据库"
    }

    fun triggerCloudSyncNow(context: Context): String {
        val local = activeDatabases()
        if (local.isNotEmpty()) {
            return AutoSyncManager.uploadNow(context, RehabBridgeSerializer.SOURCE_HEYTAP, autoSyncHooks).message
        }
        val intent = requestDaemon(context, CMD_CLOUD_SYNC_NOW)
        return intent.getStringExtra("text")
            ?: intent.getStringExtra("error")
            ?: "未收到数据服务响应"
    }

    private fun requestDaemon(context: Context, cmd: String): Intent {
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
            val ok = latch.await(25L, TimeUnit.SECONDS)
            if (!ok) {
                throw IllegalStateException("等待欢太健康数据服务响应超时，请先在首页/体脂页刷新一次数据后重试")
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

    private fun recordDatabase(db: Any) {
        val path = HeyTapDataExporter.getDatabasePath(db)
        if (path.isNotBlank() && HeyTapDataExporter.isDatabaseOpen(db)) {
            openDatabases[path] = WeakReference(db)
        }
    }

    private fun formatStats(databases: List<Any>): String {
        val summaries = HeyTapDataExporter.inspectDatabases(databases)
        if (summaries.isEmpty()) {
            return "当前进程已捕获 ${databases.size} 个加密库连接，但未发现体重/运动表。\n请先进入欢太健康「体重 / 体脂」页面触发数据库加载后重试。"
        }
        val totalWeight = summaries.sumOf { it.weightCount }
        return buildString {
            append("共捕获 ").append(summaries.size).append(" 个欢太健康 SQLCipher 数据库\n")
            append("体重记录总数 (DBWeightBodyFatTable): ").append(totalWeight).append("\n\n")
            for (s in summaries) {
                append("• ").append(s.fileName).append("\n")
                if (s.weightCount > 0) {
                    append("   体重记录: ").append(s.weightCount)
                    if (s.earliestWeightDate != null && s.latestWeightDate != null) {
                        append(" [").append(s.earliestWeightDate).append(" ~ ").append(s.latestWeightDate).append("]")
                    }
                    append("\n")
                }
                val top = s.tableRowCounts.entries.filter { it.value > 0 }.sortedByDescending { it.value }.take(8)
                if (top.isNotEmpty()) {
                    append("   主要表: ").append(top.joinToString(", ") { "${it.key}(${it.value})" }).append("\n")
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

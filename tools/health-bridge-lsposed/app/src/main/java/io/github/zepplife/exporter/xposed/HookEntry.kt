package io.github.zepplife.exporter.xposed

import android.app.Activity
import android.app.Application
import android.database.sqlite.SQLiteDatabase
import de.robv.android.xposed.IXposedHookLoadPackage
import de.robv.android.xposed.XC_MethodHook
import de.robv.android.xposed.XC_MethodReplacement
import de.robv.android.xposed.XposedBridge
import de.robv.android.xposed.XposedHelpers
import de.robv.android.xposed.callbacks.XC_LoadPackage
import io.github.zepplife.exporter.export.RehabBridgeSerializer
import io.github.zepplife.exporter.sync.AutoSyncManager
import java.lang.ref.WeakReference

class HookEntry : IXposedHookLoadPackage {

    companion object {
        private const val SELF_PACKAGE = "io.github.zepplife.exporter"
        private const val ZEPP_PACKAGE = "com.xiaomi.hm.health"
        private const val HEYTAP_PACKAGE = "com.heytap.health"
        private const val TAG = "HealthBridgeLSPosed"

        private val ZEPP_ACTIVITIES = setOf(
            "com.xiaomi.hm.health.bodyfat.activity.WeightDetailActivity",
            "com.xiaomi.hm.health.bodyfat.activity.BodyFatDetailActivity",
            "com.xiaomi.hm.health.bodyfat.activity.BodyFatStatisticActivity",
            "com.xiaomi.hm.health.ui.SettingActivity",
            "com.xiaomi.hm.health.activity.ChannelMainTabActivity",
            "com.xiaomi.hm.health.activity.MainTabActivity"
        )

        private val HEYTAP_ACTIVITIES = setOf(
            "com.heytap.health.main.MainActivity",
            "com.heytap.health.bodyfat.activity.BodyFatDetailsActivity",
            "com.heytap.health.bodyfat.activity.BodyFatHistoryListActivity",
            "com.heytap.health.bodyfat.activity.BodyFatSingleDetailActivity",
            "com.heytap.health.bodyfat.activity.BodyCompositionDetailActivity"
        )

        @Volatile
        private var zeppContextRef: WeakReference<android.content.Context>? = null
    }

    override fun handleLoadPackage(lpparam: XC_LoadPackage.LoadPackageParam) {
        try {
            when (lpparam.packageName) {
                SELF_PACKAGE -> hookSelfStatus(lpparam)
                ZEPP_PACKAGE -> hookZeppLife(lpparam)
                HEYTAP_PACKAGE -> hookHeyTapHealth(lpparam)
            }
        } catch (t: Throwable) {
            XposedBridge.log("[$TAG] handleLoadPackage error (${lpparam.packageName}): $t")
        }
    }

    private fun hookSelfStatus(lpparam: XC_LoadPackage.LoadPackageParam) {
        XposedHelpers.findAndHookMethod(
            ModuleStatus::class.java.name,
            lpparam.classLoader,
            "isModuleActive",
            XC_MethodReplacement.returnConstant(true)
        )
    }

    private fun hookZeppLife(lpparam: XC_LoadPackage.LoadPackageParam) {
        if (lpparam.processName != ZEPP_PACKAGE) return
        XposedBridge.log("[$TAG] Hooking $ZEPP_PACKAGE")

        hookOverlayActivities(ZEPP_ACTIVITIES, RehabBridgeSerializer.SOURCE_ZEPP) { ctx ->
            val appCtx = ctx.applicationContext ?: ctx
            zeppContextRef = WeakReference(appCtx)
            AutoSyncManager.notifyAppActive(appCtx, RehabBridgeSerializer.SOURCE_ZEPP, ExportOverlayController.zeppAutoSyncHooks)
        }

        // Watch SQLite writes for automatic weight/workout sync (throttled in-memory inside AutoSyncManager).
        val writeHook = object : XC_MethodHook() {
            override fun afterHookedMethod(param: MethodHookParam) {
                val ctx = zeppContextRef?.get() ?: return
                val table = param.args.firstOrNull() as? String
                if (table != null &&
                    !table.equals("WEIGHT_INFOS", ignoreCase = true) &&
                    !table.equals("TRACKRECORD", ignoreCase = true) &&
                    !table.equals("DATE_DATA", ignoreCase = true)
                ) {
                    return
                }
                AutoSyncManager.notifyPossibleWrite(
                    ctx,
                    RehabBridgeSerializer.SOURCE_ZEPP,
                    ExportOverlayController.zeppAutoSyncHooks
                )
            }
        }
        try {
            XposedBridge.hookAllMethods(SQLiteDatabase::class.java, "insertWithOnConflict", writeHook)
            XposedBridge.hookAllMethods(SQLiteDatabase::class.java, "replaceOrThrow", writeHook)
            XposedBridge.hookAllMethods(SQLiteDatabase::class.java, "endTransaction", writeHook)
        } catch (t: Throwable) {
            XposedBridge.log("[$TAG] Zepp write hook error: $t")
        }
    }

    private fun hookHeyTapHealth(lpparam: XC_LoadPackage.LoadPackageParam) {
        val isDaemon = lpparam.processName.endsWith(":SportDaemonService")
        val isMain = lpparam.processName == HEYTAP_PACKAGE
        val isExtraWorker = lpparam.processName.endsWith(":transport") || lpparam.processName.endsWith(":once")
        if (!isDaemon && !isMain && !isExtraWorker) return

        XposedBridge.log("[$TAG] Hooking $HEYTAP_PACKAGE (process=${lpparam.processName})")
        HeyTapSqlCipherBridge.installHooks(lpparam.classLoader, isDaemon)

        XposedHelpers.findAndHookMethod(
            Application::class.java,
            "onCreate",
            object : XC_MethodHook() {
                override fun afterHookedMethod(param: MethodHookParam) {
                    val app = param.thisObject as? Application ?: return
                    HeyTapSqlCipherBridge.ensureContextAndReceiver(app, isDaemon)
                }
            }
        )

        if (isMain) {
            hookOverlayActivities(HEYTAP_ACTIVITIES, RehabBridgeSerializer.SOURCE_HEYTAP) { ctx ->
                HeyTapSqlCipherBridge.ensureContextAndReceiver(ctx, isDaemonProcess = false)
                HeyTapSqlCipherBridge.nudgeAutoSyncFromMain(ctx)
            }
        }
    }

    private fun hookOverlayActivities(
        targetNames: Set<String>,
        sourceApp: String,
        onContextReady: (android.content.Context) -> Unit
    ) {
        XposedHelpers.findAndHookMethod(
            Activity::class.java,
            "onPostResume",
            object : XC_MethodHook() {
                override fun afterHookedMethod(param: MethodHookParam) {
                    try {
                        val activity = param.thisObject as? Activity ?: return
                        ExportOverlayController.onActivityResumed(activity)
                        onContextReady(activity.applicationContext ?: activity)
                        if (activity.javaClass.name in targetNames ||
                            (sourceApp == RehabBridgeSerializer.SOURCE_HEYTAP &&
                                activity.javaClass.name.contains("BodyFat", ignoreCase = true))
                        ) {
                            ExportOverlayController.attachIfNeeded(activity, sourceApp)
                        }
                    } catch (t: Throwable) {
                        XposedBridge.log("[$TAG] onPostResume error: $t")
                    }
                }
            }
        )

        XposedHelpers.findAndHookMethod(
            Activity::class.java,
            "onPause",
            object : XC_MethodHook() {
                override fun beforeHookedMethod(param: MethodHookParam) {
                    try {
                        val activity = param.thisObject as? Activity ?: return
                        ExportOverlayController.onActivityPaused(activity)
                    } catch (t: Throwable) {
                        XposedBridge.log("[$TAG] onPause error: $t")
                    }
                }
            }
        )

        XposedHelpers.findAndHookMethod(
            Activity::class.java,
            "onDestroy",
            object : XC_MethodHook() {
                override fun beforeHookedMethod(param: MethodHookParam) {
                    try {
                        val activity = param.thisObject as? Activity ?: return
                        ExportOverlayController.detach(activity)
                    } catch (t: Throwable) {
                        XposedBridge.log("[$TAG] onDestroy error: $t")
                    }
                }
            }
        )
    }
}

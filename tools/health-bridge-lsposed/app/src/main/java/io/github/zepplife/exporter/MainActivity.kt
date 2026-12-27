package io.github.zepplife.exporter

import android.Manifest
import android.app.Activity
import android.content.ClipboardManager
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast
import io.github.zepplife.exporter.config.AutoSyncMode
import io.github.zepplife.exporter.config.BridgeConfig
import io.github.zepplife.exporter.config.BridgeConfigStore
import io.github.zepplife.exporter.config.CloudMode
import io.github.zepplife.exporter.config.SyncFrequency
import io.github.zepplife.exporter.export.ExportFormatUtils
import io.github.zepplife.exporter.export.RehabBridgeSerializer
import io.github.zepplife.exporter.sync.CloudInboxUploader
import io.github.zepplife.exporter.xposed.LiquidGlassUi
import io.github.zepplife.exporter.xposed.ModuleStatus
import java.util.concurrent.Executors

class MainActivity : Activity() {
    private val worker = Executors.newSingleThreadExecutor()

    private var selectedAutoMode = AutoSyncMode.LOCAL_NOTIFY
    private var selectedFrequency = SyncFrequency.ON_CHANGE
    private var selectedCloudMode = CloudMode.WEBDAV
    private lateinit var rehabUrlInput: EditText
    private lateinit var includeWorkoutsSwitch: Switch
    private lateinit var cloudNotifySwitch: Switch
    private lateinit var fallbackNotifySwitch: Switch
    private lateinit var davUrlInput: EditText
    private lateinit var davUserInput: EditText
    private lateinit var davPassInput: EditText
    private lateinit var davPathInput: EditText
    private lateinit var s3EndpointInput: EditText
    private lateinit var s3RegionInput: EditText
    private lateinit var s3BucketInput: EditText
    private lateinit var s3KeyInput: EditText
    private lateinit var s3SecretInput: EditText

    private lateinit var freqSection: LinearLayout
    private lateinit var localSection: LinearLayout
    private lateinit var cloudSection: LinearLayout
    private lateinit var davSection: LinearLayout
    private lateinit var s3Section: LinearLayout
    private lateinit var modeButtons: Map<AutoSyncMode, TextView>
    private lateinit var freqButtons: Map<SyncFrequency, TextView>
    private lateinit var cloudButtons: Map<CloudMode, TextView>
    private lateinit var statusView: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val isDark = LiquidGlassUi.isDarkMode(this)
        val d = resources.displayMetrics.density
        val cfg = BridgeConfigStore.loadLocal(this)
        selectedAutoMode = cfg.autoSyncMode
        selectedFrequency = cfg.syncFrequency
        selectedCloudMode = if (cfg.cloudMode == CloudMode.NONE) CloudMode.WEBDAV else cfg.cloudMode

        window.decorView.background = LiquidGlassUi.createAmbientBackground(isDark)

        val scroll = ScrollView(this).apply { isVerticalScrollBarEnabled = false }
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18f, d), dp(42f, d), dp(18f, d), dp(36f, d))
        }

        // Hero header card
        val active = ModuleStatus.isModuleActive()
        val heroCard = glassCard(d, isDark)
        heroCard.addView(TextView(this).apply {
            text = "健康数据同步桥 · Rehab"
            setTextColor(LiquidGlassUi.textPrimary(isDark))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 22f)
            typeface = Typeface.DEFAULT_BOLD
        })
        heroCard.addView(TextView(this).apply {
            text = if (active) {
                "LSPosed 模块已激活 (v${BuildConfig.VERSION_NAME}) · 支持 Zepp Life 与欢太健康"
            } else {
                "尚未在 LSPosed 激活 (v${BuildConfig.VERSION_NAME}) · 请勾选 Zepp Life 与欢太健康"
            }
            setTextColor(
                when {
                    active && isDark -> Color.parseColor("#7DD3FC")
                    active -> Color.parseColor("#0369A1")
                    else -> Color.parseColor("#DC2626")
                }
            )
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            setPadding(0, dp(6f, d), 0, dp(12f, d))
        })
        val launchRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        launchRow.addView(actionButton("打开 Zepp Life", d, isDark, primary = true) {
            launchPackage("com.xiaomi.hm.health", "Zepp Life")
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(8f, d) })
        launchRow.addView(actionButton("打开欢太健康", d, isDark, primary = false) {
            launchPackage("com.heytap.health", "欢太健康")
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        heroCard.addView(launchRow)
        root.addView(heroCard, cardParams(d))

        // Auto-sync settings card
        val syncCard = glassCard(d, isDark)
        syncCard.addView(sectionTitle("自动同步模式", d, isDark))
        syncCard.addView(sectionDesc("检测到两款软件写入新体重/运动后自动触发；纯本地 PWA 用户无需配置云端。", d, isDark))

        val segRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        modeButtons = AutoSyncMode.entries.associateWith { mode ->
            TextView(this).apply {
                text = when (mode) {
                    AutoSyncMode.OFF -> "仅手动"
                    AutoSyncMode.LOCAL_NOTIFY -> "纯本地通知"
                    AutoSyncMode.CLOUD_INBOX -> "云端自动"
                }
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                typeface = Typeface.DEFAULT_BOLD
                setPadding(dp(6f, d), dp(10f, d), dp(6f, d), dp(10f, d))
                setOnClickListener {
                    selectedAutoMode = mode
                    refreshModeVisibility(d, isDark)
                }
            }.also { btn ->
                segRow.addView(btn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                    if (mode != AutoSyncMode.CLOUD_INBOX) marginEnd = dp(6f, d)
                })
            }
        }
        syncCard.addView(segRow, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ).apply { topMargin = dp(8f, d); bottomMargin = dp(12f, d) })

        // Passive auto-sync frequency section
        freqSection = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        freqSection.addView(sectionDesc("零后台保活、零定时唤醒；仅在体重或运动发生变动时自动上传，无变动不耗流量。", d, isDark))
        val freqRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        freqButtons = SyncFrequency.entries.associateWith { freq ->
            TextView(this).apply {
                text = when (freq) {
                    SyncFrequency.ON_CHANGE -> "变动即传"
                    SyncFrequency.TWICE_DAILY -> "每日 2 次"
                    SyncFrequency.ONCE_DAILY -> "每日 1 次"
                }
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                typeface = Typeface.DEFAULT_BOLD
                setPadding(dp(6f, d), dp(9f, d), dp(6f, d), dp(9f, d))
                setOnClickListener {
                    selectedFrequency = freq
                    refreshModeVisibility(d, isDark)
                }
            }.also { btn ->
                freqRow.addView(btn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                    if (freq != SyncFrequency.ONCE_DAILY) marginEnd = dp(6f, d)
                })
            }
        }
        freqSection.addView(freqRow, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ).apply { bottomMargin = dp(8f, d) })
        freqSection.addView(actionButton("请求 / 检查通知权限（Android 13+）", d, isDark, primary = false) {
            requestNotificationPermissionIfNeeded()
        }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(10f, d)
        })
        syncCard.addView(freqSection)

        // Local notify section
        localSection = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        localSection.addView(sectionDesc("纯本地模式：新数据仅编码进浏览器 #bridge= 锚点（不会上传到服务器），点通知直达训练助手 PWA。", d, isDark))
        rehabUrlInput = glassInput("训练助手 PWA 地址", cfg.rehabUrl, d, isDark)
        localSection.addView(rehabUrlInput)
        syncCard.addView(localSection)

        // Cloud inbox section
        cloudSection = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        cloudSection.addView(sectionDesc("仅写入独立收件箱目录，绝不修改 Rehab 主同步 manifest.json 或历史快照。", d, isDark))
        cloudSection.addView(actionButton("从剪贴板导入 Rehab 配置", d, isDark, primary = false) {
            importPairingFromClipboard(d, isDark)
        }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(6f, d)
            bottomMargin = dp(10f, d)
        })

        val cloudSeg = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        cloudButtons = listOf(CloudMode.WEBDAV, CloudMode.S3).associateWith { cm ->
            TextView(this).apply {
                text = cm.label
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                typeface = Typeface.DEFAULT_BOLD
                setPadding(dp(8f, d), dp(9f, d), dp(8f, d), dp(9f, d))
                setOnClickListener {
                    selectedCloudMode = cm
                    refreshModeVisibility(d, isDark)
                }
            }.also { btn ->
                cloudSeg.addView(btn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                    if (cm == CloudMode.WEBDAV) marginEnd = dp(8f, d)
                })
            }
        }
        cloudSection.addView(cloudSeg, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ).apply { bottomMargin = dp(10f, d) })

        davSection = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        davUrlInput = glassInput("WebDAV 地址 (如 https://dav.example.com)", cfg.davUrl, d, isDark)
        davUserInput = glassInput("用户名", cfg.davUser, d, isDark)
        davPassInput = glassInput("密码 / 应用专用密码", cfg.davPass, d, isDark, password = true)
        davPathInput = glassInput("远程目录 / 文件 (与 Rehab 相同)", cfg.davPath, d, isDark)
        davSection.addView(davUrlInput)
        davSection.addView(davUserInput)
        davSection.addView(davPassInput)
        davSection.addView(davPathInput)
        cloudSection.addView(davSection)

        s3Section = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        s3EndpointInput = glassInput("S3 Endpoint (如 https://xxx.r2.cloudflarestorage.com)", cfg.s3Endpoint, d, isDark)
        s3RegionInput = glassInput("Region (如 auto / us-east-1)", cfg.s3Region, d, isDark)
        s3BucketInput = glassInput("Bucket", cfg.s3Bucket, d, isDark)
        s3KeyInput = glassInput("Access Key", cfg.s3Key, d, isDark)
        s3SecretInput = glassInput("Secret Key", cfg.s3Secret, d, isDark, password = true)
        s3Section.addView(s3EndpointInput)
        s3Section.addView(s3RegionInput)
        s3Section.addView(s3BucketInput)
        s3Section.addView(s3KeyInput)
        s3Section.addView(s3SecretInput)
        cloudSection.addView(s3Section)

        cloudNotifySwitch = Switch(this).apply {
            text = "云端自动上传结果弹窗通知（成功与失败均提醒）"
            isChecked = cfg.cloudNotify
            setTextColor(LiquidGlassUi.textPrimary(isDark))
            setPadding(0, dp(8f, d), 0, dp(2f, d))
        }
        cloudSection.addView(cloudNotifySwitch)

        fallbackNotifySwitch = Switch(this).apply {
            text = "云端上传失败时降级发本地通知"
            isChecked = cfg.fallbackNotify
            setTextColor(LiquidGlassUi.textPrimary(isDark))
            setPadding(0, dp(4f, d), 0, dp(4f, d))
        }
        cloudSection.addView(fallbackNotifySwitch)

        cloudSection.addView(actionButton("测试云端收件箱连接", d, isDark, primary = false) {
            val candidate = readCurrentConfig()
            Toast.makeText(this, "正在测试连接...", Toast.LENGTH_SHORT).show()
            worker.execute {
                val res = CloudInboxUploader.testConnection(candidate)
                runOnUiThread {
                    LiquidGlassUi.showGlassMessageDialog(
                        this,
                        if (res.ok) "连接成功" else "连接失败",
                        res.message
                    )
                }
            }
        }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(8f, d)
        })
        syncCard.addView(cloudSection)

        includeWorkoutsSwitch = Switch(this).apply {
            text = "同步时同时包含运动记录"
            isChecked = cfg.includeWorkouts
            setTextColor(LiquidGlassUi.textPrimary(isDark))
            setPadding(0, dp(10f, d), 0, dp(10f, d))
        }
        syncCard.addView(includeWorkoutsSwitch)

        syncCard.addView(actionButton("保存设置", d, isDark, primary = true) {
            val saved = readCurrentConfig()
            BridgeConfigStore.saveLocal(this, saved)
            Toast.makeText(this, "已保存（${saved.autoSyncMode.label}）", Toast.LENGTH_SHORT).show()
        })
        root.addView(syncCard, cardParams(d))

        // Sync status card
        val statusCard = glassCard(d, isDark)
        statusCard.addView(sectionTitle("最近同步状态", d, isDark))
        statusView = TextView(this).apply {
            setTextColor(LiquidGlassUi.textSecondary(isDark))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            setLineSpacing(dp(4f, d).toFloat(), 1f)
            setPadding(0, dp(6f, d), 0, 0)
        }
        statusCard.addView(statusView)
        root.addView(statusCard, cardParams(d))

        scroll.addView(root)
        setContentView(scroll)

        refreshModeVisibility(d, isDark)
        refreshStatusText()
        if (cfg.autoSyncMode != AutoSyncMode.OFF && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1001)
            }
        }
    }

    override fun onResume() {
        super.onResume()
        if (::statusView.isInitialized) refreshStatusText()
    }

    private fun refreshModeVisibility(d: Float, isDark: Boolean) {
        for ((mode, btn) in modeButtons) {
            val active = mode == selectedAutoMode
            btn.background = LiquidGlassUi.createGlassCardDrawable(d, isDark, primary = active)
            btn.setTextColor(if (active) Color.WHITE else LiquidGlassUi.textSecondary(isDark))
        }
        for ((freq, btn) in freqButtons) {
            val active = freq == selectedFrequency
            btn.background = LiquidGlassUi.createGlassCardDrawable(d, isDark, primary = active)
            btn.setTextColor(if (active) Color.WHITE else LiquidGlassUi.textSecondary(isDark))
        }
        for ((cm, btn) in cloudButtons) {
            val active = cm == selectedCloudMode
            btn.background = LiquidGlassUi.createGlassCardDrawable(d, isDark, primary = active)
            btn.setTextColor(if (active) Color.WHITE else LiquidGlassUi.textSecondary(isDark))
        }
        freqSection.visibility = if (selectedAutoMode != AutoSyncMode.OFF) View.VISIBLE else View.GONE
        localSection.visibility = if (selectedAutoMode == AutoSyncMode.LOCAL_NOTIFY) View.VISIBLE else View.GONE
        cloudSection.visibility = if (selectedAutoMode == AutoSyncMode.CLOUD_INBOX) View.VISIBLE else View.GONE
        davSection.visibility = if (selectedCloudMode == CloudMode.WEBDAV) View.VISIBLE else View.GONE
        s3Section.visibility = if (selectedCloudMode == CloudMode.S3) View.VISIBLE else View.GONE
    }

    private fun readCurrentConfig(): BridgeConfig {
        val cloudMode = if (selectedAutoMode == AutoSyncMode.CLOUD_INBOX) selectedCloudMode else CloudMode.NONE
        return BridgeConfig(
            autoSyncMode = selectedAutoMode,
            syncFrequency = selectedFrequency,
            rehabUrl = rehabUrlInput.text.toString().trim().ifBlank { BridgeConfig.DEFAULT_REHAB_URL },
            includeWorkouts = includeWorkoutsSwitch.isChecked,
            cloudNotify = cloudNotifySwitch.isChecked,
            fallbackNotify = fallbackNotifySwitch.isChecked,
            cloudMode = cloudMode,
            davUrl = davUrlInput.text.toString().trim(),
            davUser = davUserInput.text.toString().trim(),
            davPass = davPassInput.text.toString(),
            davPath = davPathInput.text.toString().trim(),
            s3Endpoint = s3EndpointInput.text.toString().trim(),
            s3Region = s3RegionInput.text.toString().trim(),
            s3Bucket = s3BucketInput.text.toString().trim(),
            s3Key = s3KeyInput.text.toString().trim(),
            s3Secret = s3SecretInput.text.toString()
        )
    }

    private fun importPairingFromClipboard(d: Float, isDark: Boolean) {
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        val raw = cm?.primaryClip?.getItemAt(0)?.coerceToText(this)?.toString()
        val parsed = BridgeConfig.fromRehabClipboardJson(raw, readCurrentConfig())
        if (parsed == null) {
            Toast.makeText(this, "剪贴板中未检测到有效的 Rehab 配对配置 JSON", Toast.LENGTH_SHORT).show()
            return
        }
        selectedAutoMode = parsed.autoSyncMode
        selectedFrequency = parsed.syncFrequency
        if (parsed.cloudMode != CloudMode.NONE) selectedCloudMode = parsed.cloudMode
        rehabUrlInput.setText(parsed.rehabUrl)
        includeWorkoutsSwitch.isChecked = parsed.includeWorkouts
        cloudNotifySwitch.isChecked = parsed.cloudNotify
        fallbackNotifySwitch.isChecked = parsed.fallbackNotify
        davUrlInput.setText(parsed.davUrl)
        davUserInput.setText(parsed.davUser)
        davPassInput.setText(parsed.davPass)
        davPathInput.setText(parsed.davPath)
        s3EndpointInput.setText(parsed.s3Endpoint)
        s3RegionInput.setText(parsed.s3Region)
        s3BucketInput.setText(parsed.s3Bucket)
        s3KeyInput.setText(parsed.s3Key)
        s3SecretInput.setText(parsed.s3Secret)
        refreshModeVisibility(d, isDark)
        Toast.makeText(this, "已导入 Rehab 配置，请检查后点「保存设置」", Toast.LENGTH_SHORT).show()
    }

    private fun refreshStatusText() {
        val zepp = BridgeConfigStore.loadStatus(this, RehabBridgeSerializer.SOURCE_ZEPP)
        val heytap = BridgeConfigStore.loadStatus(this, RehabBridgeSerializer.SOURCE_HEYTAP)
        fun line(label: String, rec: io.github.zepplife.exporter.config.SyncStatusRecord?): String {
            if (rec == null) return "• $label：暂无自动同步记录"
            val t = ExportFormatUtils.formatDateTime(rec.timestampMs).first
            val flag = if (rec.ok) "成功" else "失败"
            return "• $label [$flag · ${rec.mode}] $t\n   ${rec.detail}"
        }
        statusView.text = line("Zepp Life", zepp) + "\n\n" + line("欢太健康", heytap)
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1001)
                return
            }
        }
        Toast.makeText(this, "通知权限已就绪", Toast.LENGTH_SHORT).show()
    }

    private fun launchPackage(pkg: String, label: String) {
        val intent = packageManager.getLaunchIntentForPackage(pkg)
        if (intent != null) {
            startActivity(intent)
        } else {
            Toast.makeText(this, "未检测到已安装的 $label ($pkg)", Toast.LENGTH_SHORT).show()
        }
    }

    private fun glassCard(d: Float, isDark: Boolean): LinearLayout {
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable(
                GradientDrawable.Orientation.TOP_BOTTOM,
                if (isDark) {
                    intArrayOf(Color.parseColor("#33FFFFFF"), Color.parseColor("#1DFFFFFF"))
                } else {
                    intArrayOf(Color.parseColor("#D9FFFFFF"), Color.parseColor("#B3FFFFFF"))
                }
            ).apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(22f, d).toFloat()
                setStroke(dp(1f, d), if (isDark) Color.parseColor("#3DFFFFFF") else Color.parseColor("#EBFFFFFF"))
            }
            setPadding(dp(18f, d), dp(16f, d), dp(18f, d), dp(16f, d))
        }
    }

    private fun glassInput(hintText: String, value: String, d: Float, isDark: Boolean, password: Boolean = false): EditText {
        return EditText(this).apply {
            hint = hintText
            setText(value)
            isSingleLine = true
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            setTextColor(LiquidGlassUi.textPrimary(isDark))
            setHintTextColor(if (isDark) Color.parseColor("#7A92AB") else Color.parseColor("#64748B"))
            if (password) {
                inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            }
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(12f, d).toFloat()
                setColor(if (isDark) Color.parseColor("#240F172A") else Color.parseColor("#A6FFFFFF"))
                setStroke(dp(1f, d), if (isDark) Color.parseColor("#30FFFFFF") else Color.parseColor("#CCFFFFFF"))
            }
            setPadding(dp(12f, d), dp(10f, d), dp(12f, d), dp(10f, d))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(8f, d) }
        }
    }

    private fun actionButton(label: String, d: Float, isDark: Boolean, primary: Boolean, onClick: () -> Unit): TextView {
        return TextView(this).apply {
            text = label
            gravity = Gravity.CENTER
            setTextColor(if (primary) Color.WHITE else LiquidGlassUi.textPrimary(isDark))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            typeface = Typeface.DEFAULT_BOLD
            background = LiquidGlassUi.createGlassCardDrawable(d, isDark, primary)
            setPadding(dp(12f, d), dp(11f, d), dp(12f, d), dp(11f, d))
            setOnClickListener { onClick() }
        }
    }

    private fun sectionTitle(text: String, d: Float, isDark: Boolean) = TextView(this).apply {
        this.text = text
        setTextColor(LiquidGlassUi.textPrimary(isDark))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
        typeface = Typeface.DEFAULT_BOLD
        setPadding(0, 0, 0, dp(4f, d))
    }

    private fun sectionDesc(text: String, d: Float, isDark: Boolean) = TextView(this).apply {
        this.text = text
        setTextColor(LiquidGlassUi.textSecondary(isDark))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
        setLineSpacing(dp(2f, d).toFloat(), 1f)
        setPadding(0, 0, 0, dp(6f, d))
    }

    private fun cardParams(d: Float) = LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.WRAP_CONTENT
    ).apply { bottomMargin = dp(14f, d) }

    private fun dp(v: Float, d: Float) = LiquidGlassUi.dp(v, d)
}

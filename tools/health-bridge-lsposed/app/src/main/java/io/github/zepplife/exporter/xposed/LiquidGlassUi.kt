package io.github.zepplife.exporter.xposed

import android.app.Activity
import android.app.Dialog
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Build
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import io.github.zepplife.exporter.export.BridgePreviewSnapshot
import io.github.zepplife.exporter.export.PreviewItem

/**
 * Pure Android Framework Liquid Glass styling helpers (zero AndroidX dependency).
 * Safely degrades on API < 31 by keeping layered frosted gradients + specular rims.
 */
object LiquidGlassUi {

    data class GlassAction(
        val title: String,
        val subtitle: String,
        val primary: Boolean = false,
        val onClick: () -> Unit
    )

    fun isDarkMode(activity: Activity): Boolean {
        val mask = activity.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
        return mask == Configuration.UI_MODE_NIGHT_YES
    }

    fun dp(value: Float, density: Float): Int = (value * density + 0.5f).toInt()

    fun textPrimary(isDark: Boolean): Int =
        if (isDark) Color.parseColor("#F5F9FF") else Color.parseColor("#0F172A")

    fun textSecondary(isDark: Boolean): Int =
        if (isDark) Color.parseColor("#B8C7D9") else Color.parseColor("#475569")

    fun createGlassPillDrawable(density: Float, isDark: Boolean): Drawable {
        val base = GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            if (isDark) {
                intArrayOf(Color.parseColor("#D918344A"), Color.parseColor("#CC0F2233"))
            } else {
                intArrayOf(Color.parseColor("#EBFFFFFF"), Color.parseColor("#D9E6F4F9"))
            }
        ).apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(999f, density).toFloat()
            setStroke(
                dp(1.2f, density),
                if (isDark) Color.parseColor("#6699E2F5") else Color.parseColor("#CCFFFFFF")
            )
        }
        return RippleDrawable(
            ColorStateList.valueOf(if (isDark) Color.parseColor("#3338BDF8") else Color.parseColor("#260284C7")),
            base,
            null
        )
    }

    fun createGlassSheetDrawable(density: Float, isDark: Boolean): Drawable {
        val r = dp(28f, density).toFloat()
        return GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            if (isDark) {
                intArrayOf(Color.parseColor("#E6162230"), Color.parseColor("#F00E1722"))
            } else {
                intArrayOf(Color.parseColor("#EBF8FBFF"), Color.parseColor("#F2EDF4FB"))
            }
        ).apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadii = floatArrayOf(r, r, r, r, 0f, 0f, 0f, 0f)
            setStroke(
                dp(1f, density),
                if (isDark) Color.parseColor("#3DFFFFFF") else Color.parseColor("#D9FFFFFF")
            )
        }
    }

    fun createGlassCardDrawable(density: Float, isDark: Boolean, primary: Boolean = false): Drawable {
        val base = GradientDrawable(
            GradientDrawable.Orientation.TL_BR,
            when {
                primary && isDark -> intArrayOf(Color.parseColor("#CC0E7490"), Color.parseColor("#CC0369A1"))
                primary && !isDark -> intArrayOf(Color.parseColor("#D90891B2"), Color.parseColor("#D90284C7"))
                isDark -> intArrayOf(Color.parseColor("#2BFFFFFF"), Color.parseColor("#1AFFFFFF"))
                else -> intArrayOf(Color.parseColor("#C7FFFFFF"), Color.parseColor("#99FFFFFF"))
            }
        ).apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(18f, density).toFloat()
            setStroke(
                dp(1f, density),
                when {
                    primary -> Color.parseColor("#73FFFFFF")
                    isDark -> Color.parseColor("#30FFFFFF")
                    else -> Color.parseColor("#E6FFFFFF")
                }
            )
        }
        return RippleDrawable(
            ColorStateList.valueOf(if (primary) Color.parseColor("#3DFFFFFF") else Color.parseColor("#220284C7")),
            base,
            null
        )
    }

    fun createGlassBadgeDrawable(density: Float, isDark: Boolean): Drawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(999f, density).toFloat()
            setColor(if (isDark) Color.parseColor("#2E38BDF8") else Color.parseColor("#1F0284C7"))
            setStroke(dp(1f, density), if (isDark) Color.parseColor("#4D7DD3FC") else Color.parseColor("#330284C7"))
        }
    }

    fun createAmbientBackground(isDark: Boolean): Drawable {
        return GradientDrawable(
            GradientDrawable.Orientation.TL_BR,
            if (isDark) {
                intArrayOf(
                    Color.parseColor("#0B1622"),
                    Color.parseColor("#0F2436"),
                    Color.parseColor("#0A1A26")
                )
            } else {
                intArrayOf(
                    Color.parseColor("#E8F4FA"),
                    Color.parseColor("#F1F5FB"),
                    Color.parseColor("#E3F0F7")
                )
            }
        )
    }

    fun applyWindowBlurIfSupported(window: Window) {
        window.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
        window.addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
        window.attributes = window.attributes.apply {
            dimAmount = 0.34f
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                blurBehindRadius = 40
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            try {
                window.addFlags(WindowManager.LayoutParams.FLAG_BLUR_BEHIND)
                window.setBackgroundBlurRadius(48)
            } catch (_: Throwable) {
            }
        }
    }

    fun showGlassActionSheet(
        activity: Activity,
        title: String,
        subtitle: String,
        badge: String,
        actions: List<GlassAction>,
        onHideSession: (() -> Unit)? = null
    ) {
        if (activity.isFinishing || activity.isDestroyed) return
        val isDark = isDarkMode(activity)
        val density = activity.resources.displayMetrics.density
        val dialog = Dialog(activity)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)

        val root = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            background = createGlassSheetDrawable(density, isDark)
            setPadding(dp(20f, density), dp(10f, density), dp(20f, density), dp(22f, density))
        }

        // Handle bar
        val handle = View(activity).apply {
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(99f, density).toFloat()
                setColor(if (isDark) Color.parseColor("#4DFFFFFF") else Color.parseColor("#330F172A"))
            }
        }
        root.addView(handle, LinearLayout.LayoutParams(dp(40f, density), dp(4f, density)).apply {
            gravity = Gravity.CENTER_HORIZONTAL
            bottomMargin = dp(14f, density)
        })

        // Header row
        val header = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val titleCol = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
        }
        titleCol.addView(TextView(activity).apply {
            text = title
            setTextColor(textPrimary(isDark))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 19f)
            typeface = Typeface.DEFAULT_BOLD
        })
        titleCol.addView(TextView(activity).apply {
            text = subtitle
            setTextColor(textSecondary(isDark))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            setPadding(0, dp(3f, density), 0, 0)
        })
        header.addView(titleCol, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        header.addView(TextView(activity).apply {
            text = badge
            setTextColor(if (isDark) Color.parseColor("#7DD3FC") else Color.parseColor("#0369A1"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            typeface = Typeface.DEFAULT_BOLD
            background = createGlassBadgeDrawable(density, isDark)
            setPadding(dp(10f, density), dp(5f, density), dp(10f, density), dp(5f, density))
        })
        root.addView(header, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ).apply { bottomMargin = dp(14f, density) })

        val scroll = ScrollView(activity).apply { isVerticalScrollBarEnabled = false }
        val list = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        for (item in actions) {
            val card = LinearLayout(activity).apply {
                orientation = LinearLayout.VERTICAL
                background = createGlassCardDrawable(density, isDark, item.primary)
                setPadding(dp(16f, density), dp(13f, density), dp(16f, density), dp(13f, density))
                isClickable = true
                isFocusable = true
                setOnClickListener {
                    dialog.dismiss()
                    item.onClick()
                }
            }
            card.addView(TextView(activity).apply {
                text = item.title
                setTextColor(if (item.primary) Color.WHITE else textPrimary(isDark))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
                typeface = Typeface.DEFAULT_BOLD
            })
            if (item.subtitle.isNotBlank()) {
                card.addView(TextView(activity).apply {
                    text = item.subtitle
                    setTextColor(if (item.primary) Color.parseColor("#E0F2FE") else textSecondary(isDark))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                    setPadding(0, dp(3f, density), 0, 0)
                })
            }
            list.addView(card, LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(10f, density) })
        }
        scroll.addView(list)
        val maxListHeight = (activity.resources.displayMetrics.heightPixels * 0.56f).toInt()
        root.addView(scroll, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ).apply {
            if (actions.size > 5) height = maxListHeight
        })

        // Footer buttons
        val footer = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        if (onHideSession != null) {
            footer.addView(TextView(activity).apply {
                text = "隐藏本次"
                gravity = Gravity.CENTER
                setTextColor(textSecondary(isDark))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
                background = createGlassCardDrawable(density, isDark, false)
                setPadding(dp(12f, density), dp(11f, density), dp(12f, density), dp(11f, density))
                setOnClickListener {
                    dialog.dismiss()
                    onHideSession()
                }
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = dp(10f, density)
            })
        }
        footer.addView(TextView(activity).apply {
            text = "取消"
            gravity = Gravity.CENTER
            setTextColor(textPrimary(isDark))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            typeface = Typeface.DEFAULT_BOLD
            background = createGlassCardDrawable(density, isDark, false)
            setPadding(dp(12f, density), dp(11f, density), dp(12f, density), dp(11f, density))
            setOnClickListener { dialog.dismiss() }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        root.addView(footer, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ).apply { topMargin = dp(4f, density) })

        dialog.setContentView(root)
        dialog.window?.let { w ->
            applyWindowBlurIfSupported(w)
            w.setGravity(Gravity.BOTTOM)
            w.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }
        dialog.show()
    }

    fun showGlassMessageDialog(
        activity: Activity,
        title: String,
        body: String,
        primaryLabel: String = "确定",
        onPrimary: (() -> Unit)? = null,
        secondaryLabel: String? = null,
        onSecondary: (() -> Unit)? = null
    ) {
        if (activity.isFinishing || activity.isDestroyed) return
        val isDark = isDarkMode(activity)
        val density = activity.resources.displayMetrics.density
        val dialog = Dialog(activity)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)

        val root = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable(
                GradientDrawable.Orientation.TOP_BOTTOM,
                if (isDark) {
                    intArrayOf(Color.parseColor("#EC162332"), Color.parseColor("#F20D1621"))
                } else {
                    intArrayOf(Color.parseColor("#F2F9FCFF"), Color.parseColor("#F5EDF4FB"))
                }
            ).apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(24f, density).toFloat()
                setStroke(dp(1f, density), if (isDark) Color.parseColor("#40FFFFFF") else Color.parseColor("#E6FFFFFF"))
            }
            setPadding(dp(20f, density), dp(20f, density), dp(20f, density), dp(18f, density))
        }

        root.addView(TextView(activity).apply {
            text = title
            setTextColor(textPrimary(isDark))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 17f)
            typeface = Typeface.DEFAULT_BOLD
        })

        val scroll = ScrollView(activity).apply { isVerticalScrollBarEnabled = false }
        scroll.addView(TextView(activity).apply {
            text = body
            setTextColor(textSecondary(isDark))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            setLineSpacing(dp(3f, density).toFloat(), 1f)
            setTextIsSelectable(true)
            setPadding(0, dp(10f, density), 0, dp(12f, density))
        })
        val maxBodyH = (activity.resources.displayMetrics.heightPixels * 0.45f).toInt()
        root.addView(scroll, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ).apply {
            if (body.length > 320) height = maxBodyH
        })

        val btnRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        if (secondaryLabel != null) {
            btnRow.addView(TextView(activity).apply {
                text = secondaryLabel
                gravity = Gravity.CENTER
                setTextColor(textPrimary(isDark))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
                background = createGlassCardDrawable(density, isDark, false)
                setPadding(dp(12f, density), dp(11f, density), dp(12f, density), dp(11f, density))
                setOnClickListener {
                    dialog.dismiss()
                    onSecondary?.invoke()
                }
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = dp(10f, density)
            })
        }
        btnRow.addView(TextView(activity).apply {
            text = primaryLabel
            gravity = Gravity.CENTER
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            typeface = Typeface.DEFAULT_BOLD
            background = createGlassCardDrawable(density, isDark, true)
            setPadding(dp(12f, density), dp(11f, density), dp(12f, density), dp(11f, density))
            setOnClickListener {
                dialog.dismiss()
                onPrimary?.invoke()
            }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        root.addView(btnRow)

        dialog.setContentView(root)
        dialog.window?.let { w ->
            applyWindowBlurIfSupported(w)
            w.setGravity(Gravity.CENTER)
            val width = (activity.resources.displayMetrics.widthPixels * 0.9f).toInt()
            w.setLayout(width, ViewGroup.LayoutParams.WRAP_CONTENT)
        }
        dialog.show()
    }

    fun showGlassPreviewSheet(
        activity: Activity,
        snapshot: BridgePreviewSnapshot,
        badge: String,
        primaryActionLabel: String,
        onPrimaryAction: () -> Unit,
        onCopySummary: () -> Unit
    ) {
        if (activity.isFinishing || activity.isDestroyed) return
        val isDark = isDarkMode(activity)
        val density = activity.resources.displayMetrics.density
        val dialog = Dialog(activity)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)

        val root = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            background = createGlassSheetDrawable(density, isDark)
            setPadding(dp(20f, density), dp(10f, density), dp(20f, density), dp(20f, density))
        }

        // Handle bar
        val handle = View(activity).apply {
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(99f, density).toFloat()
                setColor(if (isDark) Color.parseColor("#4DFFFFFF") else Color.parseColor("#330F172A"))
            }
        }
        root.addView(handle, LinearLayout.LayoutParams(dp(40f, density), dp(4f, density)).apply {
            gravity = Gravity.CENTER_HORIZONTAL
            bottomMargin = dp(12f, density)
        })

        // Header row
        val header = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val titleCol = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        titleCol.addView(TextView(activity).apply {
            text = "${snapshot.sourceLabel} · 解析数据预览"
            setTextColor(textPrimary(isDark))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
            typeface = Typeface.DEFAULT_BOLD
        })
        titleCol.addView(TextView(activity).apply {
            text = "体重 ${snapshot.totalWeights} · 运动 ${snapshot.totalWorkouts} · 活动 ${snapshot.totalDailyActivity} 天"
            setTextColor(textSecondary(isDark))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            setPadding(0, dp(2f, density), 0, 0)
        })
        header.addView(titleCol, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        header.addView(TextView(activity).apply {
            text = badge
            setTextColor(if (isDark) Color.parseColor("#7DD3FC") else Color.parseColor("#0369A1"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            typeface = Typeface.DEFAULT_BOLD
            background = createGlassBadgeDrawable(density, isDark)
            setPadding(dp(9f, density), dp(4f, density), dp(9f, density), dp(4f, density))
        }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            marginEnd = dp(8f, density)
        })
        header.addView(TextView(activity).apply {
            text = "✕"
            gravity = Gravity.CENTER
            setTextColor(textPrimary(isDark))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            background = createGlassCardDrawable(density, isDark, false)
            setOnClickListener { dialog.dismiss() }
        }, LinearLayout.LayoutParams(dp(34f, density), dp(34f, density)))
        root.addView(header, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ).apply { bottomMargin = dp(10f, density) })

        // Optional anomaly alert box
        if (snapshot.anomalies.isNotEmpty()) {
            val alert = LinearLayout(activity).apply {
                orientation = LinearLayout.VERTICAL
                background = GradientDrawable().apply {
                    shape = GradientDrawable.RECTANGLE
                    cornerRadius = dp(14f, density).toFloat()
                    setColor(if (isDark) Color.parseColor("#2EF59E0B") else Color.parseColor("#1FF59E0B"))
                    setStroke(dp(1f, density), if (isDark) Color.parseColor("#66FBBF24") else Color.parseColor("#59D97706"))
                }
                setPadding(dp(12f, density), dp(9f, density), dp(12f, density), dp(9f, density))
            }
            alert.addView(TextView(activity).apply {
                text = "字段与单位检查提醒"
                setTextColor(if (isDark) Color.parseColor("#FCD34D") else Color.parseColor("#92400E"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                typeface = Typeface.DEFAULT_BOLD
            })
            alert.addView(TextView(activity).apply {
                text = snapshot.anomalies.joinToString("\n") { "• $it" }
                setTextColor(if (isDark) Color.parseColor("#FDE68A") else Color.parseColor("#78350F"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                setLineSpacing(dp(2f, density).toFloat(), 1f)
                setPadding(0, dp(3f, density), 0, 0)
            })
            root.addView(alert, LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(10f, density) })
        }

        // 3-tab segmented switcher
        val seg = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(14f, density).toFloat()
                setColor(if (isDark) Color.parseColor("#1FFFFFFF") else Color.parseColor("#1A0F172A"))
                setStroke(dp(1f, density), if (isDark) Color.parseColor("#29FFFFFF") else Color.parseColor("#1A0F172A"))
            }
            setPadding(dp(4f, density), dp(4f, density), dp(4f, density), dp(4f, density))
        }
        val tabLabels = listOf(
            "运动(${snapshot.totalWorkouts})",
            "活动(${snapshot.totalDailyActivity})",
            "体重(${snapshot.totalWeights})",
            "JSON"
        )
        val tabViews = ArrayList<TextView>(4)
        val scroll = ScrollView(activity).apply { isVerticalScrollBarEnabled = false }
        val contentBox = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        scroll.addView(contentBox)

        fun renderPreviewItems(items: List<PreviewItem>, total: Int, dateRange: String?, emptyText: String) {
            if (items.isEmpty()) {
                contentBox.addView(TextView(activity).apply {
                    text = emptyText
                    gravity = Gravity.CENTER
                    setTextColor(textSecondary(isDark))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
                    setPadding(0, dp(28f, density), 0, dp(28f, density))
                })
                return
            }
            val meta = buildString {
                if (dateRange != null) append("日期范围：").append(dateRange).append(" · ")
                append("展示最近 ").append(items.size).append(" / 共 ").append(total).append(" 条")
            }
            contentBox.addView(TextView(activity).apply {
                text = meta
                setTextColor(textSecondary(isDark))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                setPadding(dp(2f, density), 0, dp(2f, density), dp(8f, density))
            })
            for (item in items) {
                val card = LinearLayout(activity).apply {
                    orientation = LinearLayout.VERTICAL
                    background = createGlassCardDrawable(density, isDark, false)
                    setPadding(dp(13f, density), dp(11f, density), dp(13f, density), dp(11f, density))
                }
                val topRow = LinearLayout(activity).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                }
                topRow.addView(TextView(activity).apply {
                    text = item.title
                    setTextColor(textPrimary(isDark))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
                    typeface = Typeface.DEFAULT_BOLD
                }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                    marginEnd = dp(8f, density)
                })
                if (item.badge.isNotBlank()) {
                    topRow.addView(TextView(activity).apply {
                        text = item.badge
                        setTextColor(if (isDark) Color.parseColor("#7DD3FC") else Color.parseColor("#0369A1"))
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f)
                        typeface = Typeface.DEFAULT_BOLD
                        background = createGlassBadgeDrawable(density, isDark)
                        setPadding(dp(8f, density), dp(2f, density), dp(8f, density), dp(2f, density))
                    })
                }
                card.addView(topRow)
                if (item.metricsLine.isNotBlank()) {
                    card.addView(TextView(activity).apply {
                        text = item.metricsLine
                        setTextColor(textPrimary(isDark))
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                        setPadding(0, dp(4f, density), 0, 0)
                    })
                }
                if (item.extraLine.isNotBlank()) {
                    card.addView(TextView(activity).apply {
                        text = item.extraLine
                        setTextColor(textSecondary(isDark))
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                        setPadding(0, dp(2f, density), 0, 0)
                    })
                }
                contentBox.addView(card, LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = dp(8f, density) })
            }
        }

        fun renderSummaryTab() {
            val typeCard = LinearLayout(activity).apply {
                orientation = LinearLayout.VERTICAL
                background = createGlassCardDrawable(density, isDark, false)
                setPadding(dp(13f, density), dp(11f, density), dp(13f, density), dp(11f, density))
            }
            typeCard.addView(TextView(activity).apply {
                text = "运动类型分布"
                setTextColor(textPrimary(isDark))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                typeface = Typeface.DEFAULT_BOLD
            })
            typeCard.addView(TextView(activity).apply {
                text = if (snapshot.sportTypeCounts.isNotEmpty()) {
                    snapshot.sportTypeCounts.entries.joinToString(" · ") { "${it.key}: ${it.value}" }
                } else {
                    "暂无运动记录"
                }
                setTextColor(textSecondary(isDark))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                setPadding(0, dp(4f, density), 0, 0)
            })
            typeCard.addView(TextView(activity).apply {
                text = if (snapshot.anomalies.isEmpty()) {
                    "校验结论：未发现单位或字段异常"
                } else {
                    "校验结论：发现 ${snapshot.anomalies.size} 项提醒（见上方黄色提示）"
                }
                setTextColor(
                    if (snapshot.anomalies.isEmpty()) {
                        if (isDark) Color.parseColor("#6EE7B7") else Color.parseColor("#047857")
                    } else {
                        if (isDark) Color.parseColor("#FCD34D") else Color.parseColor("#B45309")
                    }
                )
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                setPadding(0, dp(6f, density), 0, 0)
            })
            contentBox.addView(typeCard, LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(8f, density) })

            val jsonCard = LinearLayout(activity).apply {
                orientation = LinearLayout.VERTICAL
                background = createGlassCardDrawable(density, isDark, false)
                setPadding(dp(13f, density), dp(11f, density), dp(13f, density), dp(11f, density))
            }
            jsonCard.addView(TextView(activity).apply {
                text = "rehab-health-bridge-v1 JSON 样例（最近 2 条）"
                setTextColor(textPrimary(isDark))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                typeface = Typeface.DEFAULT_BOLD
            })
            jsonCard.addView(TextView(activity).apply {
                text = snapshot.sampleBridgeJson
                typeface = Typeface.MONOSPACE
                setTextColor(textSecondary(isDark))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f)
                setLineSpacing(dp(2f, density).toFloat(), 1f)
                setTextIsSelectable(true)
                setPadding(0, dp(6f, density), 0, 0)
            })
            contentBox.addView(jsonCard, LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ))
        }

        fun selectTab(index: Int) {
            tabViews.forEachIndexed { i, tv ->
                val active = i == index
                tv.setTextColor(if (active) Color.WHITE else textSecondary(isDark))
                tv.typeface = if (active) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
                tv.background = if (active) {
                    createGlassCardDrawable(density, isDark, true)
                } else {
                    null
                }
            }
            contentBox.removeAllViews()
            scroll.scrollTo(0, 0)
            when (index) {
                0 -> renderPreviewItems(
                    snapshot.workoutItems,
                    snapshot.totalWorkouts,
                    snapshot.workoutDateRange,
                    "未解析到运动记录"
                )
                1 -> renderPreviewItems(
                    snapshot.dailyActivityItems,
                    snapshot.totalDailyActivity,
                    snapshot.dailyActivityDateRange,
                    "未解析到每日活动记录"
                )
                2 -> renderPreviewItems(
                    snapshot.weightItems,
                    snapshot.totalWeights,
                    snapshot.weightDateRange,
                    "未解析到体重记录"
                )
                else -> renderSummaryTab()
            }
        }

        tabLabels.forEachIndexed { i, label ->
            val tv = TextView(activity).apply {
                text = label
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                setPadding(dp(4f, density), dp(8f, density), dp(4f, density), dp(8f, density))
                setOnClickListener { selectTab(i) }
            }
            tabViews.add(tv)
            seg.addView(tv, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        }
        root.addView(seg, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ).apply { bottomMargin = dp(10f, density) })

        val listHeight = (activity.resources.displayMetrics.heightPixels * 0.54f).toInt()
        root.addView(scroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, listHeight))

        // Footer buttons
        val footer = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        footer.addView(TextView(activity).apply {
            text = "复制预览"
            gravity = Gravity.CENTER
            setTextColor(textPrimary(isDark))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            background = createGlassCardDrawable(density, isDark, false)
            setPadding(dp(12f, density), dp(11f, density), dp(12f, density), dp(11f, density))
            setOnClickListener { onCopySummary() }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
            marginEnd = dp(10f, density)
        })
        footer.addView(TextView(activity).apply {
            text = primaryActionLabel
            gravity = Gravity.CENTER
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            typeface = Typeface.DEFAULT_BOLD
            background = createGlassCardDrawable(density, isDark, true)
            setPadding(dp(12f, density), dp(11f, density), dp(12f, density), dp(11f, density))
            setOnClickListener {
                dialog.dismiss()
                onPrimaryAction()
            }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        root.addView(footer, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ).apply { topMargin = dp(10f, density) })

        selectTab(
            when {
                snapshot.totalWorkouts > 0 -> 0
                snapshot.totalDailyActivity > 0 -> 1
                else -> 2
            }
        )

        dialog.setContentView(root)
        dialog.window?.let { w ->
            applyWindowBlurIfSupported(w)
            w.setGravity(Gravity.BOTTOM)
            w.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }
        dialog.show()
    }

    private const val TOP_BANNER_TAG = "rehab_health_bridge_top_banner"

    fun removeTopGlassBanner(activity: Activity) {
        val decor = activity.window?.decorView as? FrameLayout ?: return
        decor.findViewWithTag<View>(TOP_BANNER_TAG)?.let { existing ->
            existing.animate().cancel()
            decor.removeView(existing)
        }
    }

    fun showTopGlassBanner(activity: Activity, ok: Boolean, title: String, detail: String) {
        if (activity.isFinishing || activity.isDestroyed) return
        val decor = activity.window?.decorView as? FrameLayout ?: return
        removeTopGlassBanner(activity)

        val density = activity.resources.displayMetrics.density
        val isDark = isDarkMode(activity)
        val banner = LinearLayout(activity).apply {
            tag = TOP_BANNER_TAG
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16f, density), dp(12f, density), dp(16f, density), dp(12f, density))
            background = GradientDrawable(
                GradientDrawable.Orientation.TOP_BOTTOM,
                if (isDark) {
                    intArrayOf(Color.parseColor("#EB152433"), Color.parseColor("#F00E1824"))
                } else {
                    intArrayOf(Color.parseColor("#F5FFFFFF"), Color.parseColor("#F0F1F7FC"))
                }
            ).apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(18f, density).toFloat()
                setStroke(
                    dp(1.2f, density),
                    when {
                        ok -> Color.parseColor("#6634D399")
                        else -> Color.parseColor("#80F87171")
                    }
                )
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                elevation = dp(14f, density).toFloat()
            }
        }

        banner.addView(TextView(activity).apply {
            text = "${if (ok) "✓ " else "⚠ "}$title"
            setTextColor(
                when {
                    ok && isDark -> Color.parseColor("#ECFDF5")
                    ok -> Color.parseColor("#065F46")
                    isDark -> Color.parseColor("#FEF2F2")
                    else -> Color.parseColor("#991B1B")
                }
            )
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            typeface = Typeface.DEFAULT_BOLD
            maxLines = 1
        })

        if (detail.isNotBlank()) {
            banner.addView(TextView(activity).apply {
                text = detail
                setTextColor(textSecondary(isDark))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                maxLines = 3
                setLineSpacing(dp(2f, density).toFloat(), 1f)
                setPadding(0, dp(3f, density), 0, 0)
            })
        }

        val dismissRunnable = Runnable {
            if (banner.parent === decor) {
                banner.animate()
                    .translationY(-dp(36f, density).toFloat())
                    .alpha(0f)
                    .setDuration(180L)
                    .withEndAction {
                        if (banner.parent === decor) {
                            decor.removeView(banner)
                        }
                    }
                    .start()
            }
        }

        banner.setOnClickListener {
            banner.removeCallbacks(dismissRunnable)
            dismissRunnable.run()
        }

        val params = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.TOP or Gravity.CENTER_HORIZONTAL
        ).apply {
            setMargins(dp(16f, density), dp(48f, density), dp(16f, density), 0)
        }
        decor.addView(banner, params)
        banner.bringToFront()
        banner.translationY = -dp(36f, density).toFloat()
        banner.alpha = 0f
        banner.animate()
            .translationY(0f)
            .alpha(1f)
            .setDuration(220L)
            .start()
        banner.postDelayed(dismissRunnable, if (ok) 4500L else 6500L)
    }
}

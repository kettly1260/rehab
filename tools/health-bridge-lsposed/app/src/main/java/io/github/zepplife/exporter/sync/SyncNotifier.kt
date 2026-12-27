package io.github.zepplife.exporter.sync

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import io.github.zepplife.exporter.config.BridgeConfigStore

object SyncNotifier {
    const val CLOUD_ALERT_CHANNEL_ID = "rehab_health_bridge_cloud_alerts_v1"

    fun canPostNotifications(context: Context): Boolean {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                return false
            }
        }
        return nm.areNotificationsEnabled()
    }

    fun postCloudSyncNotification(
        context: Context,
        sourceApp: String,
        ok: Boolean,
        title: String,
        detail: String,
        targetUrl: String? = null,
        fallbackDeepUri: String? = null
    ): Boolean {
        if (!canPostNotifications(context)) return false
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return false
        ensureCloudAlertChannel(nm)

        val clickIntent: Intent? = try {
            when {
                !ok && !fallbackDeepUri.isNullOrBlank() ->
                    Intent(Intent.ACTION_VIEW, Uri.parse(fallbackDeepUri)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                !targetUrl.isNullOrBlank() ->
                    Intent(Intent.ACTION_VIEW, Uri.parse(targetUrl)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                else ->
                    context.packageManager.getLaunchIntentForPackage(BridgeConfigStore.SELF_PACKAGE)
                        ?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
        } catch (_: Throwable) {
            null
        }

        val reqCode = (sourceApp.hashCode() and 0x3FFF) + 5000
        val pendingIntent = if (clickIntent != null) {
            try {
                PendingIntent.getActivity(
                    context,
                    reqCode,
                    clickIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
            } catch (_: Throwable) {
                null
            }
        } else {
            null
        }

        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(context, CLOUD_ALERT_CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(context)
        }

        @Suppress("DEPRECATION")
        builder
            .setSmallIcon(
                if (ok) android.R.drawable.stat_sys_upload_done else android.R.drawable.stat_notify_error
            )
            .setContentTitle(title)
            .setContentText(detail)
            .setStyle(Notification.BigTextStyle().bigText(detail))
            .setCategory(if (ok) Notification.CATEGORY_STATUS else Notification.CATEGORY_ERROR)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setPriority(Notification.PRIORITY_HIGH)
            .setDefaults(Notification.DEFAULT_ALL)
            .setOnlyAlertOnce(false)
            .setAutoCancel(true)
        if (pendingIntent != null) {
            builder.setContentIntent(pendingIntent)
        }

        val notifyId = 4000 + (sourceApp.hashCode() and 0x3FFF)
        return try {
            nm.notify(notifyId, builder.build())
            true
        } catch (_: Throwable) {
            false
        }
    }

    private fun ensureCloudAlertChannel(nm: NotificationManager) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val existing = nm.getNotificationChannel(CLOUD_ALERT_CHANNEL_ID)
            if (existing == null) {
                val ch = NotificationChannel(
                    CLOUD_ALERT_CHANNEL_ID,
                    "健康数据云同步通知",
                    NotificationManager.IMPORTANCE_HIGH
                ).apply {
                    description = "欢太健康 / Zepp Life 云端自动同步成功或失败时弹窗提醒"
                    enableVibration(true)
                    lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                }
                nm.createNotificationChannel(ch)
            }
        }
    }
}

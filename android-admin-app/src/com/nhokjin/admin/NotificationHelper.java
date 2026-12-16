package com.nhokjin.admin;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.AudioAttributes;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;

public final class NotificationHelper {
    public static final String CHANNEL_SERVICE = "nj_monitor_service";
    public static final String CHANNEL_ORDERS = "nj_orders_alert";
    public static final String CHANNEL_CHAT = "nj_chat_alert";

    public static final int NOTIF_ID_SERVICE = 1001;
    public static final int NOTIF_ID_TEST = 9999;

    public static final String EXTRA_TARGET_URL = "target_url";

    private static final long[] ORDER_VIBRATE_PATTERN = new long[]{0, 280, 120, 280, 120, 420};
    private static final long[] CHAT_VIBRATE_PATTERN = new long[]{0, 160, 80, 160};

    private NotificationHelper() {}

    public static void ensureChannels(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        Uri soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        AudioAttributes attrs = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();

        if (nm.getNotificationChannel(CHANNEL_SERVICE) == null) {
            NotificationChannel svcChannel = new NotificationChannel(
                CHANNEL_SERVICE,
                "Theo dõi đơn hàng nền 24/7",
                NotificationManager.IMPORTANCE_LOW
            );
            svcChannel.setDescription("Giữ ứng dụng NJ Admin luôn nhận đơn hàng và tin nhắn mới từ khách.");
            svcChannel.setShowBadge(false);
            nm.createNotificationChannel(svcChannel);
        }

        if (nm.getNotificationChannel(CHANNEL_ORDERS) == null) {
            NotificationChannel orderChannel = new NotificationChannel(
                CHANNEL_ORDERS,
                "Chuông báo đơn hàng COD mới",
                NotificationManager.IMPORTANCE_HIGH
            );
            orderChannel.setDescription("Phát chuông, rung mạnh và bật thông báo nổi ngay khi có đơn hàng mới.");
            orderChannel.enableLights(true);
            orderChannel.enableVibration(true);
            orderChannel.setVibrationPattern(ORDER_VIBRATE_PATTERN);
            orderChannel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            if (soundUri != null) {
                orderChannel.setSound(soundUri, attrs);
            }
            nm.createNotificationChannel(orderChannel);
        }

        if (nm.getNotificationChannel(CHANNEL_CHAT) == null) {
            NotificationChannel chatChannel = new NotificationChannel(
                CHANNEL_CHAT,
                "Tin nhắn khách hàng mới",
                NotificationManager.IMPORTANCE_HIGH
            );
            chatChannel.setDescription("Thông báo ngay khi khách nhắn tin trên website.");
            chatChannel.enableLights(true);
            chatChannel.enableVibration(true);
            chatChannel.setVibrationPattern(CHAT_VIBRATE_PATTERN);
            chatChannel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            if (soundUri != null) {
                chatChannel.setSound(soundUri, attrs);
            }
            nm.createNotificationChannel(chatChannel);
        }
    }

    private static PendingIntent createTargetPendingIntent(Context context, String targetUrl, int requestCode) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (targetUrl != null && !targetUrl.isEmpty()) {
            intent.putExtra(EXTRA_TARGET_URL, targetUrl);
        }
        return PendingIntent.getActivity(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    public static Notification buildServiceNotification(Context context, int pendingOrders, int unreadChats) {
        ensureChannels(context);
        String targetUrl = Prefs.getBaseUrl(context) + Prefs.getAdminPath(context);
        PendingIntent pi = createTargetPendingIntent(context, targetUrl, 100);

        String summary = pendingOrders + " đơn chờ xác nhận · " + unreadChats + " tin chưa đọc";
        Notification.Builder builder = new Notification.Builder(context, CHANNEL_SERVICE)
            .setSmallIcon(R.drawable.ic_stat_bell)
            .setContentTitle("NJ Admin · Đang theo dõi 24/7")
            .setContentText(summary)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(pi);

        return builder.build();
    }

    public static void playAlertSoundAndVibrate(Context context, boolean isOrder) {
        boolean enabled = isOrder ? Prefs.isOrderSoundEnabled(context) : Prefs.isChatSoundEnabled(context);
        if (!enabled) return;

        try {
            Uri soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
            if (soundUri != null) {
                Ringtone ringtone = RingtoneManager.getRingtone(context.getApplicationContext(), soundUri);
                if (ringtone != null) {
                    if (Build.VERSION.SDK_INT >= 28) {
                        ringtone.setAudioAttributes(
                            new AudioAttributes.Builder()
                                .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
                                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                                .build()
                        );
                    }
                    ringtone.play();
                }
            }
        } catch (Throwable ignored) {
        }

        try {
            long[] pattern = isOrder ? ORDER_VIBRATE_PATTERN : CHAT_VIBRATE_PATTERN;
            Vibrator vibrator = null;
            if (Build.VERSION.SDK_INT >= 31) {
                VibratorManager vm = (VibratorManager) context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                if (vm != null) vibrator = vm.getDefaultVibrator();
            } else {
                vibrator = (Vibrator) context.getSystemService(Context.VIBRATOR_SERVICE);
            }
            if (vibrator != null && vibrator.hasVibrator()) {
                vibrator.vibrate(VibrationEffect.createWaveform(pattern, -1));
            }
        } catch (Throwable ignored) {
        }
    }

    public static void showOrderNotification(
        Context context,
        long orderId,
        String orderCode,
        String customerName,
        String customerPhone,
        String totalFormatted,
        String firstItem
    ) {
        ensureChannels(context);
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        String targetUrl = Prefs.getBaseUrl(context) + Prefs.getAdminPath(context)
            + "?tab=orders&order_id=" + orderId;
        int notifId = (int) (20000L + (Math.abs(orderId) % 50000L));
        PendingIntent pi = createTargetPendingIntent(context, targetUrl, notifId);

        String title = "🔔 Đơn hàng mới " + orderCode;
        String body = customerName + " (" + customerPhone + ") · " + totalFormatted + "\n" + firstItem;
        Bitmap largeIcon = BitmapFactory.decodeResource(context.getResources(), R.mipmap.ic_launcher);

        Notification notif = new Notification.Builder(context, CHANNEL_ORDERS)
            .setSmallIcon(R.drawable.ic_stat_bell)
            .setLargeIcon(largeIcon)
            .setContentTitle(title)
            .setContentText(customerName + " · " + totalFormatted)
            .setStyle(new Notification.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_MESSAGE)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setContentIntent(pi)
            .build();

        nm.notify(notifId, notif);
        playAlertSoundAndVibrate(context, true);
    }

    public static void showChatNotification(
        Context context,
        long convId,
        long msgId,
        String customerName,
        String customerPhone,
        String content
    ) {
        ensureChannels(context);
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        String targetUrl = Prefs.getBaseUrl(context) + Prefs.getAdminPath(context)
            + "?tab=chat&conv_id=" + convId;
        int notifId = (int) (90000L + (Math.abs(convId) % 20000L));
        PendingIntent pi = createTargetPendingIntent(context, targetUrl, notifId);

        String who = (customerPhone != null && !customerPhone.isEmpty())
            ? customerName + " (" + customerPhone + ")"
            : customerName;
        String title = "💬 Tin nhắn từ " + who;
        Bitmap largeIcon = BitmapFactory.decodeResource(context.getResources(), R.mipmap.ic_launcher);

        Notification notif = new Notification.Builder(context, CHANNEL_CHAT)
            .setSmallIcon(R.drawable.ic_stat_bell)
            .setLargeIcon(largeIcon)
            .setContentTitle(title)
            .setContentText(content)
            .setStyle(new Notification.BigTextStyle().bigText(content))
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_MESSAGE)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setContentIntent(pi)
            .build();

        nm.notify(notifId, notif);
        playAlertSoundAndVibrate(context, false);
    }

    public static void showTestBellNotification(Context context) {
        ensureChannels(context);
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        String targetUrl = Prefs.getBaseUrl(context) + Prefs.getAdminPath(context) + "?tab=orders";
        PendingIntent pi = createTargetPendingIntent(context, targetUrl, NOTIF_ID_TEST);

        if (nm != null) {
            Bitmap largeIcon = BitmapFactory.decodeResource(context.getResources(), R.mipmap.ic_launcher);
            Notification notif = new Notification.Builder(context, CHANNEL_ORDERS)
                .setSmallIcon(R.drawable.ic_stat_bell)
                .setLargeIcon(largeIcon)
                .setContentTitle("🔔 Thử chuông NJ Admin Thành Công")
                .setContentText("App điện thoại đã sẵn sàng reo chuông khi có đơn COD & tin nhắn mới!")
                .setAutoCancel(true)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setContentIntent(pi)
                .build();
            nm.notify(NOTIF_ID_TEST, notif);
        }
        playAlertSoundAndVibrate(context, true);
    }
}

package com.nhokjin.admin;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.NumberFormat;
import java.util.Locale;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

public class OrderMonitorService extends Service {
    public static final String ACTION_START = "com.nhokjin.admin.ACTION_START";
    public static final String ACTION_STOP = "com.nhokjin.admin.ACTION_STOP";
    public static final String ACTION_TEST_BELL = "com.nhokjin.admin.ACTION_TEST_BELL";

    private ScheduledExecutorService scheduler;
    private volatile boolean polling = false;
    private int lastShownPending = -1;
    private int lastShownUnread = -1;

    public static void startServiceCompat(Context context) {
        if (!Prefs.hasSession(context)) return;
        Intent intent = new Intent(context.getApplicationContext(), OrderMonitorService.class);
        intent.setAction(ACTION_START);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.getApplicationContext().startForegroundService(intent);
        } else {
            context.getApplicationContext().startService(intent);
        }
    }

    public static void stopServiceCompat(Context context) {
        Intent intent = new Intent(context.getApplicationContext(), OrderMonitorService.class);
        intent.setAction(ACTION_STOP);
        context.getApplicationContext().startService(intent);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        NotificationHelper.ensureChannels(this);
        startForegroundCompat(NotificationHelper.buildServiceNotification(this, 0, 0));
    }

    private void startForegroundCompat(Notification notif) {
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(
                NotificationHelper.NOTIF_ID_SERVICE,
                notif,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            );
        } else {
            startForeground(NotificationHelper.NOTIF_ID_SERVICE, notif);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : ACTION_START;

        if (ACTION_STOP.equals(action)) {
            stopScheduler();
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            return START_NOT_STICKY;
        }

        if (ACTION_TEST_BELL.equals(action)) {
            NotificationHelper.showTestBellNotification(this);
            return START_STICKY;
        }

        if (!Prefs.hasSession(this)) {
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            return START_NOT_STICKY;
        }

        startForegroundCompat(
            NotificationHelper.buildServiceNotification(
                this,
                Math.max(0, lastShownPending),
                Math.max(0, lastShownUnread)
            )
        );
        startScheduler();
        return START_STICKY;
    }

    private synchronized void startScheduler() {
        if (scheduler != null && !scheduler.isShutdown()) {
            return;
        }
        scheduler = Executors.newSingleThreadScheduledExecutor();
        scheduler.scheduleWithFixedDelay(this::pollOnceSafe, 0, 8, TimeUnit.SECONDS);
    }

    private synchronized void stopScheduler() {
        if (scheduler != null) {
            scheduler.shutdownNow();
            scheduler = null;
        }
    }

    private void pollOnceSafe() {
        if (polling) return;
        polling = true;
        HttpURLConnection conn = null;
        try {
            String token = Prefs.getSessionToken(this);
            if (token.isEmpty()) {
                stopSelf();
                return;
            }

            String baseUrl = Prefs.getBaseUrl(this);
            long lastOrderId = Prefs.getLastOrderId(this);
            long lastChatId = Prefs.getLastChatMsgId(this);

            String endpoint = baseUrl + "/api/admin/orders/notifications";
            if (lastOrderId >= 0) {
                endpoint += "?since_id=" + lastOrderId + "&since_chat_msg_id=" + Math.max(0, lastChatId);
            }

            URL url = new URL(endpoint);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(12000);
            conn.setRequestProperty("Authorization", "Bearer " + token);
            conn.setRequestProperty("Cookie", "nj_admin_session=" + token);
            conn.setRequestProperty("X-NJ-App", "android-admin");
            conn.setRequestProperty("Accept", "application/json");

            int status = conn.getResponseCode();
            if (status == 401) {
                Prefs.clearSession(this);
                stopScheduler();
                stopForeground(STOP_FOREGROUND_REMOVE);
                stopSelf();
                return;
            }
            if (status < 200 || status >= 300) {
                return;
            }

            String body = readStream(conn.getInputStream());
            JSONObject data = new JSONObject(body);

            long latestOrderId = data.optLong("latest_id", 0L);
            long latestChatMsgId = data.optLong("latest_chat_msg_id", 0L);
            int pendingCount = data.optInt("pending_count", 0);
            int unreadChatCount = data.optInt("unread_chat_count", 0);

            if (pendingCount != lastShownPending || unreadChatCount != lastShownUnread) {
                lastShownPending = pendingCount;
                lastShownUnread = unreadChatCount;
                NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    nm.notify(
                        NotificationHelper.NOTIF_ID_SERVICE,
                        NotificationHelper.buildServiceNotification(this, pendingCount, unreadChatCount)
                    );
                }
            }

            if (lastOrderId < 0) {
                Prefs.setLastOrderId(this, latestOrderId);
                Prefs.setLastChatMsgId(this, latestChatMsgId);
                return;
            }

            long nextOrderId = Math.max(lastOrderId, latestOrderId);
            long nextChatId = Math.max(Math.max(0L, lastChatId), latestChatMsgId);

            JSONArray newOrders = data.optJSONArray("new_orders");
            if (newOrders != null && newOrders.length() > 0) {
                NumberFormat vndFmt = NumberFormat.getInstance(new Locale("vi", "VN"));
                for (int i = newOrders.length() - 1; i >= 0; i--) {
                    JSONObject ord = newOrders.optJSONObject(i);
                    if (ord == null) continue;
                    long id = ord.optLong("id", 0L);
                    if (id <= lastOrderId) continue;
                    nextOrderId = Math.max(nextOrderId, id);

                    String code = ord.optString("order_code", "#" + id);
                    String custName = ord.optString("customer_name", "Khách hàng");
                    String custPhone = ord.optString("customer_phone", "");
                    long total = ord.optLong("total_amount", 0L);
                    String totalStr = vndFmt.format(total) + "₫";

                    String firstItem = "Đơn hàng COD mới";
                    JSONArray items = ord.optJSONArray("items");
                    if (items != null && items.length() > 0) {
                        JSONObject item0 = items.optJSONObject(0);
                        if (item0 != null) {
                            firstItem = item0.optString("product_name", firstItem);
                            String variant = item0.optString("variant_label", "");
                            if (!variant.isEmpty()) {
                                firstItem += " (" + variant + ")";
                            }
                        }
                    }

                    NotificationHelper.showOrderNotification(
                        this,
                        id,
                        code,
                        custName,
                        custPhone,
                        totalStr,
                        firstItem
                    );
                }
            }

            JSONArray newChats = data.optJSONArray("new_chat_messages");
            if (newChats != null && newChats.length() > 0) {
                for (int i = newChats.length() - 1; i >= 0; i--) {
                    JSONObject msg = newChats.optJSONObject(i);
                    if (msg == null) continue;
                    long msgId = msg.optLong("id", 0L);
                    if (msgId <= lastChatId) continue;
                    nextChatId = Math.max(nextChatId, msgId);

                    long convId = msg.optLong("conversation_id", 0L);
                    String custName = msg.optString("customer_name", "Khách ghé thăm");
                    String custPhone = msg.optString("customer_phone", "");
                    String content = msg.optString("content", "Tin nhắn mới");

                    NotificationHelper.showChatNotification(
                        this,
                        convId,
                        msgId,
                        custName,
                        custPhone,
                        content
                    );
                }
            }

            Prefs.setLastOrderId(this, nextOrderId);
            Prefs.setLastChatMsgId(this, nextChatId);
        } catch (Throwable ignored) {
            // Keep service running cleanly on transient network drops
        } finally {
            if (conn != null) conn.disconnect();
            polling = false;
        }
    }

    private static String readStream(InputStream is) throws Exception {
        StringBuilder sb = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                sb.append(line);
            }
        }
        return sb.toString();
    }

    @Override
    public void onDestroy() {
        stopScheduler();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}

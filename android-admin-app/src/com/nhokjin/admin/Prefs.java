package com.nhokjin.admin;

import android.content.Context;
import android.content.SharedPreferences;

public final class Prefs {
    private static final String PREFS_NAME = "nj_admin_prefs";
    public static final String DEFAULT_BASE_URL = "https://nhok-jin-shop.onrender.com";
    public static final String DEFAULT_ADMIN_PATH = "/nj-portal-quan-tri";

    private static final String KEY_BASE_URL = "base_url";
    private static final String KEY_ADMIN_PATH = "admin_path";
    private static final String KEY_SESSION_TOKEN = "session_token";
    private static final String KEY_ADMIN_NAME = "admin_name";
    private static final String KEY_LAST_ORDER_ID = "last_order_id";
    private static final String KEY_LAST_CHAT_ID = "last_chat_msg_id";
    private static final String KEY_ORDER_SOUND = "order_sound_enabled";
    private static final String KEY_CHAT_SOUND = "chat_sound_enabled";

    private Prefs() {}

    private static SharedPreferences getPrefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    public static String normalizeBaseUrl(String raw) {
        if (raw == null) return DEFAULT_BASE_URL;
        String cleaned = raw.trim();
        while (cleaned.endsWith("/")) {
            cleaned = cleaned.substring(0, cleaned.length() - 1);
        }
        if (cleaned.isEmpty()) return DEFAULT_BASE_URL;
        if (!cleaned.startsWith("https://") && !cleaned.startsWith("http://")) {
            cleaned = "https://" + cleaned;
        }
        return cleaned;
    }

    public static String getBaseUrl(Context context) {
        return normalizeBaseUrl(getPrefs(context).getString(KEY_BASE_URL, DEFAULT_BASE_URL));
    }

    public static void setBaseUrl(Context context, String url) {
        getPrefs(context).edit().putString(KEY_BASE_URL, normalizeBaseUrl(url)).apply();
    }

    public static String getAdminPath(Context context) {
        String p = getPrefs(context).getString(KEY_ADMIN_PATH, DEFAULT_ADMIN_PATH);
        if (p == null || p.trim().isEmpty()) return DEFAULT_ADMIN_PATH;
        p = p.trim();
        return p.startsWith("/") ? p : ("/" + p);
    }

    public static void setAdminPath(Context context, String adminPath) {
        if (adminPath == null || adminPath.trim().isEmpty()) return;
        String clean = adminPath.trim();
        if (!clean.startsWith("/")) clean = "/" + clean;
        getPrefs(context).edit().putString(KEY_ADMIN_PATH, clean).apply();
    }

    public static String getSessionToken(Context context) {
        String t = getPrefs(context).getString(KEY_SESSION_TOKEN, "");
        return t == null ? "" : t;
    }

    public static boolean hasSession(Context context) {
        return !getSessionToken(context).isEmpty();
    }

    public static void saveSession(Context context, String token, String adminName, String adminPath) {
        SharedPreferences.Editor ed = getPrefs(context).edit();
        ed.putString(KEY_SESSION_TOKEN, token == null ? "" : token.trim());
        ed.putString(KEY_ADMIN_NAME, adminName == null ? "Quản trị viên" : adminName);
        if (adminPath != null && !adminPath.trim().isEmpty()) {
            String clean = adminPath.trim();
            if (!clean.startsWith("/")) clean = "/" + clean;
            ed.putString(KEY_ADMIN_PATH, clean);
        }
        ed.putLong(KEY_LAST_ORDER_ID, -1L);
        ed.putLong(KEY_LAST_CHAT_ID, -1L);
        ed.commit();
    }

    public static void clearSession(Context context) {
        getPrefs(context).edit()
            .remove(KEY_SESSION_TOKEN)
            .remove(KEY_ADMIN_NAME)
            .putLong(KEY_LAST_ORDER_ID, -1L)
            .putLong(KEY_LAST_CHAT_ID, -1L)
            .commit();
    }

    public static String getAdminName(Context context) {
        return getPrefs(context).getString(KEY_ADMIN_NAME, "Quản trị viên");
    }

    public static long getLastOrderId(Context context) {
        return getPrefs(context).getLong(KEY_LAST_ORDER_ID, -1L);
    }

    public static void setLastOrderId(Context context, long id) {
        getPrefs(context).edit().putLong(KEY_LAST_ORDER_ID, id).apply();
    }

    public static long getLastChatMsgId(Context context) {
        return getPrefs(context).getLong(KEY_LAST_CHAT_ID, -1L);
    }

    public static void setLastChatMsgId(Context context, long id) {
        getPrefs(context).edit().putLong(KEY_LAST_CHAT_ID, id).apply();
    }

    public static boolean isOrderSoundEnabled(Context context) {
        return getPrefs(context).getBoolean(KEY_ORDER_SOUND, true);
    }

    public static void setOrderSoundEnabled(Context context, boolean enabled) {
        getPrefs(context).edit().putBoolean(KEY_ORDER_SOUND, enabled).apply();
    }

    public static boolean isChatSoundEnabled(Context context) {
        return getPrefs(context).getBoolean(KEY_CHAT_SOUND, true);
    }

    public static void setChatSoundEnabled(Context context, boolean enabled) {
        getPrefs(context).edit().putBoolean(KEY_CHAT_SOUND, enabled).apply();
    }
}

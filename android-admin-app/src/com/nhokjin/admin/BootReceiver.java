package com.nhokjin.admin;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            if (Prefs.hasSession(context)) {
                try {
                    OrderMonitorService.startServiceCompat(context);
                } catch (Throwable ignored) {
                }
            }
        }
    }
}

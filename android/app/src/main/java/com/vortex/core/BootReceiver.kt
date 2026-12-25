package com.vortex.core

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Placeholder boot receiver. Auto-start is intentionally opt-in so background
 * services do not launch unexpectedly on devices where the user disabled it.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED) return
        val prefs = context.getSharedPreferences("vortex_prefs", Context.MODE_PRIVATE)
        if (!prefs.getBoolean("auto_start_on_boot", false)) return
        val serviceIntent = Intent(context, com.vortex.core.service.BotForegroundService::class.java)
        context.startForegroundService(serviceIntent)
    }
}

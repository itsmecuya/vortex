package wa.agent.cuya

import android.app.ForegroundServiceStartNotAllowedException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import androidx.core.content.ContextCompat
import wa.agent.cuya.service.BotForegroundService

/**
 * Restores WA AGENT after device reboot or package replacement ONLY when the user's
 * persisted desiredState is RUNNING. Explicit STOP disables automatic recovery.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_MY_PACKAGE_REPLACED) {
            return
        }
        val desired = BotForegroundService.getDesiredState(context)
        if (desired != BotForegroundService.STATE_RUNNING) {
            Log.i(TAG, "Skipping auto-start on $action (desiredState=$desired).")
            return
        }
        val serviceIntent = Intent(context, BotForegroundService::class.java)
        try {
            ContextCompat.startForegroundService(context, serviceIntent)
        } catch (t: Throwable) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && t is ForegroundServiceStartNotAllowedException) {
                Log.w(TAG, "Android OS blocked foreground service start on $action; user must open WA AGENT once.")
            } else {
                Log.w(TAG, "Failed starting BotForegroundService on $action: ${t.message}")
            }
        }
    }

    companion object {
        private const val TAG = "WaAgentBootReceiver"
    }
}

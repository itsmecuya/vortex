package wa.agent.cuya.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import androidx.core.app.NotificationCompat
import org.json.JSONObject
import wa.agent.cuya.MainActivity
import wa.agent.cuya.R
import wa.agent.cuya.runtime.JavetNodeRuntime
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Android 13–16 compliant Foreground Service hosting the shared WA AGENT Node.js runtime via Javet.
 *
 * Lifecycle guarantees:
 * - Persists unified desiredState ("RUNNING" / "STOPPED") in SharedPreferences.
 * - Uses START_STICKY while desiredState == "RUNNING" and START_NOT_STICKY when explicitly STOPPED.
 * - Bridges Android ConnectivityManager callbacks (Wi-Fi / Cellular / Offline) directly to
 *   the local Node runtime so reconnection happens automatically without pressing Reconnect.
 * - Updates the ongoing notification strictly from real runtime status (never fakes CONNECTED).
 */
class BotForegroundService : Service() {
    private var runtime: JavetNodeRuntime? = null
    private var connectivityManager: ConnectivityManager? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private val ioExecutor = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())
    private var pollingActive = false
    private var lastReportedNetwork: String = "unknown"

    private val statusPollRunnable = object : Runnable {
        override fun run() {
            if (!pollingActive) return
            ioExecutor.execute {
                val text = fetchHonestNotificationText()
                mainHandler.post {
                    if (pollingActive) updateNotification(text)
                }
            }
            mainHandler.postDelayed(this, STATUS_POLL_INTERVAL_MS)
        }
    }

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
        runtime = JavetNodeRuntime(applicationContext)
        connectivityManager = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
        registerNetworkMonitor()
    }

    private val commandEpoch = java.util.concurrent.atomic.AtomicInteger(0)

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val epoch = commandEpoch.incrementAndGet()
        if (intent?.action == ACTION_STOP) {
            setDesiredState(this, STATE_STOPPED)
            pollingActive = false
            mainHandler.removeCallbacks(statusPollRunnable)
            // Persist desiredState=STOPPED inside SQLite on a dedicated thread before terminating Node
            // so ioExecutor.shutdownNow() in onDestroy() cannot drop the request.
            val currentRuntime = runtime
            Thread({
                postLocalJson("/api/system/stop-all", "{}")
                mainHandler.post {
                    if (commandEpoch.get() != epoch) return@post
                    currentRuntime?.stop()
                    stopForeground(STOP_FOREGROUND_REMOVE)
                    stopSelf()
                }
            }, "wa-agent-stop-persist").apply {
                isDaemon = true
                start()
            }
            return START_NOT_STICKY
        }

        if (intent?.action == ACTION_ENSURE_RUNNING) {
            setDesiredState(this, STATE_RUNNING)
        }

        val notification = buildNotification("Menyiapkan runtime lokal WA AGENT...")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        runtime?.start()
        if (!pollingActive) {
            pollingActive = true
            mainHandler.postDelayed(statusPollRunnable, 2500L)
        }

        // Push current network classification immediately on service start
        val currentNet = classifyActiveNetwork()
        lastReportedNetwork = currentNet
        ioExecutor.execute {
            postLocalJson("/api/system/network-state", """{"state":"$currentNet"}""")
        }

        return if (getDesiredState(this) == STATE_RUNNING) START_STICKY else START_NOT_STICKY
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        // Android 15/16 dataSync foreground service timeout compliance — keep desiredState intact
        Log.w(TAG, "Foreground service timeout reached for type=$fgsType; suspending cleanly.")
        pollingActive = false
        mainHandler.removeCallbacks(statusPollRunnable)
        runtime?.stop()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf(startId)
    }

    override fun onDestroy() {
        pollingActive = false
        mainHandler.removeCallbacks(statusPollRunnable)
        unregisterNetworkMonitor()
        // Never overwrite desiredState here — only explicit ACTION_STOP writes STOPPED.
        runtime?.stop()
        runtime = null
        ioExecutor.shutdownNow()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun registerNetworkMonitor() {
        val cm = connectivityManager ?: return
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                notifyNetworkChanged(classifyActiveNetwork())
            }

            override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
                notifyNetworkChanged(classifyCapabilities(caps))
            }

            override fun onLost(network: Network) {
                // Verify no other validated network remains before marking offline
                notifyNetworkChanged(classifyActiveNetwork())
            }
        }
        try {
            cm.registerDefaultNetworkCallback(callback)
            networkCallback = callback
        } catch (t: Throwable) {
            Log.w(TAG, "Could not register NetworkCallback: ${t.message}")
        }
    }

    private fun unregisterNetworkMonitor() {
        val cb = networkCallback ?: return
        try {
            connectivityManager?.unregisterNetworkCallback(cb)
        } catch (_: Throwable) {
        }
        networkCallback = null
    }

    private fun notifyNetworkChanged(next: String) {
        if (next == lastReportedNetwork) return
        lastReportedNetwork = next
        setLastNetworkState(this, next)
        ioExecutor.execute {
            postLocalJson("/api/system/network-state", """{"state":"$next"}""")
        }
    }

    private fun classifyActiveNetwork(): String {
        val cm = connectivityManager ?: return "unknown"
        val active = cm.activeNetwork ?: return "offline"
        val caps = cm.getNetworkCapabilities(active) ?: return "offline"
        return classifyCapabilities(caps)
    }

    private fun classifyCapabilities(caps: NetworkCapabilities): String {
        if (!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) return "offline"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
            !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
        ) {
            return "offline"
        }
        return when {
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
            else -> "online"
        }
    }

    private fun postLocalJson(path: String, body: String) {
        var conn: HttpURLConnection? = null
        try {
            conn = (URL("http://127.0.0.1:$LOCAL_PORT$path").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 2000
                readTimeout = 2000
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("X-Requested-With", "wa-agent")
            }
            conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            conn.responseCode
        } catch (_: Throwable) {
            // Best-effort bridge call while Node server boots or stops
        } finally {
            conn?.disconnect()
        }
    }

    private fun fetchHonestNotificationText(): String {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL("http://127.0.0.1:$LOCAL_PORT/api/system/runtime-health").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 2000
                readTimeout = 2000
                setRequestProperty("X-Requested-With", "wa-agent")
            }
            if (conn.responseCode != 200) {
                return "Runtime lokal sedang memuat..."
            }
            val raw = conn.inputStream.bufferedReader().use { it.readText() }
            val json = JSONObject(raw)
            val connected = json.optInt("connectedCount", 0)
            val desired = json.optInt("runningDesiredCount", 0)
            val net = json.optString("networkState", "unknown")
            when {
                net == "offline" -> "Menunggu koneksi jaringan kembali..."
                connected > 0 -> "Terhubung ($connected akun aktif) · $net"
                desired > 0 -> "Menghubungkan ulang ($desired akun) · $net"
                else -> "Siap di perangkat lokal (tidak ada akun aktif)"
            }
        } catch (_: Throwable) {
            "Runtime lokal aktif · menunggu status koneksi"
        } finally {
            conn?.disconnect()
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val channel = NotificationChannel(
            CHANNEL_ID,
            getString(R.string.notification_channel_name),
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = getString(R.string.notification_channel_desc)
        }
        val nm = getSystemService(NotificationManager::class.java)
        nm?.createNotificationChannel(channel)
    }

    private fun updateNotification(contentText: String) {
        val nm = getSystemService(NotificationManager::class.java) ?: return
        nm.notify(NOTIFICATION_ID, buildNotification(contentText))
    }

    private fun buildNotification(contentText: String): Notification {
        val openIntent = Intent(this, MainActivity::class.java)
        val openPending = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        val stopIntent = Intent(this, BotForegroundService::class.java).apply {
            action = ACTION_STOP
        }
        val stopPending = PendingIntent.getService(
            this,
            1,
            stopIntent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("WA AGENT")
            .setContentText(contentText)
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setOngoing(true)
            .setContentIntent(openPending)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", stopPending)
            .build()
    }

    companion object {
        private const val TAG = "BotForegroundService"
        private const val LOCAL_PORT = 4822
        private const val STATUS_POLL_INTERVAL_MS = 10_000L
        const val PREFS_NAME = "wa_agent_runtime"
        const val KEY_DESIRED_STATE = "desired_state"
        const val KEY_NETWORK_STATE = "network_state"
        const val STATE_RUNNING = "RUNNING"
        const val STATE_STOPPED = "STOPPED"
        const val CHANNEL_ID = "wa_agent_runtime_channel"
        const val NOTIFICATION_ID = 4822
        const val ACTION_STOP = "wa.agent.cuya.ACTION_STOP"
        const val ACTION_ENSURE_RUNNING = "wa.agent.cuya.ACTION_ENSURE_RUNNING"

        fun getDesiredState(context: Context): String {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            return prefs.getString(KEY_DESIRED_STATE, STATE_STOPPED) ?: STATE_STOPPED
        }

        fun setDesiredState(context: Context, state: String) {
            val normalized = if (state == STATE_RUNNING) STATE_RUNNING else STATE_STOPPED
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_DESIRED_STATE, normalized)
                .commit()
        }

        fun getLastNetworkState(context: Context): String {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            return prefs.getString(KEY_NETWORK_STATE, "unknown") ?: "unknown"
        }

        fun setLastNetworkState(context: Context, state: String) {
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_NETWORK_STATE, state)
                .apply()
        }
    }
}

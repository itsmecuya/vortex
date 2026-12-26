package wa.agent.cuya

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import org.json.JSONObject
import wa.agent.cuya.service.BotForegroundService

/**
 * Origin-locked WebView dashboard loading the local WA AGENT server on 127.0.0.1:4822.
 * Closing the WebView activity NEVER stops BotForegroundService.
 */
class MainActivity : ComponentActivity() {
    private lateinit var webView: WebView

    private val notificationPermission = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) {
        startBotService()
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        webView = WebView(this)
        with(webView.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            userAgentString = "$userAgentString WaAgentAndroid/1.0.0"
        }

        webView.addJavascriptInterface(RestrictedNativeBridge(), "WaAgentNative")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val uri = request?.url ?: return true
                // Only permit loopback local runtime origin inside WebView
                val isLocal =
                    uri.scheme == "http" &&
                        (uri.host == "127.0.0.1" || uri.host == "localhost") &&
                        uri.port == LOCAL_PORT
                if (isLocal) return false

                // Open external main-frame links in system browser safely
                if (request.isForMainFrame && (uri.scheme == "https" || uri.scheme == "http")) {
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(uri.toString())))
                    } catch (_: Throwable) {
                        // No browser installed or intent blocked — stay safely inside WebView
                    }
                }
                return true
            }
        }

        setContentView(webView)
        ensureNotificationPermissionAndStart()
        webView.loadUrl("http://127.0.0.1:$LOCAL_PORT")
    }

    private fun ensureNotificationPermissionAndStart() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
                return
            }
        }
        startBotService()
    }

    private fun startBotService() {
        // Starts the local HTTP host so the Dashboard loads; Node respects each account's persisted desiredState.
        val intent = Intent(this, BotForegroundService::class.java)
        ContextCompat.startForegroundService(this, intent)
    }

    private inner class RestrictedNativeBridge {
        @JavascriptInterface
        fun startService() {
            BotForegroundService.setDesiredState(this@MainActivity, BotForegroundService.STATE_RUNNING)
            startBotService()
        }

        @JavascriptInterface
        fun stopService() {
            BotForegroundService.setDesiredState(this@MainActivity, BotForegroundService.STATE_STOPPED)
            val stopIntent = Intent(this@MainActivity, BotForegroundService::class.java).apply {
                action = BotForegroundService.ACTION_STOP
            }
            startService(stopIntent)
        }

        @JavascriptInterface
        fun setDesiredRunning(running: Boolean) {
            if (running) {
                BotForegroundService.setDesiredState(this@MainActivity, BotForegroundService.STATE_RUNNING)
                startBotService()
            } else {
                stopService()
            }
        }

        @JavascriptInterface
        fun getNativeRuntimeStatus(): String {
            return JSONObject()
                .put("platform", "android-api-${Build.VERSION.SDK_INT}")
                .put("versionName", "1.0.0")
                .put("packageId", "wa.agent.cuya")
                .put("desiredState", BotForegroundService.getDesiredState(this@MainActivity))
                .put("networkState", BotForegroundService.getLastNetworkState(this@MainActivity))
                .toString()
        }

        @JavascriptInterface
        fun getPlatformInfo(): String = "android-api-${Build.VERSION.SDK_INT}"
    }

    override fun onDestroy() {
        // Destroying the dashboard UI MUST NEVER stop the persistent BotForegroundService
        webView.destroy()
        super.onDestroy()
    }

    companion object {
        private const val LOCAL_PORT = 4822
    }
}

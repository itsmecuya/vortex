package com.vortex.core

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
import com.vortex.core.service.BotForegroundService

/**
 * Origin-locked WebView dashboard loading the local Vortex server on 127.0.0.1:4822.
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
            userAgentString = "$userAgentString VortexAndroid/2.0.0"
        }

        webView.addJavascriptInterface(RestrictedNativeBridge(), "VortexNative")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val uri = request?.url ?: return true
                // Only permit loopback local runtime origin inside WebView
                val isLocal = (uri.host == "127.0.0.1" || uri.host == "localhost") && uri.port == LOCAL_PORT
                if (isLocal) return false

                // Open external links in system browser safely
                if (uri.scheme == "https" || uri.scheme == "http") {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(uri.toString())))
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
        val intent = Intent(this, BotForegroundService::class.java)
        ContextCompat.startForegroundService(this, intent)
    }

    private inner class RestrictedNativeBridge {
        @JavascriptInterface
        fun startService() {
            startBotService()
        }

        @JavascriptInterface
        fun stopService() {
            stopService(Intent(this@MainActivity, BotForegroundService::class.java))
        }

        @JavascriptInterface
        fun getPlatformInfo(): String = "android-api-${Build.VERSION.SDK_INT}"
    }

    override fun onDestroy() {
        webView.destroy()
        super.onDestroy()
    }

    companion object {
        private const val LOCAL_PORT = 4822
    }
}

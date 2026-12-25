export interface AndroidBundleFile {
  path: string;
  language: 'kotlin' | 'xml' | 'json' | 'javascript' | 'yaml' | 'markdown' | 'properties';
  category: 'gradle' | 'kotlin' | 'manifest' | 'nodejs' | 'binaries' | 'ci';
  summaryId: string;
  summaryEn: string;
  content: string;
}

export const ANDROID_BUNDLE_META = {
  appName: 'Vortex Core',
  packageId: 'com.vortex.core',
  versionName: '1.0.0',
  versionCode: 1,
  compileSdk: 36,
  targetSdk: 36,
  minSdk: 26,
  abi: 'arm64-v8a',
  nodeVersion: '22.14.0',
  baileysVersion: '7.0.2',
  bundledBinaries: ['node (libnode.so)', 'ffmpeg', 'ffprobe', 'magick (ImageMagick)'],
  upstreamBot: 'https://github.com/teethaking/Vortex-WhatsApp-AI-Bot',
  upstreamUiRef: 'https://github.com/itsmecuya/CUYARA-Core',
} as const;

export function buildAndroidProjectFiles(): AndroidBundleFile[] {
  return [
    {
      path: 'settings.gradle.kts',
      language: 'kotlin',
      category: 'gradle',
      summaryId: 'Konfigurasi repositori Gradle Kotlin DSL untuk proyek Vortex Core',
      summaryEn: 'Gradle Kotlin DSL repository settings for Vortex Core',
      content: `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "VortexCore"
include(":app")
`,
    },
    {
      path: 'build.gradle.kts',
      language: 'kotlin',
      category: 'gradle',
      summaryId: 'Versi plugin Android Gradle Plugin 9.x (Android 16 API 36)',
      summaryEn: 'Root Android Gradle Plugin 9.x build configuration (Android 16 API 36)',
      content: `plugins {
    id("com.android.application") version "9.1.1" apply false
}
`,
    },
    {
      path: 'android/app/build.gradle.kts',
      language: 'kotlin',
      category: 'gradle',
      summaryId: 'Konfigurasi SDK Android 16 (API 36), ABI arm64-v8a, dan 16 KB page alignment',
      summaryEn: 'Android 16 (API 36) SDK config, arm64-v8a ABI filter, and 16 KB page alignment',
      content: `plugins {
    id("com.android.application")
}

android {
    namespace = "com.vortex.core"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.vortex.core"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "1.0.0"

        ndk {
            // Standalone arm64-v8a target bundling Node.js 22, FFmpeg, FFprobe & ImageMagick
            abiFilters += listOf("arm64-v8a")
        }

        buildConfigField("String", "NODE_VERSION", "\\"22.14.0\\"")
        buildConfigField("String", "BAILEYS_VERSION", "\\"7.0.2\\"")
        buildConfigField("boolean", "BUNDLED_MEDIA_BINARIES", "true")
    }

    buildFeatures {
        buildConfig = true
    }

    packaging {
        jniLibs {
            // Keep .so uncompressed for Android 15/16 16 KB page-size mmap compatibility
            useLegacyPackaging = false
        }
        resources {
            excludes += setOf("/META-INF/{AL2.0,LGPL2.1}")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.17.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.13.0")
    implementation("androidx.webkit:webkit:1.18.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")
}
`,
    },
    {
      path: 'android/app/src/main/AndroidManifest.xml',
      language: 'xml',
      category: 'manifest',
      summaryId: 'Manifest izin Android 16, Foreground Service dataSync, dan BootCompletedReceiver',
      summaryEn: 'Android 16 permissions, dataSync Foreground Service, and BootCompletedReceiver manifest',
      content: `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_DATA_SYNC" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
    <uses-permission android:name="android.permission.WAKE_LOCK" />
    <uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" />
    <uses-permission android:name="android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS" />
    <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />

    <application
        android:allowBackup="false"
        android:fullBackupContent="false"
        android:usesCleartextTraffic="false"
        android:networkSecurityConfig="@xml/network_security_config"
        android:enableOnBackInvokedCallback="true"
        android:resizeableActivity="true"
        android:extractNativeLibs="false"
        android:label="Vortex Core"
        android:supportsRtl="true"
        android:theme="@style/Theme.AppCompat.DayNight.NoActionBar">

        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:configChanges="orientation|screenSize|smallestScreenSize|screenLayout|keyboardHidden">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>

        <!--
            Android 15/16 (API 35-36) note:
            FOREGROUND_SERVICE_TYPE_DATA_SYNC is bounded to user-initiated active sessions
            with explicit notification controls (Start / Stop / Restart).
        -->
        <service
            android:name=".service.BotForegroundService"
            android:enabled="true"
            android:exported="false"
            android:foregroundServiceType="dataSync" />

        <receiver
            android:name=".service.BootCompletedReceiver"
            android:enabled="true"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
                <action android:name="android.intent.action.USER_UNLOCKED" />
            </intent-filter>
        </receiver>
    </application>
</manifest>
`,
    },
    {
      path: 'android/app/src/main/res/xml/network_security_config.xml',
      language: 'xml',
      category: 'manifest',
      summaryId: 'Pengecualian loopback 127.0.0.1 untuk jembatan lokal Node.js 22 ke WebView',
      summaryEn: 'Loopback 127.0.0.1 exception for local Node.js 22 bridge to WebView',
      content: `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="false" />
    <domain-config cleartextTrafficPermitted="true">
        <domain includeSubdomains="false">127.0.0.1</domain>
        <domain includeSubdomains="false">localhost</domain>
    </domain-config>
</network-security-config>
`,
    },
    {
      path: 'android/app/src/main/java/com/vortex/core/MainActivity.kt',
      language: 'kotlin',
      category: 'kotlin',
      summaryId: 'Host WebView Liquid Glass × Material You dengan jembatan Android native',
      summaryEn: 'WebView host for the Liquid Glass × Material You dashboard with native Android bridge',
      content: `package com.vortex.core

import android.annotation.SuppressLint
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.vortex.core.service.BotForegroundService

class MainActivity : AppCompatActivity() {
    private lateinit var webView: WebView

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            settings.allowFileAccess = true
            webViewClient = WebViewClient()
            addJavascriptInterface(VortexAndroidBridge(), "VortexAndroid")
        }

        setContentView(webView)
        webView.loadUrl("file:///android_asset/web/index.html")
    }

    inner class VortexAndroidBridge {
        @JavascriptInterface
        fun startService() {
            val intent = Intent(this@MainActivity, BotForegroundService::class.java).apply {
                action = BotForegroundService.ACTION_START
            }
            ContextCompat.startForegroundService(this@MainActivity, intent)
        }

        @JavascriptInterface
        fun stopService() {
            val intent = Intent(this@MainActivity, BotForegroundService::class.java).apply {
                action = BotForegroundService.ACTION_STOP
            }
            startService(intent)
        }

        @JavascriptInterface
        fun getDeviceSpec(): String {
            val abis = Build.SUPPORTED_ABIS.joinToString(",")
            return """{"sdk":\${Build.VERSION.SDK_INT},"abis":"$abis","node":"22.14.0","baileys":"7.0.2"}"""
        }
    }
}
`,
    },
    {
      path: 'android/app/src/main/java/com/vortex/core/service/BotForegroundService.kt',
      language: 'kotlin',
      category: 'kotlin',
      summaryId: 'Foreground Service Android 16 (dataSync) pengelola proses Node.js 22 & WakeLock',
      summaryEn: 'Android 16 dataSync Foreground Service managing the local Node.js 22 runtime & WakeLock',
      content: `package com.vortex.core.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import com.vortex.core.MainActivity
import com.vortex.core.runtime.LocalNodeRuntimeEngine
import com.vortex.core.runtime.RuntimeAssetExtractor

class BotForegroundService : Service() {

    companion object {
        const val CHANNEL_ID = "vortex_bot_runtime"
        const val NOTIFICATION_ID = 2207
        const val ACTION_START = "com.vortex.core.ACTION_START"
        const val ACTION_STOP = "com.vortex.core.ACTION_STOP"
    }

    private var wakeLock: PowerManager.WakeLock? = null
    private lateinit var runtimeEngine: LocalNodeRuntimeEngine

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
        val extractor = RuntimeAssetExtractor(this)
        runtimeEngine = LocalNodeRuntimeEngine(this, extractor)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                runtimeEngine.stop()
                releaseWakeLock()
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
            else -> {
                val notification = buildNotification("Node.js 22 · Baileys 7.0.2 aktif")
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    startForeground(
                        NOTIFICATION_ID,
                        notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                    )
                } else {
                    startForeground(NOTIFICATION_ID, notification)
                }
                acquireWakeLock()
                runtimeEngine.startAsync()
            }
        }
        return START_STICKY
    }

    private fun acquireWakeLock() {
        val pm = getSystemService(POWER_SERVICE) as PowerManager
        if (wakeLock?.isHeld != true) {
            wakeLock = pm.newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK,
                "VortexCore::NodeRuntimeLock"
            ).apply {
                setReferenceCounted(false)
                acquire(6 * 60 * 60 * 1000L) // aligned with API 35/36 dataSync cap
            }
        }
    }

    private fun releaseWakeLock() {
        if (wakeLock?.isHeld == true) {
            wakeLock?.release()
        }
        wakeLock = null
    }

    private fun buildNotification(statusText: String): Notification {
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE
        )
        val stopIntent = PendingIntent.getService(
            this,
            1,
            Intent(this, BotForegroundService::class.java).apply { action = ACTION_STOP },
            PendingIntent.FLAG_IMMUTABLE
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Vortex Core")
            .setContentText(statusText)
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setOngoing(true)
            .setContentIntent(openIntent)
            .addAction(android.R.drawable.ic_media_pause, "Stop", stopIntent)
            .build()
    }

    private fun createNotificationChannel() {
        val channel = NotificationChannel(
            CHANNEL_ID,
            "Vortex WhatsApp Bot Runtime",
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = "Keeps the embedded Node.js 22 & Baileys 7.0.2 runtime active"
        }
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(channel)
    }

    override fun onDestroy() {
        runtimeEngine.stop()
        releaseWakeLock()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
`,
    },
    {
      path: 'android/app/src/main/java/com/vortex/core/runtime/RuntimeAssetExtractor.kt',
      language: 'kotlin',
      category: 'kotlin',
      summaryId: 'Ekstraktor aset runtime Node.js 22, plugins Vortex, dan binary arm64-v8a ke internal storage',
      summaryEn: 'Extracts Node.js 22 runtime, Vortex plugins, and arm64-v8a binaries into internal storage',
      content: `package com.vortex.core.runtime

import android.content.Context
import java.io.File
import java.io.FileOutputStream

class RuntimeAssetExtractor(private val context: Context) {

    val runtimeRoot: File
        get() = File(context.filesDir, "bot-runtime")

    val binDir: File
        get() = File(runtimeRoot, "bin")

    fun ensureExtracted(): File {
        if (!runtimeRoot.exists()) {
            runtimeRoot.mkdirs()
        }
        if (!binDir.exists()) {
            binDir.mkdirs()
        }
        copyAssetDir("bot-runtime", runtimeRoot)
        markExecutables(listOf("node", "ffmpeg", "ffprobe", "magick"))
        return runtimeRoot
    }

    private fun copyAssetDir(assetPath: String, targetDir: File) {
        val entries = context.assets.list(assetPath) ?: return
        if (entries.isEmpty()) {
            val outFile = File(targetDir.parentFile, targetDir.name)
            outFile.parentFile?.mkdirs()
            context.assets.open(assetPath).use { input ->
                FileOutputStream(outFile).use { output -> input.copyTo(output) }
            }
            return
        }
        if (!targetDir.exists()) {
            targetDir.mkdirs()
        }
        for (name in entries) {
            copyAssetDir("$assetPath/$name", File(targetDir, name))
        }
    }

    private fun markExecutables(names: List<String>) {
        for (name in names) {
            val binary = File(binDir, name)
            if (binary.exists()) {
                binary.setExecutable(true, true)
            }
        }
    }
}
`,
    },
    {
      path: 'android/app/src/main/java/com/vortex/core/runtime/LocalNodeRuntimeEngine.kt',
      language: 'kotlin',
      category: 'kotlin',
      summaryId: 'Peluncur subproses Node.js 22 lokal dengan injeksi PATH untuk FFmpeg, FFprobe, dan ImageMagick',
      summaryEn: 'Local Node.js 22 subprocess launcher injecting PATH for FFmpeg, FFprobe, and ImageMagick',
      content: `package com.vortex.core.runtime

import android.content.Context
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.io.File

class LocalNodeRuntimeEngine(
    private val context: Context,
    private val extractor: RuntimeAssetExtractor
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var process: Process? = null
    private var readerJob: Job? = null

    fun startAsync() {
        if (process?.isAlive == true) return
        readerJob = scope.launch {
            val root = extractor.ensureExtracted()
            val binDir = extractor.binDir
            val nativeLibDir = context.applicationInfo.nativeLibraryDir
            val nodeBinary = File(nativeLibDir, "libnode.so").takeIf { it.exists() }
                ?: File(binDir, "node")

            val entry = File(root, "index.js")
            val envPath = "\${binDir.absolutePath}:$nativeLibDir:/system/bin"

            val pb = ProcessBuilder(nodeBinary.absolutePath, entry.absolutePath)
                .directory(root)
                .redirectErrorStream(true)

            pb.environment().apply {
                put("PATH", envPath)
                put("LD_LIBRARY_PATH", nativeLibDir)
                put("NODE_ENV", "production")
                put("FFMPEG_PATH", File(binDir, "ffmpeg").absolutePath)
                put("FFPROBE_PATH", File(binDir, "ffprobe").absolutePath)
                put("MAGICK_PATH", File(binDir, "magick").absolutePath)
                put("AUTH_DIR", File(context.noBackupFilesDir, "auth_info_baileys").absolutePath)
                put("PORT", "4822")
                put("HOST", "127.0.0.1")
            }

            try {
                process = pb.start()
                process?.inputStream?.bufferedReader()?.useLines { lines ->
                    lines.forEach { line -> Log.i("VortexNode", line) }
                }
            } catch (err: Exception) {
                Log.e("VortexNode", "Failed starting Node.js 22 runtime", err)
            }
        }
    }

    fun stop() {
        process?.destroy()
        process = null
        readerJob?.cancel()
        readerJob = null
    }
}
`,
    },
    {
      path: 'android/app/src/main/java/com/vortex/core/runtime/AndroidNativeMediaBridge.kt',
      language: 'kotlin',
      category: 'kotlin',
      summaryId: 'Jembatan native eksekusi FFmpeg, FFprobe, dan ImageMagick arm64-v8a dari Kotlin',
      summaryEn: 'Native Kotlin bridge executing bundled arm64-v8a FFmpeg, FFprobe, and ImageMagick binaries',
      content: `package com.vortex.core.runtime

import java.io.File

class AndroidNativeMediaBridge(private val binDir: File) {

    fun probeMediaJson(input: File): String {
        val ffprobe = File(binDir, "ffprobe")
        val process = ProcessBuilder(
            ffprobe.absolutePath,
            "-v", "quiet",
            "-print_format", "json",
            "-show_format",
            "-show_streams",
            input.absolutePath
        ).redirectErrorStream(true).start()

        val output = process.inputStream.bufferedReader().readText()
        process.waitFor()
        return output
    }

    fun buildStickerWebp(input: File, output: File, fps: Int = 15, quality: Int = 80): Int {
        val ffmpeg = File(binDir, "ffmpeg")
        val filter = "scale=512:512:force_original_aspect_ratio=decrease," +
            "pad=512:512:-1:-1:color=0x00000000,fps=$fps"
        val process = ProcessBuilder(
            ffmpeg.absolutePath,
            "-y",
            "-i", input.absolutePath,
            "-vf", filter,
            "-loop", "0",
            "-q:v", quality.toString(),
            "-an",
            output.absolutePath
        ).redirectErrorStream(true).start()

        return process.waitFor()
    }

    fun cropSquareWithImageMagick(input: File, output: File, quality: Int = 85): Int {
        val magick = File(binDir, "magick")
        val process = ProcessBuilder(
            magick.absolutePath,
            input.absolutePath,
            "-auto-orient",
            "-resize", "512x512^",
            "-gravity", "center",
            "-extent", "512x512",
            "-quality", quality.toString(),
            output.absolutePath
        ).redirectErrorStream(true).start()

        return process.waitFor()
    }
}
`,
    },
    {
      path: 'android/app/src/main/java/com/vortex/core/service/BootCompletedReceiver.kt',
      language: 'kotlin',
      category: 'kotlin',
      summaryId: 'Penerima boot Android untuk memulihkan sesi Foreground Service setelah restart',
      summaryEn: 'Boot receiver restoring the Foreground Service notification after reboot',
      content: `package com.vortex.core.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat

class BootCompletedReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        if (
            action == Intent.ACTION_BOOT_COMPLETED ||
            action == Intent.ACTION_MY_PACKAGE_REPLACED ||
            action == Intent.ACTION_USER_UNLOCKED
        ) {
            val prefs = context.getSharedPreferences("vortex_prefs", Context.MODE_PRIVATE)
            if (prefs.getBoolean("auto_start_on_boot", false)) {
                val svc = Intent(context, BotForegroundService::class.java).apply {
                    this.action = BotForegroundService.ACTION_START
                }
                ContextCompat.startForegroundService(context, svc)
            }
        }
    }
}
`,
    },
    {
      path: 'android/app/src/main/assets/bot-runtime/package.json',
      language: 'json',
      category: 'nodejs',
      summaryId: 'Manifest runtime Node.js 22 & @whiskeysockets/baileys 7.0.2 untuk Vortex Core',
      summaryEn: 'Node.js 22 & @whiskeysockets/baileys 7.0.2 runtime manifest for Vortex Core',
      content: `{
  "name": "vortex-core-android-runtime",
  "version": "1.0.0",
  "description": "Standalone Node.js 22 + Baileys 7.0.2 runtime importing teethaking/Vortex-WhatsApp-AI-Bot",
  "main": "index.js",
  "engines": {
    "node": ">=22.0.0"
  },
  "scripts": {
    "start": "node index.js"
  },
  "dependencies": {
    "@whiskeysockets/baileys": "7.0.2",
    "dotenv": "^16.4.5",
    "node-webpmux": "^3.2.1",
    "pino": "^9.4.0",
    "qrcode-terminal": "^0.12.0",
    "yt-search": "^2.13.1"
  }
}
`,
    },
    {
      path: 'android/app/src/main/assets/bot-runtime/index.js',
      language: 'javascript',
      category: 'nodejs',
      summaryId: 'Entrypoint lokal Baileys 7.0.2 + HTTP bridge 127.0.0.1:4822 + wrapper FFmpeg/ImageMagick',
      summaryEn: 'Local Baileys 7.0.2 entrypoint + 127.0.0.1:4822 HTTP bridge + FFmpeg/ImageMagick wrappers',
      content: `import http from 'node:http';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys';
import pino from 'pino';

const execFileAsync = promisify(execFile);
const PORT = Number(process.env.PORT || 4822);
const HOST = process.env.HOST || '127.0.0.1';
const AUTH_DIR = process.env.AUTH_DIR || path.resolve('./auth_info_baileys');

export const mediaBinaries = {
  ffmpeg: process.env.FFMPEG_PATH || 'ffmpeg',
  ffprobe: process.env.FFPROBE_PATH || 'ffprobe',
  magick: process.env.MAGICK_PATH || 'magick',
};

let connectionState = 'idle';
let lastPairingCode = null;
let sock = null;

async function verifyBinaries() {
  const results = {};
  for (const [name, bin] of Object.entries(mediaBinaries)) {
    try {
      const arg = name === 'magick' ? '-version' : '-version';
      const { stdout } = await execFileAsync(bin, [arg], { timeout: 4000 });
      results[name] = stdout.split('\\n')[0] || 'available';
    } catch {
      results[name] = 'missing';
    }
  }
  return results;
}

async function startSocket({ phoneNumber, usePairingCode } = {}) {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion();
  connectionState = 'connecting';

  sock = makeWASocket({
    version,
    logger: pino({ level: 'silent' }),
    auth: state,
    browser: ['Vortex Core Android', 'Chrome', '1.0.0'],
  });

  sock.ev.on('creds.update', saveCreds);

  if (usePairingCode && !sock.authState.creds.registered && phoneNumber) {
    setTimeout(async () => {
      try {
        lastPairingCode = await sock.requestPairingCode(phoneNumber.replace(/\\D/g, ''));
      } catch (err) {
        console.error('Pairing error:', err.message);
      }
    }, 2000);
  }

  sock.ev.on('connection.update', ({ connection, lastDisconnect }) => {
    if (connection === 'open') {
      connectionState = 'connected';
    } else if (connection === 'close') {
      const status = lastDisconnect?.error?.output?.statusCode;
      connectionState = 'disconnected';
      if (status !== DisconnectReason.loggedOut) {
        setTimeout(() => startSocket({ phoneNumber, usePairingCode }), 3500);
      }
    }
  });
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (req.url === '/health') {
    const binaries = await verifyBinaries();
    res.end(
      JSON.stringify({
        ok: true,
        node: process.version,
        baileys: '7.0.2',
        state: connectionState,
        pairingCode: lastPairingCode,
        binaries,
      })
    );
    return;
  }
  res.statusCode = 404;
  res.end(JSON.stringify({ error: 'Not found' }));
});

server.listen(PORT, HOST, () => {
  console.log(\`Vortex Core local bridge ready on http://\${HOST}:\${PORT}\`);
});
`,
    },
    {
      path: 'android/app/src/main/assets/bot-runtime/bin/README.md',
      language: 'markdown',
      category: 'binaries',
      summaryId: 'Panduan penempatan binary arm64-v8a (libnode.so, ffmpeg, ffprobe, magick)',
      summaryEn: 'Placement guide for arm64-v8a binaries (libnode.so, ffmpeg, ffprobe, magick)',
      content: `# Bundled arm64-v8a Binaries (Android 16 / API 36)

Place prebuilt static **arm64-v8a** binaries (16 KB ELF page-aligned for Android 15/16) in the paths below before building the APK:

| Component | Target Path | Version Target |
|---|---|---|
| Node.js 22 Runtime | \`android/app/src/main/jniLibs/arm64-v8a/libnode.so\` | Node.js \`22.14.0\` |
| FFmpeg | \`android/app/src/main/assets/bot-runtime/bin/ffmpeg\` | FFmpeg \`7.1+\` (libopus, libwebp, libx264, libmp3lame) |
| FFprobe | \`android/app/src/main/assets/bot-runtime/bin/ffprobe\` | FFprobe \`7.1+\` |
| ImageMagick | \`android/app/src/main/assets/bot-runtime/bin/magick\` | ImageMagick \`7.1+\` (WebP/PNG/JPEG) |

## References
- Upstream Bot Engine: https://github.com/teethaking/Vortex-WhatsApp-AI-Bot
- UI/UX Dashboard Reference: https://github.com/itsmecuya/CUYARA-Core
- WebSocket Library: \`@whiskeysockets/baileys@7.0.2\`
`,
    },
    {
      path: '.github/workflows/build-apk.yml',
      language: 'yaml',
      category: 'ci',
      summaryId: 'Workflow GitHub Actions otomatis untuk build APK arm64-v8a Android 16',
      summaryEn: 'Automated GitHub Actions workflow compiling the Android 16 arm64-v8a APK',
      content: `name: Build Vortex Core Android 16 APK

on:
  push:
    branches: [main]
  workflow_dispatch:

jobs:
  build-android:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Setup Node.js 22
        uses: actions/setup-node@v4
        with:
          node-version: "22"

      - name: Setup Java 17
        uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: "17"

      - name: Build Liquid Glass Web Dashboard
        run: |
          npm ci
          npm run build
          mkdir -p android/app/src/main/assets/web
          cp -r dist/* android/app/src/main/assets/web/

      - name: Install Vortex Bot Runtime Dependencies
        working-directory: android/app/src/main/assets/bot-runtime
        run: npm install --omit=dev

      - name: Build Debug APK (arm64-v8a, API 36)
        working-directory: android
        run: gradle assembleDebug --no-daemon

      - name: Upload APK Artifact
        uses: actions/upload-artifact@v4
        with:
          name: vortex-core-arm64-v8a-apk
          path: android/app/build/outputs/apk/debug/*.apk
`,
    },
  ];
}

package wa.agent.cuya.runtime

import android.content.Context
import android.util.Log
import com.caoccao.javet.interop.NodeRuntime
import com.caoccao.javet.interop.V8Host
import wa.agent.cuya.security.KeystoreVault
import java.io.File
import java.security.SecureRandom
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Embedded Node.js runtime powered by Javet Node Android.
 * Never invokes libnode.so via ProcessBuilder.
 */
class JavetNodeRuntime(private val context: Context) {
    private val running = AtomicBoolean(false)
    private var workerThread: Thread? = null
    @Volatile
    private var nodeRuntime: NodeRuntime? = null

    val localPort: Int = 4822

    fun isRunning(): Boolean = running.get()

    private fun getOrCreateMasterKey(): String {
        val prefs = context.getSharedPreferences("vortex_vault", Context.MODE_PRIVATE)
        val stored = prefs.getString("master_key_enc", null)
        if (!stored.isNullOrBlank()) {
            KeystoreVault.decrypt(stored)?.let { return it }
        }
        val bytes = ByteArray(32)
        SecureRandom().nextBytes(bytes)
        val hex = bytes.joinToString("") { "%02x".format(it) }
        prefs.edit().putString("master_key_enc", KeystoreVault.encrypt(hex)).apply()
        return hex
    }

    fun start() {
        if (!running.compareAndSet(false, true)) return

        workerThread = Thread({
            var runtime: NodeRuntime? = null
            try {
                val runtimeDir = AssetExtractor.extractIfNeeded(context)
                val dataDir = File(context.noBackupFilesDir, "data").apply { mkdirs() }
                val entryFile = File(runtimeDir, "entry.mjs")
                val masterKey = getOrCreateMasterKey()

                val ffmpegPath = File(context.applicationInfo.nativeLibraryDir, "libffmpeg.so")
                    .takeIf { it.exists() }?.absolutePath ?: ""
                val ffprobePath = File(context.applicationInfo.nativeLibraryDir, "libffprobe.so")
                    .takeIf { it.exists() }?.absolutePath ?: ""

                runtime = V8Host.getNodeInstance().createV8Runtime()
                nodeRuntime = runtime

                // Inject scoped environment values before booting the shared core entrypoint
                val bootstrapJs = """
                    process.env.PORT = ${localPort};
                    process.env.NODE_ENV = 'production';
                    process.env.VORTEX_DATA_DIR = ${quoteJs(dataDir.absolutePath)};
                    process.env.VORTEX_MASTER_KEY = ${quoteJs(masterKey)};
                    process.env.WA_AGENT_ANDROID_SERVICE = '1';
                    if (${quoteJs(ffmpegPath)}) process.env.FFMPEG_PATH = ${quoteJs(ffmpegPath)};
                    if (${quoteJs(ffprobePath)}) process.env.FFPROBE_PATH = ${quoteJs(ffprobePath)};
                """.trimIndent()
                runtime.getExecutor(bootstrapJs).executeVoid()

                if (!entryFile.exists()) {
                    Log.e(TAG, "Missing bundled bot-runtime/entry.mjs at ${entryFile.absolutePath}")
                    return@Thread
                }

                runtime.getExecutor(entryFile).setModule(true).executeVoid()
                while (running.get()) {
                    runtime.await()
                    Thread.sleep(50)
                }
            } catch (t: Throwable) {
                Log.e(TAG, "Javet Node runtime terminated: ${t.message}", t)
            } finally {
                running.set(false)
                try {
                    runtime?.close()
                } catch (_: Exception) {
                }
                nodeRuntime = null
            }
        }, "vortex-javet-node").apply {
            isDaemon = true
            start()
        }
    }

    @Synchronized
    fun stop() {
        running.set(false)
        val thread = workerThread
        try {
            nodeRuntime?.terminateExecution()
        } catch (_: Exception) {
        }
        thread?.interrupt()
        if (thread != null && Thread.currentThread() !== thread) {
            try {
                thread.join(1000L)
            } catch (_: InterruptedException) {
                Thread.currentThread().interrupt()
            }
        }
        workerThread = null
    }

    private fun quoteJs(value: String): String {
        val escaped = value
            .replace("\\", "\\\\")
            .replace("'", "\\'")
            .replace("\n", "\\n")
            .replace("\r", "\\r")
        return "'$escaped'"
    }

    companion object {
        private const val TAG = "JavetNodeRuntime"
    }
}

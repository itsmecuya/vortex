package com.vortex.core.runtime

import android.content.Context
import java.io.File
import java.security.MessageDigest

/**
 * Extracts bundled assets/bot-runtime safely into app noBackupFilesDir
 * with strict path traversal protection.
 */
object AssetExtractor {
    private const val ASSET_ROOT = "bot-runtime"

    fun extractIfNeeded(context: Context): File {
        val targetDir = File(context.noBackupFilesDir, ASSET_ROOT)
        targetDir.mkdirs()
        copyAssetDir(context, ASSET_ROOT, targetDir, targetDir)
        return targetDir
    }

    private fun copyAssetDir(
        context: Context,
        assetPath: String,
        targetDir: File,
        rootDir: File
    ) {
        val entries = context.assets.list(assetPath) ?: return
        if (entries.isEmpty()) {
            // Single asset file
            val canonicalRoot = rootDir.canonicalPath + File.separator
            val canonicalTarget = targetDir.canonicalPath
            if (!canonicalTarget.startsWith(canonicalRoot)) {
                throw SecurityException("Refusing to extract asset outside sandbox root: $canonicalTarget")
            }
            targetDir.parentFile?.mkdirs()
            val assetBytes = context.assets.open(assetPath).use { it.readBytes() }
            if (targetDir.exists()) {
                val existingHash = sha256(targetDir.readBytes())
                val incomingHash = sha256(assetBytes)
                if (existingHash == incomingHash) return
            }
            targetDir.writeBytes(assetBytes)
            return
        }

        targetDir.mkdirs()
        for (name in entries) {
            val childAsset = "$assetPath/$name"
            val childTarget = File(targetDir, name)
            copyAssetDir(context, childAsset, childTarget, rootDir)
        }
    }

    private fun sha256(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        return digest.joinToString("") { "%02x".format(it) }
    }
}

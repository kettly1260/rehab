package io.github.zepplife.exporter.export

import android.content.ContentValues
import android.content.Context
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import java.io.File
import java.io.FileOutputStream
import java.io.OutputStream

object ExportStorage {
    private const val EXPORT_SUBDIR = "ZeppLifeExport"

    data class SavedLocation(
        val displayPath: String,
        val uriString: String?,
        val sizeBytes: Long
    )

    fun saveStream(
        context: Context,
        fileName: String,
        mimeType: String,
        writer: (OutputStream) -> Unit
    ): SavedLocation {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            saveViaMediaStore(context, fileName, mimeType, writer)
        } else {
            saveLegacyFile(context, fileName, writer)
        }
    }

    private fun saveViaMediaStore(
        context: Context,
        fileName: String,
        mimeType: String,
        writer: (OutputStream) -> Unit
    ): SavedLocation {
        val resolver = context.contentResolver
        val relativePath = "${Environment.DIRECTORY_DOWNLOADS}/$EXPORT_SUBDIR"
        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, fileName)
            put(MediaStore.Downloads.MIME_TYPE, mimeType)
            put(MediaStore.Downloads.RELATIVE_PATH, relativePath)
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
            ?: throw IllegalStateException("无法在 MediaStore.Downloads 创建文件: $fileName")

        var sizeBytes = 0L
        try {
            val outStream = resolver.openOutputStream(uri)
                ?: throw IllegalStateException("无法打开输出流: $uri")
            outStream.use { raw ->
                val counting = CountingOutputStream(raw)
                writer(counting)
                counting.flush()
                sizeBytes = counting.bytesWritten
            }
            val done = ContentValues().apply {
                put(MediaStore.Downloads.IS_PENDING, 0)
            }
            resolver.update(uri, done, null, null)
            return SavedLocation(
                displayPath = "内部存储/$relativePath/$fileName",
                uriString = uri.toString(),
                sizeBytes = sizeBytes
            )
        } catch (t: Throwable) {
            try {
                resolver.delete(uri, null, null)
            } catch (_: Exception) {
            }
            throw t
        }
    }

    @Suppress("DEPRECATION")
    private fun saveLegacyFile(
        context: Context,
        fileName: String,
        writer: (OutputStream) -> Unit
    ): SavedLocation {
        val publicDir = File(
            Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
            EXPORT_SUBDIR
        )
        val targetDir = if (publicDir.mkdirs() || publicDir.exists()) {
            publicDir
        } else {
            val fallbackBase = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
                ?: context.filesDir
            File(fallbackBase, EXPORT_SUBDIR).apply { mkdirs() }
        }
        val file = File(targetDir, fileName)
        var sizeBytes = 0L
        FileOutputStream(file).use { raw ->
            val counting = CountingOutputStream(raw)
            writer(counting)
            counting.flush()
            sizeBytes = counting.bytesWritten
        }
        return SavedLocation(
            displayPath = file.absolutePath,
            uriString = null,
            sizeBytes = sizeBytes
        )
    }

    private class CountingOutputStream(private val delegate: OutputStream) : OutputStream() {
        var bytesWritten: Long = 0L
            private set

        override fun write(b: Int) {
            delegate.write(b)
            bytesWritten++
        }

        override fun write(b: ByteArray) {
            delegate.write(b)
            bytesWritten += b.size
        }

        override fun write(b: ByteArray, off: Int, len: Int) {
            delegate.write(b, off, len)
            bytesWritten += len
        }

        override fun flush() {
            delegate.flush()
        }

        override fun close() {
            delegate.close()
        }
    }
}

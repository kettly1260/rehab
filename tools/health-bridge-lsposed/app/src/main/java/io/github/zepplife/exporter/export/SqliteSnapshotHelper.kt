package io.github.zepplife.exporter.export

import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.util.UUID

object SqliteSnapshotHelper {
    private val SQLITE_MAGIC = "SQLite format 3\u0000".toByteArray(Charsets.US_ASCII)
    private val SYSTEM_TABLES = setOf("android_metadata", "sqlite_sequence", "room_master_table")

    fun getDatabasesDir(context: Context): File? {
        val probe = context.getDatabasePath("probe")
        val dir = probe.parentFile
        return if (dir != null && dir.exists() && dir.isDirectory) dir else null
    }

    /**
     * Discovers all SQLite databases inside the app's databases/ directory
     * by checking the 16-byte SQLite magic header.
     * Essential because Zepp Life's main DB (origin_db / origin_db_<uid>) has NO .db extension.
     */
    fun discoverSqliteDatabases(context: Context): List<File> {
        val dir = getDatabasesDir(context) ?: return emptyList()
        val files = dir.listFiles() ?: return emptyList()
        return files
            .filter { file ->
                file.isFile &&
                    !file.name.endsWith("-wal") &&
                    !file.name.endsWith("-shm") &&
                    !file.name.endsWith("-journal") &&
                    hasSqliteHeader(file)
            }
            .sortedBy { it.name }
    }

    fun hasSqliteHeader(file: File): Boolean {
        if (!file.exists() || !file.canRead() || file.length() < SQLITE_MAGIC.size) return false
        return try {
            val header = ByteArray(SQLITE_MAGIC.size)
            FileInputStream(file).use { input ->
                var readTotal = 0
                while (readTotal < header.size) {
                    val r = input.read(header, readTotal, header.size - readTotal)
                    if (r <= 0) break
                    readTotal += r
                }
                readTotal == SQLITE_MAGIC.size && header.contentEquals(SQLITE_MAGIC)
            }
        } catch (_: Exception) {
            false
        }
    }

    /**
     * Copies dbFile (plus -wal and -shm if present) into an isolated temp directory
     * under cacheDir, opens it READ_ONLY, invokes block, and cleans up in finally.
     */
    fun <T> withReadOnlySnapshot(
        context: Context,
        dbFile: File,
        block: (SQLiteDatabase) -> T
    ): T {
        val snapshotDir = File(context.cacheDir, "zepp_export_snap_${UUID.randomUUID()}")
        snapshotDir.mkdirs()
        val copiedDb = File(snapshotDir, dbFile.name)
        var db: SQLiteDatabase? = null
        try {
            copyFile(dbFile, copiedDb)
            val wal = File(dbFile.parentFile, "${dbFile.name}-wal")
            if (wal.exists() && wal.isFile) {
                copyFile(wal, File(snapshotDir, wal.name))
            }
            val shm = File(dbFile.parentFile, "${dbFile.name}-shm")
            if (shm.exists() && shm.isFile) {
                copyFile(shm, File(snapshotDir, shm.name))
            }
            db = SQLiteDatabase.openDatabase(
                copiedDb.absolutePath,
                null,
                SQLiteDatabase.OPEN_READONLY or SQLiteDatabase.NO_LOCALIZED_COLLATORS
            )
            return block(db)
        } finally {
            try {
                db?.close()
            } catch (_: Exception) {
            }
            snapshotDir.deleteRecursively()
        }
    }

    fun listUserTables(db: SQLiteDatabase): List<String> {
        val tables = ArrayList<String>()
        db.rawQuery(
            "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name",
            null
        ).use { cursor ->
            while (cursor.moveToNext()) {
                val name = cursor.getString(0) ?: continue
                if (name !in SYSTEM_TABLES && !name.startsWith("sqlite_")) {
                    tables.add(name)
                }
            }
        }
        return tables
    }

    fun countRows(db: SQLiteDatabase, tableName: String): Long {
        return try {
            val safeName = tableName.replace("\"", "\"\"")
            db.rawQuery("SELECT COUNT(*) FROM \"$safeName\"", null).use { cursor ->
                if (cursor.moveToFirst()) cursor.getLong(0) else 0L
            }
        } catch (_: Exception) {
            0L
        }
    }

    fun listColumns(db: SQLiteDatabase, tableName: String): List<String> {
        val cols = ArrayList<String>()
        val safeName = tableName.replace("\"", "\"\"")
        db.rawQuery("PRAGMA table_info(\"$safeName\")", null).use { cursor ->
            val nameIdx = cursor.getColumnIndex("name")
            while (cursor.moveToNext()) {
                if (nameIdx >= 0) {
                    cursor.getString(nameIdx)?.let { cols.add(it) }
                }
            }
        }
        return cols
    }

    fun copyFile(src: File, dst: File) {
        FileInputStream(src).use { input ->
            FileOutputStream(dst).use { output ->
                input.copyTo(output, bufferSize = 64 * 1024)
            }
        }
    }
}

fun Cursor.getStringOrNull(columnName: String): String? {
    val idx = getColumnIndex(columnName)
    if (idx < 0 || isNull(idx)) return null
    return try {
        getString(idx)
    } catch (_: Exception) {
        null
    }
}

fun Cursor.getLongOrNull(columnName: String): Long? {
    val idx = getColumnIndex(columnName)
    if (idx < 0 || isNull(idx)) return null
    return try {
        getLong(idx)
    } catch (_: Exception) {
        getString(idx)?.toLongOrNull()
    }
}

fun Cursor.getIntOrNull(columnName: String): Int? {
    val idx = getColumnIndex(columnName)
    if (idx < 0 || isNull(idx)) return null
    return try {
        getInt(idx)
    } catch (_: Exception) {
        getString(idx)?.toIntOrNull()
    }
}

fun Cursor.getDoubleOrNull(columnName: String): Double? {
    val idx = getColumnIndex(columnName)
    if (idx < 0 || isNull(idx)) return null
    return try {
        getDouble(idx)
    } catch (_: Exception) {
        getString(idx)?.toDoubleOrNull()
    }
}

fun Cursor.getValueAsString(index: Int): String? {
    if (index < 0 || isNull(index)) return null
    return when (getType(index)) {
        Cursor.FIELD_TYPE_NULL -> null
        Cursor.FIELD_TYPE_INTEGER -> getLong(index).toString()
        Cursor.FIELD_TYPE_FLOAT -> ExportFormatUtils.formatNumber(getDouble(index))
        Cursor.FIELD_TYPE_STRING -> getString(index)
        Cursor.FIELD_TYPE_BLOB -> "<BLOB:${getBlob(index).size}B>"
        else -> null
    }
}

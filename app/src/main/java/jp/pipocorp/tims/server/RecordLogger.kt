package jp.pipocorp.tims.server

import java.io.BufferedWriter
import java.io.File
import java.io.FileOutputStream
import java.io.OutputStreamWriter
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * 運転記録 (JSONL)。1行1メッセージ。
 * 保存先: Android/data/jp.pipocorp.tims/files/logs/ (権限不要、PCからUSBで取り出せる)
 * アプリを起動するたびに新しいファイルを作る。
 */
class RecordLogger(private val dir: File?) {
    private var writer: BufferedWriter? = null
    var fileName: String? = null
        private set
    val dirPath: String get() = dir?.absolutePath ?: "(保存不可)"

    @Synchronized
    fun write(line: String) {
        val w = writer ?: open() ?: return
        try {
            w.write(line)
            w.newLine()
            w.flush()
        } catch (e: Exception) {
            e.printStackTrace()
        }
    }

    private fun open(): BufferedWriter? {
        val d = dir ?: return null
        return try {
            d.mkdirs()
            val name = SimpleDateFormat("yyyy-MM-dd_HH-mm-ss", Locale.US).format(Date()) + ".jsonl"
            fileName = name
            BufferedWriter(OutputStreamWriter(FileOutputStream(File(d, name), true), Charsets.UTF_8)).also { writer = it }
        } catch (e: Exception) {
            e.printStackTrace()
            null
        }
    }

    @Synchronized
    fun close() {
        try { writer?.close() } catch (_: Exception) {}
        writer = null
    }
}

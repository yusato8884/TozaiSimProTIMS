package jp.pipocorp.tims

import android.app.Application
import android.os.Build
import android.util.Log
import jp.pipocorp.tims.midi.MidiTransport
import jp.pipocorp.tims.server.RecordLogger
import jp.pipocorp.tims.server.TimsServer

/** アプリ起動と同時にサーバーを立ち上げる (Activity が作り直されても止まらない) */
class TimsApp : Application() {
    var server: TimsServer? = null
        private set
    var startError: String? = null
        private set
    /** USB MIDI 接続 (Android 6.0 以上) */
    var midi: Any? = null
        private set

    override fun onCreate() {
        super.onCreate()
        val logger = RecordLogger(getExternalFilesDir("logs"))
        val s = TimsServer(PORT, { path -> try { assets.open(path) } catch (_: Exception) { null } }, logger)
        try {
            s.start()
            server = s
            Log.i(TAG, "server started on :$PORT")
            startMidi(s)
        } catch (e: Exception) {
            startError = e.message ?: e.toString()
            Log.e(TAG, "server start failed", e)
        }
    }

    private fun startMidi(s: TimsServer) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            s.extraStatus = { it.put("midi", org.json.JSONObject().put("state", "unsupported")) }
            return
        }
        try {
            val m = MidiTransport(this, s.relay)
            m.start()
            midi = m
            s.extraStatus = { it.put("midi", m.statusJson()) }
        } catch (e: Exception) {
            Log.e(TAG, "midi start failed", e)
            s.extraStatus = { it.put("midi", org.json.JSONObject().put("state", "error").put("error", e.toString())) }
        }
    }

    companion object {
        const val PORT = 8765
        const val TAG = "pipoTIMS"
    }
}

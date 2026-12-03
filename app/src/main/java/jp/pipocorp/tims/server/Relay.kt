package jp.pipocorp.tims.server

import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * TIMS プロトコル v1 の中継 (Tozai Sim Pro の src/lib/tims/protocol.js と同じ仕様)
 *
 *   シミュレーター (role=sim, PCのブラウザ) 1台 ⇔ TIMS画面 (role=tims) 複数台
 *
 * - 最初のメッセージ hello で役割を登録 → welcome / peers を返す
 * - sim → tims : telemetry / systems / 各種イベントを全TIMSへ配信
 * - tims → sim : cmd を転送し、ack は要求した端末にだけ返す
 * - 最後の状態をキャッシュし、後から接続したTIMSへ state.full で即送信
 */
class Relay(private val logger: RecordLogger?) {

    data class ClientInfo(
        val id: String,
        var role: String? = null,
        var name: String = "",
        val ip: String,
        val since: Long = System.currentTimeMillis(),
    )

    private class Pending(val conn: Peer, val at: Long)

    private val clients = ConcurrentHashMap<Peer, ClientInfo>()
    private val pending = ConcurrentHashMap<String, Pending>()
    private val seq = AtomicInteger(0)
    private val lock = Any()
    @Volatile private var sim: Peer? = null
    @Volatile private var cacheTelemetry: JSONObject? = null
    @Volatile private var cacheSystems: JSONObject? = null
    private val timer = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "relay-timer").apply { isDaemon = true } }

    fun start() {
        // 死活監視 (USBケーブルが抜けた等) と応答待ちの掃除
        timer.scheduleWithFixedDelay({
            try {
                for (c in clients.keys) {
                    if (!c.alive) { c.close(1001, "timeout"); continue }
                    c.alive = false
                    c.ping()
                }
                val now = System.currentTimeMillis()
                val it = pending.entries.iterator()
                while (it.hasNext()) if (now - it.next().value.at > 10_000) it.remove()
            } catch (e: Exception) { e.printStackTrace() }
        }, 10, 10, TimeUnit.SECONDS)
    }

    fun stop() {
        timer.shutdownNow()
        clients.keys.forEach { it.close(1001, "shutdown") }
    }

    fun attach(conn: Peer) {
        val info = ClientInfo(id = "c${seq.incrementAndGet()}", ip = conn.remote)
        clients[conn] = info
        conn.onText = { c, text -> onMessage(c, text) }
        conn.onClose = { c -> onClose(c) }
        conn.start()
        // 5秒以内に hello が無ければ切断
        timer.schedule({ if (clients[conn]?.role == null && conn.isOpen) { sendErr(conn, "HELLO_TIMEOUT"); conn.close(4000, "hello timeout") } }, 5, TimeUnit.SECONDS)
    }

    // ── 状態 ────────────────────────────────────────────────────────────
    fun peers(): JSONObject = JSONObject()
        .put("sim", sim != null)
        .put("tims", clients.values.count { it.role == ROLE_TIMS })

    fun clientsJson(): JSONArray {
        val arr = JSONArray()
        clients.values.forEach {
            arr.put(JSONObject().put("id", it.id).put("role", it.role ?: JSONObject.NULL).put("name", it.name).put("ip", it.ip).put("since", it.since))
        }
        return arr
    }

    // ── 受信処理 ────────────────────────────────────────────────────────
    private fun onMessage(conn: Peer, text: String) {
        val info = clients[conn] ?: return
        val msg = try { JSONObject(text) } catch (_: Exception) { sendErr(conn, "BAD_JSON"); return }
        val type = msg.optString("type", "")
        if (type.isEmpty()) return

        if (info.role == null) {
            if (type != "hello") { sendErr(conn, "HELLO_REQUIRED"); return }
            val p = msg.optJSONObject("payload") ?: JSONObject()
            val role = p.optString("role")
            if (role != ROLE_SIM && role != ROLE_TIMS) { sendErr(conn, "BAD_ROLE"); conn.close(4001, "bad role"); return }
            info.role = role
            info.name = p.optString("name").take(40)
            synchronized(lock) {
                if (role == ROLE_SIM) {
                    val old = sim
                    if (old != null && old !== conn) { sendErr(old, "REPLACED", "新しいシミュレーターが接続しました"); old.close(4002, "replaced") }
                    sim = conn
                    cacheTelemetry = null
                    cacheSystems = null
                }
            }
            send(conn, "welcome", JSONObject().put("clientId", info.id).put("protocol", PROTOCOL_VERSION).put("bridge", BRIDGE_NAME).put("peers", peers()))
            broadcastPeers()
            if (role == ROLE_TIMS) {
                val t = cacheTelemetry
                val s = cacheSystems
                if (t != null && s != null) send(conn, "state.full", JSONObject().put("telemetry", t).put("systems", s))
                sim?.let { send(it, "state.request", JSONObject()) }
            } else if (clients.values.any { it.role == ROLE_TIMS }) {
                // 先にTIMSが待っていた場合は、シミュレーターに全状態を送らせる
                send(conn, "state.request", JSONObject())
            }
            return
        }

        if (info.role == ROLE_SIM) {
            if (type == "ack") {
                val p = pending.remove(msg.optString("id"))
                p?.conn?.sendText(text)
                return
            }
            when (type) {
                "telemetry" -> cacheTelemetry = msg.optJSONObject("payload")
                "systems" -> cacheSystems = msg.optJSONObject("payload")
                "state.full" -> msg.optJSONObject("payload")?.let {
                    cacheTelemetry = it.optJSONObject("telemetry")
                    cacheSystems = it.optJSONObject("systems")
                }
            }
            if (type in LOGGED_TYPES) logger?.write(text)
            val highFreq = type == "telemetry" || type == "systems"
            for ((c, i) in clients) if (i.role == ROLE_TIMS) c.sendText(text, droppable = highFreq)
            return
        }

        // role == tims
        when (type) {
            "cmd" -> {
                val id = msg.optString("id")
                if (id.isEmpty()) { sendErr(conn, "CMD_ID_REQUIRED"); return }
                val s = sim
                if (s == null || !s.isOpen) {
                    send(conn, "ack", JSONObject().put("ok", false).put("error", "SIM_OFFLINE"), id)
                    return
                }
                pending[id] = Pending(conn, System.currentTimeMillis())
                s.sendText(text)
                logger?.write(JSONObject().put("ts", System.currentTimeMillis()).put("type", "tims.cmd").put("from", info.id).put("payload", msg.optJSONObject("payload") ?: JSONObject()).toString())
            }
            "state.request" -> {
                val s = sim
                if (s != null) s.sendText(text)
                else {
                    val t = cacheTelemetry
                    val sy = cacheSystems
                    if (t != null && sy != null) send(conn, "state.full", JSONObject().put("telemetry", t).put("systems", sy))
                }
            }
        }
    }

    private fun onClose(conn: Peer) {
        clients.remove(conn)
        synchronized(lock) {
            if (sim === conn) {
                sim = null
                // 古い状態を新しいTIMSに見せないよう破棄
                cacheTelemetry = null
                cacheSystems = null
                // シミュレーター宛ての応答待ちを打ち切る
                for ((id, p) in pending) send(p.conn, "ack", JSONObject().put("ok", false).put("error", "SIM_OFFLINE"), id)
                pending.clear()
            }
        }
        val it = pending.entries.iterator()
        while (it.hasNext()) if (it.next().value.conn === conn) it.remove()
        broadcastPeers()
    }

    // ── 送信 ────────────────────────────────────────────────────────────
    private fun broadcastPeers() {
        val p = peers()
        for ((c, i) in clients) if (i.role != null) send(c, "peers", p)
    }

    private fun send(conn: Peer, type: String, payload: JSONObject, id: String? = null) {
        val m = JSONObject().put("v", PROTOCOL_VERSION).put("type", type).put("ts", System.currentTimeMillis())
        if (id != null) m.put("id", id)
        m.put("payload", payload)
        conn.sendText(m.toString())
    }

    private fun sendErr(conn: Peer, code: String, message: String = "") =
        send(conn, "error", JSONObject().put("code", code).put("message", message))

    companion object {
        const val PROTOCOL_VERSION = 1
        const val BRIDGE_NAME = "pipo TIMS 1.5.1"
        const val ROLE_SIM = "sim"
        const val ROLE_TIMS = "tims"
        val LOGGED_TYPES = setOf("record.sample", "record.event", "fault.raised", "fault.cleared", "inspection.result")
    }
}

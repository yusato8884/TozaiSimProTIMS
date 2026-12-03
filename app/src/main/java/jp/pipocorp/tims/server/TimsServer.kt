package jp.pipocorp.tims.server

import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.security.MessageDigest

/**
 * アプリ内サーバー (HTTP + WebSocket、外部ライブラリなし)
 *
 *   http://(タブレット):8765/        TIMS画面 (assets/web)
 *   http://(タブレット):8765/__bridge 状態 (JSON)
 *   ws://(タブレット):8765/ws        プロトコル v1 の WebSocket
 *
 * PC とは USB MIDI (jp.pipocorp.tims.midi.MidiTransport) でつなぐのが標準。
 * adb forward / USBテザリングを使えば ws://…:8765/ws でも接続できる。
 */
class TimsServer(
    private val port: Int,
    private val openAsset: (String) -> InputStream?,
    val logger: RecordLogger,
) {
    val relay = Relay(logger)
    /** USB MIDI の状態など、/__bridge に追加で載せる情報 */
    @Volatile var extraStatus: (JSONObject) -> Unit = {}
    private var server: ServerSocket? = null

    @Throws(IOException::class)
    fun start() {
        val ss = ServerSocket()
        ss.reuseAddress = true
        ss.bind(InetSocketAddress(port))
        server = ss
        relay.start()
        Thread({
            while (!ss.isClosed) {
                val s = try { ss.accept() } catch (_: IOException) { break }
                Thread({ handle(s) }, "tims-conn").apply { isDaemon = true }.start()
            }
        }, "tims-accept").apply { isDaemon = true }.start()
    }

    fun stop() {
        relay.stop()
        try { server?.close() } catch (_: IOException) {}
        logger.close()
    }

    // ── 1接続の処理 ─────────────────────────────────────────────────────
    private fun handle(sock: Socket) {
        try {
            sock.tcpNoDelay = true
            sock.soTimeout = 15_000
            val input = BufferedInputStream(sock.getInputStream())
            val out = sock.getOutputStream()
            val req = readRequest(input) ?: run { sock.close(); return }
            val remote = sock.inetAddress?.hostAddress ?: "?"

            val isUpgrade = req.headers["upgrade"]?.equals("websocket", ignoreCase = true) == true
            if (req.path == "/ws" && isUpgrade) {
                val key = req.headers["sec-websocket-key"]
                if (key == null) { respond(out, 400, "text/plain", "bad request".toByteArray()); sock.close(); return }
                val accept = base64(
                    MessageDigest.getInstance("SHA-1").digest((key + WS_GUID).toByteArray(Charsets.ISO_8859_1))
                )
                out.write((
                    "HTTP/1.1 101 Switching Protocols\r\n" +
                        "Upgrade: websocket\r\nConnection: Upgrade\r\n" +
                        "Sec-WebSocket-Accept: $accept\r\n\r\n"
                    ).toByteArray(Charsets.ISO_8859_1))
                out.flush()
                sock.soTimeout = 0
                relay.attach(WsConnection(sock, input, out, remote))
                return
            }
            serveHttp(req, out)
            sock.close()
        } catch (_: Exception) {
            try { sock.close() } catch (_: IOException) {}
        }
    }

    private class Request(val method: String, val path: String, val headers: Map<String, String>)

    private fun readRequest(input: InputStream): Request? {
        val buf = ByteArrayOutputStream()
        var last4 = 0
        while (true) {
            val b = input.read()
            if (b < 0) return null
            buf.write(b)
            last4 = (last4 shl 8) or b
            if (last4 == 0x0D0A0D0A) break
            if (buf.size() > 16 * 1024) return null
        }
        val lines = buf.toString("ISO-8859-1").split("\r\n")
        val parts = lines.first().split(" ")
        if (parts.size < 2) return null
        val headers = HashMap<String, String>()
        for (l in lines.drop(1)) {
            val i = l.indexOf(':')
            if (i > 0) headers[l.substring(0, i).trim().lowercase()] = l.substring(i + 1).trim()
        }
        val path = parts[1].substringBefore('?')
        return Request(parts[0], path, headers)
    }

    // ── HTTP ────────────────────────────────────────────────────────────
    private fun serveHttp(req: Request, out: OutputStream) {
        if (req.method != "GET" && req.method != "HEAD") {
            respond(out, 405, "text/plain", "method not allowed".toByteArray()); return
        }
        if (req.path == "/__bridge" || req.path == "/__bridge/") {
            respond(out, 200, "application/json; charset=utf-8", statusJson().toString(2).toByteArray(Charsets.UTF_8), cors = true)
            return
        }
        // 静的ファイル (拡張子なしのパスは画面本体 index.html)
        val clean = req.path.replace("\\", "/")
        if (clean.contains("..")) { respond(out, 400, "text/plain", "bad path".toByteArray()); return }
        val name = if (clean == "/" || !clean.substringAfterLast('/').contains('.')) "index.html" else clean.trimStart('/')
        val data = openAsset("web/$name")?.use { it.readBytes() }
        if (data == null) { respond(out, 404, "text/plain", "not found".toByteArray()); return }
        // フォント以外はキャッシュさせない (APK更新後に古い画面が残らないように)
        respond(out, 200, mime(name), data, cache = name.startsWith("fonts/"), head = req.method == "HEAD")
    }

    private fun respond(out: OutputStream, code: Int, type: String, body: ByteArray, cache: Boolean = false, cors: Boolean = false, head: Boolean = false) {
        val status = when (code) { 200 -> "OK"; 400 -> "Bad Request"; 404 -> "Not Found"; 405 -> "Method Not Allowed"; else -> "Error" }
        val sb = StringBuilder()
            .append("HTTP/1.1 $code $status\r\n")
            .append("Content-Type: $type\r\n")
            .append("Content-Length: ${body.size}\r\n")
            .append("Cache-Control: ${if (cache) "max-age=3600" else "no-cache"}\r\n")
            .append("Connection: close\r\n")
        if (cors) sb.append("Access-Control-Allow-Origin: *\r\n")
        sb.append("\r\n")
        out.write(sb.toString().toByteArray(Charsets.ISO_8859_1))
        if (!head) out.write(body)
        out.flush()
    }

    private fun mime(name: String) = when (name.substringAfterLast('.').lowercase()) {
        "html" -> "text/html; charset=utf-8"
        "js" -> "application/javascript; charset=utf-8"
        "css" -> "text/css; charset=utf-8"
        "json" -> "application/json; charset=utf-8"
        "woff2" -> "font/woff2"
        "png" -> "image/png"
        "svg" -> "image/svg+xml"
        "txt" -> "text/plain; charset=utf-8"
        else -> "application/octet-stream"
    }

    // ── 状態 ────────────────────────────────────────────────────────────
    fun statusJson(): JSONObject = JSONObject()
        .put("bridge", Relay.BRIDGE_NAME)
        .put("protocol", Relay.PROTOCOL_VERSION)
        .put("port", port)
        .put("peers", relay.peers())
        .put("clients", relay.clientsJson())
        .put("addresses", JSONArray().also { arr -> lanAddresses().forEach { (n, a) -> arr.put(JSONObject().put("name", n).put("address", a)) } })
        .put("log", logger.fileName ?: JSONObject.NULL)
        .put("logDir", logger.dirPath)
        .also { extraStatus(it) }

    companion object {
        private const val WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
        private const val B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

        // java.util.Base64 は API 26 以降なので自前で (minSdk 21 対応)
        fun base64(data: ByteArray): String {
            val sb = StringBuilder()
            var i = 0
            while (i < data.size) {
                val b0 = data[i].toInt() and 0xFF
                val b1 = if (i + 1 < data.size) data[i + 1].toInt() and 0xFF else -1
                val b2 = if (i + 2 < data.size) data[i + 2].toInt() and 0xFF else -1
                sb.append(B64[b0 shr 2])
                sb.append(B64[((b0 and 3) shl 4) or (if (b1 < 0) 0 else b1 shr 4)])
                sb.append(if (b1 < 0) '=' else B64[((b1 and 15) shl 2) or (if (b2 < 0) 0 else b2 shr 6)])
                sb.append(if (b2 < 0) '=' else B64[b2 and 63])
                i += 3
            }
            return sb.toString()
        }

        /** IPv4 アドレス一覧。USBテザリング (rndis/usb/ncm) を先頭に */
        fun lanAddresses(): List<Pair<String, String>> {
            val out = ArrayList<Pair<String, String>>()
            try {
                val ifs = NetworkInterface.getNetworkInterfaces() ?: return out
                for (ni in ifs.toList()) {
                    if (!ni.isUp || ni.isLoopback) continue
                    for (a in ni.inetAddresses.toList()) {
                        if (a is Inet4Address && !a.isLoopbackAddress) out.add(ni.name to (a.hostAddress ?: continue))
                    }
                }
            } catch (_: Exception) {}
            return out.sortedBy { (n, _) -> if (n.startsWith("rndis") || n.startsWith("usb") || n.startsWith("ncm")) 0 else 1 }
        }
    }
}

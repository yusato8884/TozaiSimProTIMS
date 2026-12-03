package jp.pipocorp.tims.server

import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.Socket
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * WebSocket 1接続分 (RFC 6455、サーバー側)。
 *
 * - 受信: 専用スレッドでフレームを読み、テキストを [onText] に渡す
 * - 送信: キュー + 送信スレッド。遅い相手がいても他の接続を止めない
 *   高頻度データ (telemetry/systems) はキューが詰まっていたら捨てる
 */
class WsConnection(
    private val socket: Socket,
    input: InputStream,
    private val output: OutputStream,
    override val remote: String,
) : Peer {
    override var onText: (Peer, String) -> Unit = { _, _ -> }
    override var onClose: (Peer) -> Unit = {}

    @Volatile override var alive = true
    private val open = AtomicBoolean(true)
    private val input = DataInputStream(input)
    private val queue = LinkedBlockingQueue<Frame>(512)

    private class Frame(val opcode: Int, val payload: ByteArray)

    override val isOpen: Boolean get() = open.get()
    val queued: Int get() = queue.size

    override fun start() {
        Thread({ readLoop() }, "ws-read-$remote").apply { isDaemon = true }.start()
        Thread({ writeLoop() }, "ws-write-$remote").apply { isDaemon = true }.start()
    }

    /** テキスト送信。droppable=true の場合、キューが混んでいれば捨てる */
    override fun sendText(text: String, droppable: Boolean): Boolean {
        if (!isOpen) return false
        if (droppable && queue.size > 64) return false
        return queue.offer(Frame(OP_TEXT, text.toByteArray(Charsets.UTF_8)))
    }

    override fun ping() {
        if (isOpen) queue.offer(Frame(OP_PING, ByteArray(0)))
    }

    override fun close(code: Int, reason: String) {
        if (!isOpen) return
        val r = reason.toByteArray(Charsets.UTF_8)
        val p = ByteArray(2 + r.size)
        p[0] = (code shr 8).toByte()
        p[1] = code.toByte()
        System.arraycopy(r, 0, p, 2, r.size)
        queue.offer(Frame(OP_CLOSE, p))
        // 送信スレッドが閉じる。念のため少し後に強制切断
        Thread {
            try { Thread.sleep(500) } catch (_: InterruptedException) {}
            shutdown()
        }.apply { isDaemon = true }.start()
    }

    private fun shutdown() {
        if (open.compareAndSet(true, false)) {
            try { socket.close() } catch (_: IOException) {}
            queue.clear()
            queue.offer(Frame(-1, ByteArray(0))) // 送信スレッドを起こす
            onClose(this)
        }
    }

    private fun readLoop() {
        val message = ByteArrayOutputStream()
        var messageOp = 0
        try {
            while (isOpen) {
                val b0 = input.read()
                if (b0 < 0) break
                val b1 = input.readUnsignedByte()
                val fin = b0 and 0x80 != 0
                val op = b0 and 0x0F
                val masked = b1 and 0x80 != 0
                var len = (b1 and 0x7F).toLong()
                if (len == 126L) len = input.readUnsignedShort().toLong()
                else if (len == 127L) len = input.readLong()
                if (len < 0 || len > MAX_PAYLOAD) { close(1009, "too big"); break }
                val mask = ByteArray(4)
                if (masked) input.readFully(mask)
                val payload = ByteArray(len.toInt())
                input.readFully(payload)
                if (masked) for (i in payload.indices) payload[i] = (payload[i].toInt() xor mask[i and 3].toInt()).toByte()
                alive = true

                when (op) {
                    OP_TEXT, OP_BINARY -> {
                        message.reset()
                        messageOp = op
                        message.write(payload)
                        if (fin) deliver(messageOp, message)
                    }
                    OP_CONT -> {
                        message.write(payload)
                        if (message.size() > MAX_PAYLOAD) { close(1009, "too big"); break }
                        if (fin) deliver(messageOp, message)
                    }
                    OP_PING -> queue.offer(Frame(OP_PONG, payload))
                    OP_PONG -> {}
                    OP_CLOSE -> { close(1000, ""); break }
                }
            }
        } catch (_: IOException) {
        } finally {
            shutdown()
        }
    }

    private fun deliver(op: Int, buf: ByteArrayOutputStream) {
        if (op == OP_TEXT) {
            try { onText(this, buf.toString("UTF-8")) } catch (e: Exception) { e.printStackTrace() }
        }
        buf.reset()
    }

    private fun writeLoop() {
        try {
            while (isOpen) {
                val f = queue.poll(30, TimeUnit.SECONDS) ?: continue
                if (f.opcode < 0) break
                writeFrame(f.opcode, f.payload)
                if (f.opcode == OP_CLOSE) { shutdown(); break }
            }
        } catch (_: Exception) {
        } finally {
            shutdown()
        }
    }

    private fun writeFrame(op: Int, payload: ByteArray) {
        val header = ByteArray(10)
        var n = 0
        header[n++] = (0x80 or op).toByte()
        val len = payload.size
        when {
            len < 126 -> header[n++] = len.toByte()
            len < 65536 -> {
                header[n++] = 126
                header[n++] = (len shr 8).toByte()
                header[n++] = len.toByte()
            }
            else -> {
                header[n++] = 127
                for (i in 7 downTo 0) header[n++] = (len.toLong() shr (8 * i)).toByte()
            }
        }
        output.write(header, 0, n)
        output.write(payload)
        output.flush()
    }

    companion object {
        const val OP_CONT = 0x0
        const val OP_TEXT = 0x1
        const val OP_BINARY = 0x2
        const val OP_CLOSE = 0x8
        const val OP_PING = 0x9
        const val OP_PONG = 0xA
        const val MAX_PAYLOAD = 1L shl 20 // 1MB
    }
}

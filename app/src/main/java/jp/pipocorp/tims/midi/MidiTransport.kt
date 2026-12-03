package jp.pipocorp.tims.midi

import android.content.Context
import android.content.pm.PackageManager
import android.media.midi.MidiDevice
import android.media.midi.MidiDeviceInfo
import android.media.midi.MidiInputPort
import android.media.midi.MidiManager
import android.media.midi.MidiOutputPort
import android.media.midi.MidiReceiver
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import android.annotation.TargetApi
import jp.pipocorp.tims.server.Peer
import jp.pipocorp.tims.server.Relay
import org.json.JSONObject
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/**
 * USB MIDI でシミュレーター (PCのChrome) とつなぐ。
 *
 * タブレットの「USBの用途」を MIDI にすると、Android が「USB Peripheral Port」という
 * MIDIデバイスを作る。PC側には同じ名前のMIDIポートが現れ、Chrome の Web MIDI API から使える。
 *
 *   このデバイスの INPUT  ポートに書く → PC へ
 *   このデバイスの OUTPUT ポートから読む ← PC から
 *
 * シミュレーターから hello が届くたびに新しい [MidiPeer] を作って Relay につなぐ。
 * Relay から見ると WebSocket の接続と同じように扱える。
 */
@TargetApi(Build.VERSION_CODES.M)
class MidiTransport(private val context: Context, private val relay: Relay) {

    private val thread = HandlerThread("tims-midi").apply { start() }
    private val handler = Handler(thread.looper)
    private val manager: MidiManager? =
        if (context.packageManager.hasSystemFeature(PackageManager.FEATURE_MIDI))
            context.getSystemService(Context.MIDI_SERVICE) as MidiManager?
        else null

    @Volatile var state: String = if (manager == null) "nofeature" else "waiting"
        private set
    @Volatile var deviceName: String? = null
        private set
    @Volatile var lastError: String? = null
        private set

    private var deviceInfo: MidiDeviceInfo? = null
    private var device: MidiDevice? = null
    @Volatile private var inPort: MidiInputPort? = null
    private var outPort: MidiOutputPort? = null
    @Volatile private var peer: MidiPeer? = null
    private var opening = false

    private val queue = LinkedBlockingQueue<ByteArray>(2048)
    private val rxBytes = AtomicLong()
    private val txBytes = AtomicLong()
    // 診断用: PCから届いた生のバイト数・フレーム数・hello数・最後に届いたバイト
    private val rawRx = AtomicLong()
    private val frameCount = AtomicLong()
    private val helloCount = AtomicLong()
    private val lastBytes = ByteArray(24)
    private var lastLen = 0
    @Volatile private var lastRawAt = 0L
    @Volatile private var lastRx = 0L
    private var msgId = 0
    private val sendLock = Any()

    private val parser = MidiCodec.FrameParser { onFrame(it) }
    private val reassembler = MidiCodec.Reassembler()

    private val receiver = object : MidiReceiver() {
        override fun onSend(msg: ByteArray, offset: Int, count: Int, timestamp: Long) {
            rawRx.addAndGet(count.toLong())
            lastRawAt = System.currentTimeMillis()
            synchronized(lastBytes) {
                for (k in offset until offset + count) {
                    if (lastLen == lastBytes.size) { System.arraycopy(lastBytes, 1, lastBytes, 0, lastBytes.size - 1); lastLen-- }
                    lastBytes[lastLen++] = msg[k]
                }
            }
            try { parser.push(msg, offset, count) } catch (e: Exception) { Log.w(TAG, "rx", e) }
        }
    }

    private val callback = object : MidiManager.DeviceCallback() {
        override fun onDeviceAdded(info: MidiDeviceInfo) { tryOpen() }
        override fun onDeviceRemoved(info: MidiDeviceInfo) {
            if (info.id == deviceInfo?.id) closeDevice("removed")
        }
    }

    fun start() {
        val m = manager ?: return
        m.registerDeviceCallback(callback, handler)
        handler.post { tryOpen() }
        Thread({ writeLoop() }, "tims-midi-write").apply { isDaemon = true }.start()
        handler.postDelayed(object : Runnable {
            override fun run() {
                tick()
                handler.postDelayed(this, KEEPALIVE_MS)
            }
        }, KEEPALIVE_MS)
    }

    fun statusJson(): JSONObject = JSONObject()
        .put("state", state)
        .put("device", deviceName ?: JSONObject.NULL)
        .put("error", lastError ?: JSONObject.NULL)
        .put("rx", rxBytes.get())
        .put("tx", txBytes.get())
        .put("devices", allDevices())
        .put("rawRx", rawRx.get())
        .put("frames", frameCount.get())
        .put("hellos", helloCount.get())
        .put("lastRawAgo", if (lastRawAt == 0L) -1 else System.currentTimeMillis() - lastRawAt)
        .put("lastBytes", synchronized(lastBytes) { (0 until lastLen).joinToString(" ") { String.format("%02X", lastBytes[it].toInt() and 0xFF) } })

    @Suppress("DEPRECATION")
    private fun allDevices(): String = try {
        manager?.devices?.joinToString(" / ") { d ->
            val n = d.properties.getString(MidiDeviceInfo.PROPERTY_NAME) ?: "?"
            val t = when (d.type) { MidiDeviceInfo.TYPE_USB -> "USB"; MidiDeviceInfo.TYPE_VIRTUAL -> "VIRT"; MidiDeviceInfo.TYPE_BLUETOOTH -> "BT"; else -> "${d.type}" }
            val mark = if (d.id == deviceInfo?.id) "*" else ""
            "$mark$n($t ${d.inputPortCount}in/${d.outputPortCount}out)"
        } ?: ""
    } catch (_: Exception) { "" }

    // ── デバイス ───────────────────────────────────────────────────────
    private fun pick(infos: Array<MidiDeviceInfo>): MidiDeviceInfo? {
        val usb = infos.filter { it.type == MidiDeviceInfo.TYPE_USB && it.inputPortCount > 0 && it.outputPortCount > 0 }
        // USBペリフェラルモード (タブレットがMIDI機器になる) のデバイスには USB_DEVICE が付かない
        return usb.firstOrNull { it.properties.get(MidiDeviceInfo.PROPERTY_USB_DEVICE) == null } ?: usb.firstOrNull()
    }

    @Suppress("DEPRECATION")
    private fun tryOpen() {
        val m = manager ?: return
        if (device != null || opening) return
        val info = pick(m.devices) ?: run { state = "waiting"; deviceName = null; return }
        opening = true
        state = "opening"
        val p = info.properties
        deviceName = p.getString(MidiDeviceInfo.PROPERTY_NAME)
            ?: listOfNotNull(p.getString(MidiDeviceInfo.PROPERTY_MANUFACTURER), p.getString(MidiDeviceInfo.PROPERTY_PRODUCT)).joinToString(" ").ifEmpty { "USB MIDI" }
        m.openDevice(info, { dev ->
            opening = false
            if (dev == null) { lastError = "MIDIデバイスを開けませんでした"; state = "waiting"; return@openDevice }
            val ip = dev.openInputPort(0)
            val op = dev.openOutputPort(0)
            if (ip == null || op == null) {
                lastError = "MIDIポートが他のアプリで使用中です"
                try { ip?.close(); op?.close(); dev.close() } catch (_: Exception) {}
                state = "waiting"
                handler.postDelayed({ tryOpen() }, 3000)
                return@openDevice
            }
            deviceInfo = info
            device = dev
            inPort = ip
            outPort = op
            op.connect(receiver)
            lastError = null
            state = "ready"
            Log.i(TAG, "opened $deviceName")
        }, handler)
    }

    private fun closeDevice(why: String) {
        Log.i(TAG, "close device: $why")
        peer?.closeInternal()
        peer = null
        try { outPort?.disconnect(receiver) } catch (_: Exception) {}
        try { outPort?.close() } catch (_: Exception) {}
        try { inPort?.close() } catch (_: Exception) {}
        try { device?.close() } catch (_: Exception) {}
        outPort = null; inPort = null; device = null; deviceInfo = null
        queue.clear()
        reassembler.reset()
        state = "waiting"
        deviceName = null
        handler.postDelayed({ tryOpen() }, 500)
    }

    // ── 周期処理 (keepalive・無通信の検出) ──────────────────────────────
    private fun tick() {
        if (inPort == null) { tryOpen(); return }
        val p = peer
        if (p != null && System.currentTimeMillis() - lastRx > SILENCE_MS) {
            Log.i(TAG, "simulator silent → session closed")
            p.closeInternal()
        }
        if (queue.size < 8) queue.offer(MidiCodec.encodeKeepalive(if (peer != null) 1 else 0, rxBytes.get()))
    }

    // ── 受信 ────────────────────────────────────────────────────────────
    private fun onFrame(f: ByteArray) {
        rxBytes.addAndGet(f.size.toLong())
        frameCount.incrementAndGet()
        lastRx = System.currentTimeMillis()
        peer?.alive = true
        val r = reassembler.push(f) ?: return
        if (r !is MidiCodec.Result.Data) return
        val bytes = if (r.type == MidiCodec.FT_DATA_DEFLATE) {
            try { MidiCodec.inflateRaw(r.bytes) } catch (e: Exception) { Log.w(TAG, "inflate", e); return }
        } else r.bytes
        val text = String(bytes, Charsets.UTF_8)
        val type = try { JSONObject(text).optString("type") } catch (_: Exception) { return }
        if (type == "hello") {
            helloCount.incrementAndGet()
            // シミュレーターが (再)接続してきた → 新しいセッション
            peer?.closeInternal()
            val np = MidiPeer(this)
            peer = np
            relay.attach(np)
            state = "connected"
        }
        val p = peer ?: return
        if (p.isOpen) p.onText(p, text)
    }

    // ── 送信 ────────────────────────────────────────────────────────────
    internal fun sendMessage(text: String, droppable: Boolean): Boolean {
        if (inPort == null) return false
        if (droppable && queue.size > 32) return false
        synchronized(sendLock) {
            val frames = MidiCodec.encodeData(text.toByteArray(Charsets.UTF_8), msgId)
            if (queue.remainingCapacity() < frames.size) return false
            msgId = (msgId + 1) and 0x7F
            frames.forEach { queue.offer(it) }
        }
        return true
    }

    internal fun onPeerClosed(p: MidiPeer) {
        if (peer === p) {
            peer = null
            if (inPort != null) state = "ready"
        }
    }

    private fun writeLoop() {
        while (true) {
            val f = try { queue.poll(1, TimeUnit.SECONDS) } catch (_: InterruptedException) { return } ?: continue
            val port = inPort ?: continue
            try {
                port.send(f, 0, f.size)
                txBytes.addAndGet(f.size.toLong())
            } catch (e: Exception) {
                Log.w(TAG, "send failed", e)
                handler.post { closeDevice("send failed") }
            }
        }
    }

    companion object {
        const val TAG = "pipoTIMS-midi"
        const val KEEPALIVE_MS = 200L
        const val SILENCE_MS = 6000L
    }
}

/** USB MIDI 上のシミュレーター1セッション分 (Relay からは WebSocket 接続と同じに見える) */
@TargetApi(Build.VERSION_CODES.M)
class MidiPeer(private val transport: MidiTransport) : Peer {
    override val remote = "USB MIDI"
    private val open = AtomicBoolean(true)
    override val isOpen: Boolean get() = open.get()
    @Volatile override var alive = true
    override var onText: (Peer, String) -> Unit = { _, _ -> }
    override var onClose: (Peer) -> Unit = {}

    override fun start() {}
    override fun sendText(text: String, droppable: Boolean): Boolean = isOpen && transport.sendMessage(text, droppable)
    override fun ping() {}
    override fun close(code: Int, reason: String) = closeInternal()

    internal fun closeInternal() {
        if (open.compareAndSet(true, false)) {
            transport.onPeerClosed(this)
            onClose(this)
        }
    }
}

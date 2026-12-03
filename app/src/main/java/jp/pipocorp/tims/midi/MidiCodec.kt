package jp.pipocorp.tims.midi

import java.io.ByteArrayOutputStream
import java.util.zip.Inflater

/**
 * TIMS over USB MIDI のフレーム形式 (Tozai Sim Pro の src/lib/tims/midiCodec.js と同じ仕様)
 *
 *   F0 7D 54 <種類> …… F7
 *   種類 01 DATA          : msgId pHi pLo tHi tLo <7bitパック済みデータ>
 *   種類 03 DATA(deflate) : 同上。中身は deflate-raw で圧縮した JSON
 *   種類 02 KEEPALIVE     : state r0 r1 r2 r3  (state 0=セッションなし 1=接続中 / r=受信バイト数 28bit)
 *
 * Android の API に依存しない純粋な Kotlin (JVM の単体テストで検証できるように)。
 */
object MidiCodec {
    const val FT_DATA = 0x01
    const val FT_KEEPALIVE = 0x02
    const val FT_DATA_DEFLATE = 0x03
    const val CHUNK = 256
    const val MAX_FRAME = 4096
    private const val DATA_HEADER = 9

    fun pack7(src: ByteArray, from: Int = 0, to: Int = src.size): ByteArray {
        val out = ByteArrayOutputStream(((to - from) + 6) / 7 * 8)
        var i = from
        while (i < to) {
            val n = minOf(7, to - i)
            var msb = 0
            for (j in 0 until n) if (src[i + j].toInt() and 0x80 != 0) msb = msb or (1 shl j)
            out.write(msb)
            for (j in 0 until n) out.write(src[i + j].toInt() and 0x7F)
            i += 7
        }
        return out.toByteArray()
    }

    fun unpack7(src: ByteArray, start: Int, end: Int): ByteArray {
        val len = end - start
        val out = ByteArray(len / 8 * 7 + maxOf(0, len % 8 - 1))
        var o = 0
        var i = start
        while (i < end) {
            val msb = src[i].toInt()
            val n = minOf(7, end - i - 1)
            for (j in 0 until n) {
                val v = src[i + 1 + j].toInt() and 0x7F
                out[o++] = (if ((msb shr j) and 1 != 0) v or 0x80 else v).toByte()
            }
            i += 8
        }
        return out
    }

    fun encodeData(bytes: ByteArray, msgId: Int, type: Int = FT_DATA): List<ByteArray> {
        val total = maxOf(1, (bytes.size + CHUNK - 1) / CHUNK)
        val frames = ArrayList<ByteArray>(total)
        for (p in 0 until total) {
            val packed = pack7(bytes, p * CHUNK, minOf(bytes.size, (p + 1) * CHUNK))
            val f = ByteArray(DATA_HEADER + packed.size + 1)
            f[0] = 0xF0.toByte(); f[1] = 0x7D; f[2] = 0x54
            f[3] = type.toByte()
            f[4] = (msgId and 0x7F).toByte()
            f[5] = ((p shr 7) and 0x7F).toByte()
            f[6] = (p and 0x7F).toByte()
            f[7] = ((total shr 7) and 0x7F).toByte()
            f[8] = (total and 0x7F).toByte()
            System.arraycopy(packed, 0, f, DATA_HEADER, packed.size)
            f[f.size - 1] = 0xF7.toByte()
            frames.add(f)
        }
        return frames
    }

    fun encodeKeepalive(state: Int, rx: Long): ByteArray {
        val r = rx.toInt()
        return byteArrayOf(
            0xF0.toByte(), 0x7D, 0x54, FT_KEEPALIVE.toByte(), (state and 0x7F).toByte(),
            (r and 0x7F).toByte(), ((r ushr 7) and 0x7F).toByte(), ((r ushr 14) and 0x7F).toByte(), ((r ushr 21) and 0x7F).toByte(),
            0xF7.toByte(),
        )
    }

    fun inflateRaw(data: ByteArray): ByteArray {
        val inf = Inflater(true)
        try {
            // nowrap=true の場合は最後にダミーの1バイトが必要 (Inflater の仕様)
            val input = ByteArray(data.size + 1)
            System.arraycopy(data, 0, input, 0, data.size)
            inf.setInput(input)
            val out = ByteArrayOutputStream(data.size * 4)
            val buf = ByteArray(4096)
            while (!inf.finished()) {
                val n = inf.inflate(buf)
                if (n == 0) {
                    if (inf.needsInput() || inf.needsDictionary()) break
                }
                out.write(buf, 0, n)
                if (out.size() > 4 * 1024 * 1024) throw IllegalStateException("too big")
            }
            return out.toByteArray()
        } finally {
            inf.end()
        }
    }

    /** MIDI のバイト列 (細切れでもよい) から TIMS の SysEx フレームを取り出す */
    class FrameParser(private val onFrame: (ByteArray) -> Unit) {
        private val buf = ByteArray(MAX_FRAME)
        private var len = -1

        fun push(data: ByteArray, offset: Int = 0, count: Int = data.size) {
            for (k in offset until offset + count) {
                val b = data[k].toInt() and 0xFF
                if (b >= 0xF8) continue
                if (b == 0xF0) { len = 0; buf[len++] = b.toByte(); continue }
                if (len < 0) continue
                if (b == 0xF7) {
                    buf[len++] = b.toByte()
                    val f = buf.copyOf(len)
                    len = -1
                    if (f.size >= 5 && f[1].toInt() == 0x7D && f[2].toInt() == 0x54) onFrame(f)
                    continue
                }
                if (b and 0x80 != 0) { len = -1; continue }
                if (len >= MAX_FRAME - 1) { len = -1; continue }
                buf[len++] = b.toByte()
            }
        }
    }

    sealed class Result {
        class Keepalive(val state: Int, val rx: Long) : Result()
        class Data(val type: Int, val bytes: ByteArray) : Result()
    }

    /** 分割されたフレームを1つのメッセージに戻す */
    class Reassembler {
        private var id = -1
        private var type = 0
        private var next = 0
        private var total = 0
        private var out = ByteArrayOutputStream()

        fun reset() { id = -1; type = 0; next = 0; total = 0; out = ByteArrayOutputStream() }

        fun push(f: ByteArray): Result? {
            val t = f[3].toInt()
            if (t == FT_KEEPALIVE) {
                if (f.size < 10) return null
                val rx = (f[5].toLong()) or (f[6].toLong() shl 7) or (f[7].toLong() shl 14) or (f[8].toLong() shl 21)
                return Result.Keepalive(f[4].toInt(), rx)
            }
            if (t != FT_DATA && t != FT_DATA_DEFLATE) return null
            if (f.size < DATA_HEADER + 1) return null
            val fid = f[4].toInt()
            val part = (f[5].toInt() shl 7) or f[6].toInt()
            val tot = (f[7].toInt() shl 7) or f[8].toInt()
            if (tot < 1 || part >= tot) { reset(); return null }
            if (part == 0) {
                reset()
                id = fid; type = t; total = tot
            } else if (fid != id || part != next || t != type || tot != total) {
                reset()
                return null
            }
            val d = unpack7(f, DATA_HEADER, f.size - 1)
            out.write(d, 0, d.size)
            if (out.size() > 4 * 1024 * 1024) { reset(); return null }
            next = part + 1
            if (next < total) return null
            val r = Result.Data(type, out.toByteArray())
            reset()
            return r
        }
    }
}

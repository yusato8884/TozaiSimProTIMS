package jp.pipocorp.tims.midi

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

/** JS (midiCodec.js) が作ったフレームを Kotlin 側で読めるか、同じバイト列を作れるかを確かめる */
class MidiCodecTest {
    private fun hex(s: String) = ByteArray(s.length / 2) { s.substring(it * 2, it * 2 + 2).toInt(16).toByte() }

    private val fixture: List<Pair<String, ByteArray>> by lazy {
        val text = javaClass.classLoader!!.getResource("midi_fixture.txt")!!.readText()
        text.lines().filter { it.isNotBlank() }.map { val (k, v) = it.split("\t"); k to hex(v) }
    }

    @Test fun pack7RoundTrip() {
        for (n in listOf(0, 1, 6, 7, 8, 13, 14, 15, 255, 256, 257, 1000)) {
            val a = Random.nextBytes(n)
            val p = MidiCodec.pack7(a)
            assertTrue(p.all { it >= 0 })
            assertArrayEquals(a, MidiCodec.unpack7(p, 0, p.size))
        }
    }

    @Test fun sameBytesAsJs() {
        val text = fixture.first { it.first == "TEXT" }.second
        val jsFrames = fixture.filter { it.first == "RAW" }.map { it.second }
        val ktFrames = MidiCodec.encodeData(text, 5)
        assertEquals(jsFrames.size, ktFrames.size)
        for (i in jsFrames.indices) assertArrayEquals(jsFrames[i], ktFrames[i])
    }

    private fun decode(frames: List<ByteArray>, chunk: Int): MidiCodec.Result.Data {
        val stream = frames.fold(ByteArray(0)) { acc, f -> acc + byteArrayOf(0xF8.toByte()) + f }
        var result: MidiCodec.Result.Data? = null
        val re = MidiCodec.Reassembler()
        val parser = MidiCodec.FrameParser { f -> re.push(f)?.let { if (it is MidiCodec.Result.Data) result = it } }
        var i = 0
        while (i < stream.size) { val n = minOf(chunk, stream.size - i); parser.push(stream, i, n); i += n }
        return result!!
    }

    @Test fun readsJsRawAndDeflate() {
        val text = fixture.first { it.first == "TEXT" }.second
        val raw = decode(fixture.filter { it.first == "RAW" }.map { it.second }, 3)
        assertEquals(MidiCodec.FT_DATA, raw.type)
        assertArrayEquals(text, raw.bytes)
        val def = decode(fixture.filter { it.first == "DEF" }.map { it.second }, 17)
        assertEquals(MidiCodec.FT_DATA_DEFLATE, def.type)
        val inflated = MidiCodec.inflateRaw(def.bytes)
        assertArrayEquals(text, inflated)
        assertTrue(String(inflated, Charsets.UTF_8).endsWith("日本語テスト"))
    }

    @Test fun keepalive() {
        val f = MidiCodec.encodeKeepalive(1, 123456789L % (1L shl 28))
        val r = MidiCodec.Reassembler().push(f)
        assertNotNull(r)
        r as MidiCodec.Result.Keepalive
        assertEquals(1, r.state)
        assertEquals(123456789L % (1L shl 28), r.rx)
    }

    @Test fun dropsBrokenMessage() {
        val frames = MidiCodec.encodeData(Random.nextBytes(1000), 9)
        val re = MidiCodec.Reassembler()
        re.push(frames[0]); re.push(frames[2]) // 1つ欠け
        assertEquals(null, re.push(frames[3]))
        // 次のメッセージは正常に読める
        val ok = MidiCodec.encodeData("{\"a\":1}".toByteArray(), 10)
        val r = re.push(ok[0]) as MidiCodec.Result.Data
        assertEquals("{\"a\":1}", String(r.bytes))
    }
}

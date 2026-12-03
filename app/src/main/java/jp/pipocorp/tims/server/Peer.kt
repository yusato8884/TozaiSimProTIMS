package jp.pipocorp.tims.server

/**
 * Relay から見た接続1本分。
 * WebSocket ([WsConnection]) と USB MIDI ([jp.pipocorp.tims.midi.MidiPeer]) の両方がこれを実装する。
 */
interface Peer {
    /** 表示用の接続元 (IPアドレス、"USB MIDI" など) */
    val remote: String
    val isOpen: Boolean
    /** 死活監視用。何か受信したら true にする */
    var alive: Boolean
    var onText: (Peer, String) -> Unit
    var onClose: (Peer) -> Unit

    fun start()
    /** テキスト送信。droppable=true の場合、送信待ちが混んでいれば捨てる */
    fun sendText(text: String, droppable: Boolean = false): Boolean
    fun ping()
    fun close(code: Int = 1000, reason: String = "")
}

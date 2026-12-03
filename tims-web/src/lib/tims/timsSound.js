// TIMS画面の効果音 (Web Audio で合成、音声ファイルなし)
//   playClick  : ボタン操作音「ピッ」
//   playError  : 扱えない操作のとき「ブブッ」
//   playBuzzer : 故障ブザー「ピピッ」(未確認の故障があるあいだ繰り返す)
// ブラウザの制約で、最初に画面へ触れたとき (unlockAudio) から鳴るようになる。

let ctx = null;

export function unlockAudio() {
  if (!ctx) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      ctx = AC ? new AC() : null;
    } catch {
      ctx = null;
    }
  }
  if (ctx && ctx.state !== "running") ctx.resume?.();
}

function tone(freq, at, dur, gain, type = "square") {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.value = freq;
  o.connect(g);
  g.connect(ctx.destination);
  g.gain.setValueAtTime(gain, at);
  g.gain.setValueAtTime(0, at + dur);
  o.start(at);
  o.stop(at + dur + 0.02);
}

const ready = () => ctx && ctx.state === "running";

export function playClick() {
  if (!ready()) return;
  tone(2000, ctx.currentTime, 0.045, 0.035);
}

export function playError() {
  if (!ready()) return;
  const t = ctx.currentTime;
  tone(440, t, 0.09, 0.05);
  tone(440, t + 0.13, 0.09, 0.05);
}

export function playBuzzer() {
  if (!ready()) return;
  const t = ctx.currentTime;
  tone(1050, t, 0.12, 0.06);
  tone(1050, t + 0.2, 0.12, 0.06);
}

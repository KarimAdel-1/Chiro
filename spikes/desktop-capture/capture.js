// Renderer side of the spike: two channels (WASAPI loopback = `system`, microphone = `mic`),
// each with a 24 kHz PCM16 tap (what STT would get) and a MediaRecorder (the local recording).
const log = (...a) => {
  document.getElementById("log").textContent +=
    a.map((x) => (typeof x === "string" ? x : JSON.stringify(x, null, 2))).join(" ") + "\n";
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FRAME_MS = 50;
const DURATION_MS = 25_000;

const WORKLET = `
class Tap extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0][0];
    if (ch) {
      const out = new Int16Array(ch.length);
      for (let i = 0; i < ch.length; i++) out[i] = Math.max(-1, Math.min(1, ch[i])) * 0x7fff;
      this.port.postMessage(out.buffer, [out.buffer]);
    }
    return true;
  }
}
registerProcessor("tap", Tap);`;

async function channel(ctx, stream, name) {
  const src = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  src.connect(analyser);
  const tap = new AudioWorkletNode(ctx, "tap");
  let pcmBytes = 0;
  tap.port.onmessage = (e) => (pcmBytes += e.data.byteLength);
  src.connect(tap);
  const chunks = [];
  const rec = new MediaRecorder(stream, {
    mimeType: "audio/webm;codecs=opus",
    audioBitsPerSecond: 32000,
  });
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.start(10_000); // D5: 10 s timeslices
  const buf = new Float32Array(analyser.fftSize);
  const db = [];
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(buf);
    let s = 0;
    for (const v of buf) s += v * v;
    const level = 20 * Math.log10(Math.sqrt(s / buf.length) + 1e-9);
    db.push(level);
    document.getElementById(`m-${name}`).style.width =
      `${Math.max(0, Math.min(100, (level + 70) * 1.6))}%`;
  }, FRAME_MS);
  return {
    name,
    settings: stream.getAudioTracks()[0]?.getSettings(),
    db,
    stop: async () => {
      clearInterval(timer);
      await new Promise((r) => {
        rec.onstop = r;
        rec.stop();
      });
      const blob = new Blob(chunks, { type: "audio/webm" });
      const file = await window.spike.save(`${name}.webm`, await blob.arrayBuffer());
      return {
        file,
        chunkBytes: chunks.map((c) => c.size),
        pcmBytes,
        pcmSeconds: +(pcmBytes / 2 / ctx.sampleRate).toFixed(1),
      };
    },
  };
}

const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
function pearson(a, b) {
  const n = Math.min(a.length, b.length);
  const ma = mean(a.slice(0, n));
  const mb = mean(b.slice(0, n));
  let num = 0,
    da = 0,
    dbb = 0;
  for (let i = 0; i < n; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    dbb += (b[i] - mb) ** 2;
  }
  return num / Math.sqrt(da * dbb);
}

async function captureTest(ec) {
  log(
    `1.1 capture test, echo cancellation ${ec ? "on" : "off"}; the candidate's voice plays from a separate process`,
  );
  // No voice processing on the remote side: it's already processed by the meeting app.
  const display = await navigator.mediaDevices.getDisplayMedia({
    video: true,
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  display.getVideoTracks().forEach((t) => t.stop());
  const sys = new MediaStream(display.getAudioTracks());
  const mic = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: ec, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
  });
  const ctx = new AudioContext({ sampleRate: 24000 });
  await ctx.audioWorklet.addModule(
    URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" })),
  );
  const channels = [await channel(ctx, sys, "system"), await channel(ctx, mic, "mic")];
  await window.spike.callAudio("candidate.wav");
  await sleep(DURATION_MS);
  const [s, m] = channels;
  const files = [await s.stop(), await m.stop()];
  display.getTracks().forEach((t) => t.stop());
  mic.getTracks().forEach((t) => t.stop());
  await ctx.close();

  const n = Math.min(s.db.length, m.db.length);
  const speaking = [];
  const quiet = [];
  for (let i = 0; i < n; i++) (s.db[i] > -45 ? speaking : quiet).push(i);
  const micSpeaking = mean(speaking.map((i) => m.db[i]));
  const micQuiet = mean(quiet.map((i) => m.db[i]));
  return {
    echoCancellation: ec,
    devices: { system: s.settings, mic: m.settings },
    sampleRate: 24000,
    system: {
      ...files[0],
      activeFraction: +(speaking.length / n).toFixed(2),
      meanDbWhileActive: +mean(speaking.map((i) => s.db[i])).toFixed(1),
    },
    mic: {
      ...files[1],
      meanDbWhileCandidateSpeaks: +micSpeaking.toFixed(1),
      meanDbWhileQuiet: +micQuiet.toFixed(1),
    },
    // Echo = the candidate's voice leaking from the speakers into the mic channel.
    echo: {
      micRiseDb: +(micSpeaking - micQuiet).toFixed(1),
      envelopeCorrelation: +pearson(s.db.slice(0, n), m.db.slice(0, n)).toFixed(2),
    },
  };
}

document.getElementById("capture").onclick = async () => {
  const cfg = await window.spike.config();
  log(await captureTest(cfg.ec));
};
document.getElementById("protect").onclick = async () => log(await window.spike.protectionCheck());

(async () => {
  const cfg = await window.spike.config();
  log("windows", cfg.windows);
  if (!cfg.auto) return;
  const results = { label: cfg.label, at: new Date().toISOString(), windows: cfg.windows };
  try {
    results.protection = await window.spike.protectionCheck();
    log(results.protection);
    results.capture = await captureTest(cfg.ec);
    log(results.capture);
  } catch (e) {
    results.error = String(e?.stack ?? e);
    log(results.error);
  }
  await window.spike.done(results);
})();

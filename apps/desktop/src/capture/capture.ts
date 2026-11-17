/**
 * The hidden capture window's audio graph (spec 06 design "Capture path", Req 8, 9). Video call:
 * the system loopback (`system`) and the microphone (`mic`); in person: the microphone only.
 * Each channel is tapped at 24 kHz; every 100 ms the window reports the level, and only while a
 * session runs (`stream: true`) it also sends the PCM16 frame to main. The audio check sends
 * levels only. With `record`, each channel also has a MediaRecorder (Opus/WebM, 10 s timeslices,
 * ~32 kbit/s) whose chunks go to main for encryption (task 24.1). No voice features are computed
 * (Req 8.6).
 */

type Channel = "mic" | "system";
type Command =
  | {
      type: "start";
      mode: "video_call" | "in_person";
      micDeviceId: string | null;
      stream: boolean;
      record: boolean;
    }
  | { type: "stop" }
  | { type: "pause"; paused: boolean };

declare global {
  interface Window {
    kivraCapture: {
      onCommand(listener: (c: Command) => void): void;
      level(channel: Channel, db: number, ms: number): void;
      pcm(channel: Channel, pcm: Uint8Array): void;
      failed(code: "mic_denied" | "mic_missing" | "system_unavailable" | "audio_failed"): void;
      chunk(channel: Channel, data: Uint8Array, durationMs: number): void;
      stopped(): void;
    };
  }
}

const RATE = 24_000;
const FRAME = RATE / 10; // 100 ms

let ctx: AudioContext | null = null;
let streams: MediaStream[] = [];
let streaming = false;
let paused = false;
let recorders: MediaRecorder[] = [];
const TIMESLICE_MS = 10_000;

function record(name: Channel, stream: MediaStream) {
  const rec = new MediaRecorder(stream, {
    mimeType: "audio/webm;codecs=opus",
    audioBitsPerSecond: 32_000,
  });
  let since = performance.now();
  rec.ondataavailable = async (ev) => {
    const now = performance.now();
    const ms = Math.min(60_000, now - since);
    since = now;
    if (ev.data.size)
      window.kivraCapture.chunk(name, new Uint8Array(await ev.data.arrayBuffer()), ms);
  };
  rec.start(TIMESLICE_MS);
  recorders.push(rec);
}

/** Stops the recorders and waits for their last chunk. */
async function stopRecorders() {
  await Promise.all(
    recorders.map(
      (r) =>
        new Promise<void>((resolve) => {
          if (r.state === "inactive") return resolve();
          r.addEventListener("stop", () => setTimeout(resolve, 50), { once: true });
          r.stop();
        }),
    ),
  );
  recorders = [];
}

function dbOf(f: Float32Array): number {
  let sum = 0;
  for (const v of f) sum += v * v;
  return 20 * Math.log10(Math.sqrt(sum / f.length) + 1e-9);
}

async function addChannel(c: AudioContext, name: Channel, stream: MediaStream) {
  const src = c.createMediaStreamSource(stream);
  const tap = new AudioWorkletNode(c, "kivra-tap");
  src.connect(tap);
  let buf = new Float32Array(FRAME);
  let n = 0;
  tap.port.onmessage = (ev: MessageEvent<Float32Array>) => {
    for (const v of ev.data) {
      buf[n++] = v;
      if (n < FRAME) continue;
      const frame = buf;
      buf = new Float32Array(FRAME);
      n = 0;
      window.kivraCapture.level(name, paused ? -120 : dbOf(frame), 100);
      if (!streaming || paused) continue;
      const pcm = new Int16Array(FRAME);
      for (let i = 0; i < FRAME; i++) pcm[i] = Math.max(-1, Math.min(1, frame[i]!)) * 0x7fff;
      window.kivraCapture.pcm(name, new Uint8Array(pcm.buffer));
    }
  };
}

async function stop() {
  await stopRecorders();
  for (const s of streams) s.getTracks().forEach((t) => t.stop());
  streams = [];
  streaming = false;
  paused = false;
  await ctx?.close().catch(() => undefined);
  ctx = null;
}

async function start(cmd: Extract<Command, { type: "start" }>) {
  await stop();
  const c = new AudioContext({ sampleRate: RATE });
  ctx = c;
  await c.audioWorklet.addModule("tap-worklet.js");
  let mic: MediaStream;
  try {
    mic = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: cmd.micDeviceId ? { exact: cmd.micDeviceId } : undefined,
        // Req 8.5: echo cancellation on the microphone.
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
  } catch (e) {
    const name = (e as DOMException).name;
    window.kivraCapture.failed(
      name === "NotAllowedError"
        ? "mic_denied"
        : name === "NotFoundError" || name === "OverconstrainedError"
          ? "mic_missing"
          : "audio_failed",
    );
    return;
  }
  streams.push(mic);
  await addChannel(c, "mic", mic);
  if (cmd.record) record("mic", mic);
  if (cmd.mode === "video_call") {
    try {
      // The system loopback comes with a screen track that the API requires; it is stopped at
      // once and never read (Req 8.5: no other window, camera or screen is captured).
      const display = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      display.getVideoTracks().forEach((t) => t.stop());
      const sys = new MediaStream(display.getAudioTracks());
      streams.push(display);
      await addChannel(c, "system", sys);
      if (cmd.record) record("system", sys);
    } catch {
      window.kivraCapture.failed("system_unavailable");
    }
  }
  streaming = cmd.stream;
}

window.kivraCapture.onCommand((cmd) => {
  if (cmd.type === "start") void start(cmd).catch(() => window.kivraCapture.failed("audio_failed"));
  else if (cmd.type === "stop") void stop().then(() => window.kivraCapture.stopped());
  else {
    // Paused: nothing is recorded or sent (Req 12.1).
    paused = cmd.paused;
    for (const r of recorders) {
      if (cmd.paused && r.state === "recording") r.pause();
      else if (!cmd.paused && r.state === "paused") r.resume();
    }
  }
});

export {};

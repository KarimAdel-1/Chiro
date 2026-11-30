/**
 * The hidden capture window's audio graph (spec 06 design "Capture path", Req 8, 9, 12.7). Video
 * call: the system loopback (`system`) and the microphone (`mic`); in person: the microphone only.
 * Each channel is tapped at 24 kHz; every 100 ms the window reports the level, and only while a
 * session runs (`stream: true`) it also sends the PCM16 frame to main. The audio check sends
 * levels only. With `record`, each channel also has a MediaRecorder (Opus/WebM, 10 s timeslices,
 * ~32 kbit/s) whose chunks go to main for encryption (task 24.1). No voice features are computed
 * (Req 8.6).
 *
 * Restart after a device failure (task 24.3): the recorder records a Web Audio destination node,
 * not the device stream, so a restart only connects a new device source to the same node. The
 * recording stays one continuous WebM (silence where the device was gone); restarting the
 * recorder itself would start a second WebM stream, which players don't read past when the parts
 * are joined, and the usual fix (remuxing with ffmpeg or mkvmerge) isn't available here.
 */

type Channel = "mic" | "system";
type StartCommand = {
  type: "start";
  mode: "video_call" | "in_person";
  micDeviceId: string | null;
  stream: boolean;
  record: boolean;
  /** Development tests only: a WAV that stands in for the call's audio. */
  fakeSystemAudio?: Uint8Array;
};
type Command =
  StartCommand | { type: "stop" } | { type: "pause"; paused: boolean } | { type: "restart" };
type Failure = "mic_denied" | "mic_missing" | "system_unavailable" | "audio_failed";

declare global {
  interface Window {
    chiroCapture: {
      onCommand(listener: (c: Command) => void): void;
      level(channel: Channel, db: number, ms: number): void;
      pcm(channel: Channel, pcm: Uint8Array): void;
      failed(code: Failure): void;
      chunk(channel: Channel, data: Uint8Array, durationMs: number): void;
      stopped(): void;
    };
  }
}

const RATE = 24_000;
const FRAME = RATE / 10; // 100 ms
const TIMESLICE_MS = 10_000;

/** One channel's long-lived nodes: the PCM tap and the node the recorder records. */
type Node = { tap: AudioWorkletNode; dest: MediaStreamAudioDestinationNode; source?: AudioNode };

let ctx: AudioContext | null = null;
let current: StartCommand | null = null;
let streams: MediaStream[] = [];
const nodes = new Map<Channel, Node>();
let streaming = false;
let paused = false;
let recorders: MediaRecorder[] = [];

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
      window.chiroCapture.chunk(name, new Uint8Array(await ev.data.arrayBuffer()), ms);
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

/** The channel's tap and recording node, created once per session. */
function channelNode(c: AudioContext, name: Channel, recordIt: boolean): Node {
  const existing = nodes.get(name);
  if (existing) return existing;
  const tap = new AudioWorkletNode(c, "chiro-tap");
  const dest = c.createMediaStreamDestination();
  let buf = new Float32Array(FRAME);
  let n = 0;
  tap.port.onmessage = (ev: MessageEvent<Float32Array>) => {
    for (const v of ev.data) {
      buf[n++] = v;
      if (n < FRAME) continue;
      const frame = buf;
      buf = new Float32Array(FRAME);
      n = 0;
      window.chiroCapture.level(name, paused ? -120 : dbOf(frame), 100);
      if (!streaming || paused) continue;
      const pcm = new Int16Array(FRAME);
      for (let i = 0; i < FRAME; i++) pcm[i] = Math.max(-1, Math.min(1, frame[i]!)) * 0x7fff;
      window.chiroCapture.pcm(name, new Uint8Array(pcm.buffer));
    }
  };
  const node: Node = { tap, dest };
  nodes.set(name, node);
  if (recordIt) record(name, dest.stream);
  return node;
}

/** Connects a device stream to the channel; a dropped device is reported as a failure. */
function attach(c: AudioContext, name: Channel, stream: MediaStream, recordIt: boolean) {
  const node = channelNode(c, name, recordIt);
  node.source?.disconnect();
  const src = c.createMediaStreamSource(stream);
  src.connect(node.tap);
  src.connect(node.dest);
  node.source = src;
  for (const t of stream.getAudioTracks())
    t.addEventListener("ended", () => {
      if (ctx === c && node.source === src)
        window.chiroCapture.failed(name === "mic" ? "mic_missing" : "system_unavailable");
    });
}

async function openMic(deviceId: string | null): Promise<MediaStream | null> {
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        // Req 8.5: echo cancellation on the microphone.
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
  } catch (e) {
    const name = (e as DOMException).name;
    const missing = name === "NotFoundError" || name === "OverconstrainedError";
    // The chosen device is gone (unplugged): fall back to the system default.
    if (missing && deviceId) return openMic(null);
    window.chiroCapture.failed(
      name === "NotAllowedError" ? "mic_denied" : missing ? "mic_missing" : "audio_failed",
    );
    return null;
  }
}

async function openSystem(): Promise<MediaStream | null> {
  try {
    // The system loopback comes with a screen track that the API requires; it is stopped at
    // once and never read (Req 8.5: no other window, camera or screen is captured).
    const display = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    display.getVideoTracks().forEach((t) => t.stop());
    return display;
  } catch {
    window.chiroCapture.failed("system_unavailable");
    return null;
  }
}

/**
 * Development tests only: the call's audio from a WAV, looped like Chromium's fake mic. Decoded
 * before the microphone opens and started with it (`play`), so the two test tracks stay in step:
 * decoding a long file takes seconds, during which Chromium's fake microphone file already plays.
 */
async function fakeSystem(
  c: AudioContext,
  wav: Uint8Array,
): Promise<{ stream: MediaStream; play: () => void } | null> {
  try {
    const buffer = await c.decodeAudioData(wav.slice().buffer);
    const source = c.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const out = c.createMediaStreamDestination();
    source.connect(out);
    return { stream: out.stream, play: () => source.start() };
  } catch {
    window.chiroCapture.failed("system_unavailable");
    return null;
  }
}

/** Opens the devices and connects them to the session's channels (start and restart). */
async function connectDevices(c: AudioContext, cmd: StartCommand) {
  const fake =
    cmd.mode === "video_call" && cmd.fakeSystemAudio
      ? await fakeSystem(c, cmd.fakeSystemAudio)
      : null;
  const mic = await openMic(cmd.micDeviceId);
  if (mic) {
    streams.push(mic);
    attach(c, "mic", mic, cmd.record);
  }
  if (cmd.mode === "video_call") {
    const display = cmd.fakeSystemAudio ? (fake?.stream ?? null) : await openSystem();
    if (display) {
      streams.push(display);
      attach(c, "system", new MediaStream(display.getAudioTracks()), cmd.record);
    }
    fake?.play();
  }
}

async function stop() {
  await stopRecorders();
  for (const s of streams) s.getTracks().forEach((t) => t.stop());
  streams = [];
  nodes.clear();
  streaming = false;
  paused = false;
  current = null;
  await ctx?.close().catch(() => undefined);
  ctx = null;
}

async function start(cmd: StartCommand) {
  await stop();
  const c = new AudioContext({ sampleRate: RATE });
  ctx = c;
  current = cmd;
  await c.audioWorklet.addModule("tap-worklet.js");
  await connectDevices(c, cmd);
  streaming = cmd.stream;
}

/** Reopens the devices on the running session; the recorders keep going (task 24.3). */
async function restart() {
  const c = ctx;
  const cmd = current;
  if (!c || !cmd) return;
  for (const s of streams) s.getTracks().forEach((t) => t.stop());
  streams = [];
  await connectDevices(c, cmd);
}

window.chiroCapture.onCommand((cmd) => {
  if (cmd.type === "start")
    void start(cmd).catch(() => window.chiroCapture.failed("audio_failed"));
  else if (cmd.type === "stop") void stop().then(() => window.chiroCapture.stopped());
  else if (cmd.type === "restart")
    void restart().catch(() => window.chiroCapture.failed("audio_failed"));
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

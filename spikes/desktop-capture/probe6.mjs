// D29 probe 2: can a realtime transcription session (the desktop's short-lived client secret,
// no API key in the app) use the diarizing model and return speaker labels on its events?
// Streams the synthetic two-person room (fixtures/room.wav) in real time, commits on 500 ms of
// quiet like the app, and records every event type and any speaker fields.
// PAID (about a minute of transcription, a few cents). node probe6.mjs --live
import fs from "node:fs";
import path from "node:path";
import OpenAI from "openai";
import { OpenAIRealtimeWS } from "openai/realtime/ws";

if (!process.argv.includes("--live")) process.exit(2);
const here = path.dirname(new URL(import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, "$1");
const env = Object.fromEntries(
  fs
    .readFileSync(path.join(here, "../../.env"), "utf8")
    .split(/\r?\n/)
    .filter((l) => /^[A-Z0-9_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]),
);
const admin = new OpenAI({ apiKey: env.OPENAI_API_KEY, maxRetries: 0 });
const out = { mint: null, events: {}, completed: [], errors: [] };

try {
  const secret = await admin.realtime.clientSecrets.create({
    expires_after: { anchor: "created_at", seconds: 300 },
    session: {
      type: "transcription",
      audio: {
        input: {
          format: { type: "audio/pcm", rate: 24_000 },
          transcription: { model: "gpt-4o-transcribe-diarize" },
          turn_detection: null,
        },
      },
    },
  });
  out.mint = { ok: true, prefix: secret.value.slice(0, 3) };

  const rt = new OpenAIRealtimeWS(
    { intent: "transcription" },
    new OpenAI({ apiKey: secret.value }),
  );
  rt.socket.on("message", (raw) => {
    const e = JSON.parse(String(raw));
    out.events[e.type] = (out.events[e.type] ?? 0) + 1;
    if (e.type === "error") out.errors.push(JSON.stringify(e.error).slice(0, 300));
    if (e.type === "conversation.item.input_audio_transcription.completed") {
      const { type, event_id, item_id, content_index, usage, ...rest } = e;
      out.completed.push({ keys: Object.keys(e), rest: JSON.stringify(rest).slice(0, 400) });
    }
    if (e.type === "conversation.item.input_audio_transcription.failed")
      out.errors.push(`failed: ${JSON.stringify(e.error).slice(0, 300)}`);
  });
  await new Promise((resolve, reject) => {
    rt.socket.once("open", resolve);
    rt.socket.once("error", reject);
  });

  const pcm = fs.readFileSync(path.join(here, "fixtures", "room.wav")).subarray(44);
  const FRAME = 24_000 * 2 * 0.04; // 40 ms
  let quiet = 0;
  let speaking = false;
  const start = performance.now();
  for (let k = 0; k * FRAME < pcm.length; k++) {
    const f = pcm.subarray(k * FRAME, (k + 1) * FRAME);
    rt.send({ type: "input_audio_buffer.append", audio: f.toString("base64") });
    let sum = 0;
    for (let i = 0; i + 1 < f.length; i += 2) sum += f.readInt16LE(i) ** 2;
    const db = 20 * Math.log10(Math.sqrt(sum / Math.max(1, f.length / 2)) / 32768 + 1e-9);
    if (db > -45) {
      speaking = true;
      quiet = 0;
    } else if (speaking && (quiet += 40) >= 500) {
      speaking = false;
      rt.send({ type: "input_audio_buffer.commit" });
    }
    const wait = start + (k + 1) * 40 - performance.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }
  if (speaking) rt.send({ type: "input_audio_buffer.commit" });
  await new Promise((r) => setTimeout(r, 8_000));
  rt.close();
} catch (e) {
  out.errors.push(
    `${e.status ?? ""} ${e.code ?? e.error?.code ?? ""} ${String(e.message).slice(0, 300)}`,
  );
}
fs.mkdirSync(path.join(here, "out"), { recursive: true });
fs.writeFileSync(path.join(here, "out/probe6.json"), JSON.stringify(out, null, 2));
console.log(
  JSON.stringify(
    { mint: out.mint, events: out.events, errors: out.errors, first: out.completed.slice(0, 3) },
    null,
    1,
  ),
);

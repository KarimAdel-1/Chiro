// D29 probe: can the desktop app's short-lived transcription client secret (ek_…) call file
// transcription with speaker labels (gpt-4o-transcribe-diarize), so the app never needs the
// API key? PAID (well under 1 cent). node probe5.mjs --live
import fs from "node:fs";
import path from "node:path";
import OpenAI, { toFile } from "openai";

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
const secret = await admin.realtime.clientSecrets.create({
  expires_after: { anchor: "created_at", seconds: 120 },
  session: {
    type: "transcription",
    audio: {
      input: {
        format: { type: "audio/pcm", rate: 24_000 },
        transcription: { model: env.STT_MODEL || "gpt-live-transcribe", languages: ["en"] },
        turn_detection: null,
      },
    },
  },
});
console.log("client secret prefix:", secret.value.slice(0, 3));

const pcm = fs.readFileSync(path.join(here, "fixtures", "room.wav")).subarray(44);
function wav(p) {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + p.length, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(24000, 24);
  h.writeUInt32LE(48000, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(p.length, 40);
  return Buffer.concat([h, p]);
}
const cut = (a, b) => pcm.subarray(Math.round(a * 24000) * 2, Math.round(b * 24000) * 2);
const refs = [
  `data:audio/wav;base64,${wav(cut(1.0, 4.9)).toString("base64")}`,
  `data:audio/wav;base64,${wav(cut(8.8, 16.2)).toString("base64")}`,
];
const results = {};
for (const [who, key] of [
  ["client secret", secret.value],
  ["api key", env.OPENAI_API_KEY],
]) {
  const client = new OpenAI({ apiKey: key, maxRetries: 0 });
  const t = performance.now();
  try {
    const r = await client.audio.transcriptions.create({
      file: await toFile(wav(cut(32.6, 37.6)), "piece.wav"),
      model: "gpt-4o-transcribe-diarize",
      response_format: "diarized_json",
      chunking_strategy: "auto",
      known_speaker_names: ["interviewer", "candidate"],
      known_speaker_references: refs,
    });
    results[who] = {
      ok: true,
      labels: [...new Set(r.segments.map((s) => s.speaker))],
      ms: Math.round(performance.now() - t),
    };
  } catch (e) {
    results[who] = {
      ok: false,
      status: e.status ?? null,
      code: e.code ?? e.error?.code ?? null,
      message: String(e.message).slice(0, 200),
    };
  }
  console.log(who, JSON.stringify(results[who]));
}
fs.writeFileSync(path.join(here, "out/probe5.json"), JSON.stringify(results, null, 2));

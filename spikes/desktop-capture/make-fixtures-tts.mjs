// Writes the spike's fixture audio with OpenAI text-to-speech (natural voices, assistant-voice
// quality). PAID (a few cents; owner asked for realistic audio, 17 Nov 2026). Needs --live.
//   fixtures/candidate.wav     candidate turns only, 2.5 s of silence after each
//   fixtures/interviewer.wav   interviewer turns only
//   fixtures/room.wav          both voices alternating, as one microphone hears an in-person room
// `pcm` from the speech endpoint is 24 kHz, 16-bit, mono: exactly the realtime transcription input.
// Free fallback with robotic Windows voices: `pnpm fixtures:offline`.
import fs from "node:fs";
import path from "node:path";
import OpenAI from "openai";

if (!process.argv.includes("--live")) {
  console.error("Paid: pass --live.");
  process.exit(2);
}
const here = path.dirname(new URL(import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, "$1");
const env = Object.fromEntries(
  fs
    .readFileSync(path.join(here, "../../.env"), "utf8")
    .split(/\r?\n/)
    .filter((l) => /^[A-Z0-9_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]),
);
const client = new OpenAI({ apiKey: env.OPENAI_API_KEY, maxRetries: 0 });
const { voices, turns } = JSON.parse(
  fs.readFileSync(path.join(here, "fixtures/script.json"), "utf8"),
);
const MODEL = "gpt-4o-mini-tts";

const audio = [];
let chars = 0;
for (const t of turns) {
  const res = await client.audio.speech.create({
    model: MODEL,
    voice: voices[t.speaker].voice,
    instructions: voices[t.speaker].instructions,
    input: t.text,
    response_format: "pcm",
  });
  audio.push({ speaker: t.speaker, pcm: Buffer.from(await res.arrayBuffer()) });
  chars += t.text.length;
  console.log(`${t.speaker}: ${(audio.at(-1).pcm.length / 48000).toFixed(1)} s`);
}

const silence = (ms) => Buffer.alloc(Math.round((24000 * ms) / 1000) * 2);
function wav(parts) {
  const data = Buffer.concat([silence(1000), ...parts.flatMap((p) => [p.pcm, silence(2500)])]);
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(1, 22); // mono
  h.writeUInt32LE(24000, 24);
  h.writeUInt32LE(48000, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}
for (const [file, parts] of [
  ["candidate.wav", audio.filter((a) => a.speaker === "candidate")],
  ["interviewer.wav", audio.filter((a) => a.speaker === "interviewer")],
  ["room.wav", audio],
]) {
  fs.writeFileSync(path.join(here, "fixtures", file), wav(parts));
  console.log("wrote", file);
}
const seconds = audio.reduce((s, a) => s + a.pcm.length / 48000, 0);
console.log(JSON.stringify({ model: MODEL, inputChars: chars, audioSeconds: +seconds.toFixed(1) }));

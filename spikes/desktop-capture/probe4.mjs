// In person: label each committed piece by voice, using short reference clips (the interviewer
// reading the consent script; the candidate's first answer after the one-click confirmation).
// PAID (< 1 cent). node probe4.mjs --live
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
const client = new OpenAI({ apiKey: env.OPENAI_API_KEY, maxRetries: 0 });

function pcmOf(file) {
  const b = fs.readFileSync(path.join(here, "fixtures", file));
  return b.subarray(44);
}
function wav(pcm) {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(24000, 24);
  h.writeUInt32LE(48000, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
const cut = (pcm, fromS, toS) =>
  pcm.subarray(Math.round(fromS * 24000) * 2, Math.round(toS * 24000) * 2);
const room = pcmOf("room.wav");
// Times from the diarized room transcript (latency-batch.json): interviewer 1.0–4.9 s, candidate 8.2–21.7 s, …
const refs = {
  interviewer: `data:audio/wav;base64,${wav(cut(room, 1.0, 4.9)).toString("base64")}`,
  candidate: `data:audio/wav;base64,${wav(cut(room, 8.8, 16.2)).toString("base64")}`,
};
const pieces = [
  { truth: "interviewer", from: 25.0, to: 28.4 },
  { truth: "candidate", from: 32.8, to: 37.4 },
  { truth: "candidate", from: 38.0, to: 39.8 },
  { truth: "interviewer", from: 42.7, to: 45.8 },
  { truth: "candidate", from: 48.8, to: 51.9 },
  { truth: "candidate", from: 52.6, to: 57.0 },
];
const out = [];
for (const p of pieces) {
  const t = performance.now();
  const r = await client.audio.transcriptions.create({
    file: await toFile(wav(cut(room, p.from - 0.2, p.to + 0.2)), "piece.wav"),
    model: "gpt-4o-transcribe-diarize",
    response_format: "diarized_json",
    chunking_strategy: "auto",
    known_speaker_names: ["interviewer", "candidate"],
    known_speaker_references: [refs.interviewer, refs.candidate],
  });
  const labels = [...new Set(r.segments.map((s) => s.speaker))];
  const row = {
    truth: p.truth,
    labels,
    ok: labels.length === 1 && labels[0] === p.truth,
    ms: Math.round(performance.now() - t),
    seconds: +(p.to - p.from).toFixed(1),
    text: r.text,
  };
  out.push(row);
  console.log(JSON.stringify(row));
}
fs.writeFileSync(path.join(here, "out/probe4.json"), JSON.stringify(out, null, 2));

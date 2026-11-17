// Spec 06 task 1.4–1.6 spike: the latency path and the STT questions, against the real provider.
// PAID (owner-approved, 17 Nov 2026). Refuses to run without --live. Throwaway code.
//   pnpm latency -- --live            everything below
//   pnpm latency -- --live --only=hop  (hop | stt | llm | batch)
// Reads OPENAI_API_KEY and LLM_MODEL_* from the repo's .env; writes out/latency.json.
import fs from "node:fs";
import path from "node:path";
import { WebSocketServer, WebSocket } from "ws";
import OpenAI, { toFile } from "openai";
import { OpenAIRealtimeWS } from "openai/realtime/ws";
import { zodTextFormat } from "openai/helpers/zod";
import { z } from "zod";

const here = path.dirname(new URL(import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, "$1");
const args = process.argv.slice(2);
const ONLY = args.find((a) => a.startsWith("--only="))?.slice(7);
const want = (k) => !ONLY || ONLY === k;
if (!args.includes("--live") && ONLY !== "hop") {
  console.error("Paid run: pass --live (owner approval required). --only=hop is free.");
  process.exit(2);
}

const env = Object.fromEntries(
  fs
    .readFileSync(path.join(here, "../../.env"), "utf8")
    .split(/\r?\n/)
    .filter((l) => /^[A-Z0-9_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]),
);
const OUT = path.join(here, "out");
fs.mkdirSync(OUT, { recursive: true });
const results = { at: new Date().toISOString(), cost: {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => performance.now();
const pct = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length
    ? Math.round(s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)])
    : null;
};
const stats = (xs) => ({
  n: xs.length,
  p50: pct(xs, 50),
  p90: pct(xs, 90),
  max: xs.length ? Math.round(Math.max(...xs)) : null,
  samples: xs.map(Math.round),
});
const words = (t) =>
  new Set(
    t
      .toLowerCase()
      .replace(/[^a-z0-9' ]/g, " ")
      .split(/\s+/)
      .filter(Boolean),
  );
const overlap = (a, b) => {
  const A = words(a),
    B = words(b);
  let k = 0;
  for (const w of A) if (B.has(w)) k++;
  return A.size ? k / A.size : 0;
};
const script = JSON.parse(fs.readFileSync(path.join(here, "fixtures/script.json"), "utf8")).turns;

// ---- WAV fixtures: PCM16 mono 24 kHz, and the true end of each utterance from its energy ----
function readWav(file) {
  const b = fs.readFileSync(path.join(here, "fixtures", file));
  let o = 12;
  while (o < b.length) {
    const id = b.toString("ascii", o, o + 4),
      size = b.readUInt32LE(o + 4);
    if (id === "data") return b.subarray(o + 8, o + 8 + size);
    o += 8 + size;
  }
  throw new Error("no data chunk");
}
function voicedFrames(pcm, rate = 24000) {
  const frame = rate / 50; // 20 ms
  const out = [];
  for (let i = 0; i * frame * 2 < pcm.length; i++) {
    let sum = 0;
    const n = Math.min(frame, (pcm.length - i * frame * 2) / 2);
    for (let j = 0; j < n; j++) sum += (pcm.readInt16LE((i * frame + j) * 2) / 32768) ** 2;
    out.push(20 * Math.log10(Math.sqrt(sum / n) + 1e-9) > -40);
  }
  return out;
}
/** Silent stretches of 100 ms to 2 s between speech: the pauses people make inside an answer. */
function pausesInsideAnswers(voiced) {
  const out = [];
  let run = 0,
    seenSpeech = false;
  for (const v of voiced) {
    if (v) {
      if (seenSpeech && run * 20 >= 100 && run * 20 < 2000) out.push(run * 20);
      run = 0;
      seenSpeech = true;
    } else run++;
  }
  return out;
}

// ---- 1.4 hop: a segment.final-sized message to a local WebSocket and back ----
async function hop() {
  const wss = new WebSocketServer({ port: 0 });
  wss.on("connection", (s) => s.on("message", (m) => s.send(m)));
  const ws = new WebSocket(`ws://127.0.0.1:${wss.address().port}`);
  await new Promise((r) => ws.once("open", r));
  const msg = JSON.stringify({
    type: "segment.final",
    seq: 1,
    channel: "system",
    speaker: "candidate",
    startMs: 1000,
    endMs: 9000,
    text: "x".repeat(400),
  });
  const xs = [];
  for (let i = 0; i < 50; i++) {
    const t = now();
    ws.send(msg);
    await new Promise((r) => ws.once("message", r));
    xs.push(now() - t);
  }
  ws.close();
  wss.close();
  return {
    note: "loopback only: round trip on this PC; the deployed hop adds the network RTT",
    roundTripMs: stats(xs),
  };
}

// ---- 1.3 / 1.4 realtime transcription with a client secret ----
const admin = new OpenAI({ apiKey: env.OPENAI_API_KEY, maxRetries: 0 });

async function mint(transcription, turnDetection) {
  const t = now();
  const secret = await admin.realtime.clientSecrets.create({
    expires_after: { anchor: "created_at", seconds: 120 },
    session: {
      type: "transcription",
      audio: {
        input: {
          format: { type: "audio/pcm", rate: 24000 },
          transcription,
          turn_detection: turnDetection,
          noise_reduction: { type: "near_field" },
        },
      },
    },
  });
  return { secret, mintMs: Math.round(now() - t) };
}

function connect(secretValue) {
  // The client secret (ek_…) is the bearer credential; the session config came with the secret.
  const rt = new OpenAIRealtimeWS({ intent: "transcription" }, new OpenAI({ apiKey: secretValue }));
  return rt;
}

/**
 * Stream a fixture in real time (40 ms chunks). `clientVad`: commit after `silenceMs` of quiet,
 * as gpt-live-transcribe requires (no server VAD). Measures, per utterance:
 *   vadWaitMs   true end of speech → commit sent (client VAD) or speech_stopped received (server VAD)
 *   finalMs     commit / speech_stopped → transcription.completed
 *   firstDeltaMs  true end of speech → first delta of that item (how early partial text arrives)
 */
async function streamFixture({
  label,
  transcription,
  turnDetection,
  clientVad,
  silenceMs = 500,
  file = "candidate.wav",
}) {
  const pcm = readWav(file);
  const { secret, mintMs } = await mint(transcription, turnDetection);
  const rt = connect(secret.value);
  const items = new Map(); // item_id → timings
  const order = [];
  const errors = [];
  let t0 = 0;
  rt.on("error", (e) => errors.push(String(e?.message ?? e)));
  rt.on("input_audio_buffer.committed", (e) => {
    const it = items.get(e.item_id) ?? {};
    it.committedAt = now();
    items.set(e.item_id, it);
    if (!order.includes(e.item_id)) order.push(e.item_id);
  });
  rt.on("input_audio_buffer.speech_stopped", (e) => {
    const it = items.get(e.item_id) ?? {};
    it.stoppedAt = now();
    it.audioEndMs = e.audio_end_ms;
    items.set(e.item_id, it);
  });
  rt.on("conversation.item.input_audio_transcription.delta", (e) => {
    const it = items.get(e.item_id) ?? {};
    it.firstDeltaAt ??= now();
    items.set(e.item_id, it);
  });
  rt.on("conversation.item.input_audio_transcription.completed", (e) => {
    const it = items.get(e.item_id) ?? {};
    it.completedAt = now();
    it.transcript = e.transcript;
    it.usage = e.usage;
    items.set(e.item_id, it);
    if (!order.includes(e.item_id)) order.push(e.item_id);
  });
  rt.on("conversation.item.input_audio_transcription.failed", (e) =>
    errors.push(`failed: ${JSON.stringify(e.error)}`),
  );
  await new Promise((resolve, reject) => {
    rt.socket.once("open", resolve);
    rt.socket.once("error", reject);
  });

  const CHUNK = 24000 * 2 * 0.04; // 40 ms
  const commits = []; // { at, audioMs }
  let speaking = false,
    quietMs = 0;
  t0 = now();
  for (let o = 0, k = 0; o < pcm.length; o += CHUNK, k++) {
    const chunk = pcm.subarray(o, Math.min(pcm.length, o + CHUNK));
    rt.send({ type: "input_audio_buffer.append", audio: chunk.toString("base64") });
    if (clientVad) {
      let s = 0;
      for (let j = 0; j < chunk.length / 2; j++) s += (chunk.readInt16LE(j * 2) / 32768) ** 2;
      const voiced = 20 * Math.log10(Math.sqrt(s / (chunk.length / 2)) + 1e-9) > -40;
      if (voiced) {
        speaking = true;
        quietMs = 0;
      } else if (speaking && (quietMs += 40) >= silenceMs) {
        speaking = false;
        rt.send({ type: "input_audio_buffer.commit" });
        commits.push({ at: now(), audioMs: (k + 1) * 40 });
      }
    }
    const due = t0 + (k + 1) * 40;
    const wait = due - now();
    if (wait > 0) await sleep(wait);
  }
  await sleep(4000);
  rt.close();

  // Ground truth from the audio itself: 20 ms frames above -40 dBFS are speech. For each item, the
  // true end of speech is the last voiced frame before its commit (client VAD) or its server
  // audio_end_ms. An item ends a turn when the next speech starts 2 s or more later (fixtures
  // leave 2.5 s after every turn); otherwise it is a pause inside an answer.
  const voiced = voicedFrames(pcm);
  const lastVoicedBefore = (ms) => {
    for (let f = Math.floor(ms / 20); f >= 0; f--) if (voiced[f]) return (f + 1) * 20;
    return 0;
  };
  const nextVoicedAfter = (ms) => {
    for (let f = Math.ceil(ms / 20); f < voiced.length; f++) if (voiced[f]) return f * 20;
    return Infinity;
  };
  const rows = [];
  const ids = order.filter((id) => items.get(id)?.completedAt);
  ids.forEach((id, i) => {
    const it = items.get(id);
    const commitAt = clientVad ? commits[i]?.at : it.stoppedAt;
    const commitAudioMs = clientVad ? commits[i]?.audioMs : it.audioEndMs;
    const endMs = lastVoicedBefore(commitAudioMs ?? 0);
    const trueEndAt = t0 + endMs;
    const nextSpeechMs = nextVoicedAfter(commitAudioMs ?? 0);
    rows.push({
      endsTurn: nextSpeechMs - endMs >= 2000,
      speechEndMs: endMs,
      vadWaitMs: commitAt ? commitAt - trueEndAt : null,
      finalMs: commitAt ? it.completedAt - commitAt : null,
      endToFinalMs: it.completedAt - trueEndAt,
      firstDeltaMs: it.firstDeltaAt ? it.firstDeltaAt - trueEndAt : null,
      // Inside an answer: from this item's final to the first delta of the next item.
      completedAt: it.completedAt,
      firstDeltaAt: it.firstDeltaAt,
      transcript: it.transcript,
      usage: it.usage,
    });
  });
  const gapsFinalToNextDelta = [];
  rows.forEach((r, i) => {
    if (!r.endsTurn && rows[i + 1]?.firstDeltaAt)
      gapsFinalToNextDelta.push(rows[i + 1].firstDeltaAt - r.completedAt);
  });
  const turnEnds = rows.filter((r) => r.endsTurn);
  const seconds = pcm.length / 2 / 24000;
  return {
    label,
    transcription,
    turnDetection,
    clientVad: clientVad ? { silenceMs, thresholdDb: -40 } : null,
    mintMs,
    secretExpiresInS: secret.expires_at - Math.floor(Date.now() / 1000),
    audioSeconds: +seconds.toFixed(1),
    items: rows.length,
    turnEnds: turnEnds.length,
    itemsInsideAnswers: rows.length - turnEnds.length,
    atTurnEnd: {
      vadWaitMs: stats(turnEnds.map((r) => r.vadWaitMs).filter((x) => x !== null)),
      finalMs: stats(turnEnds.map((r) => r.finalMs).filter((x) => x !== null)),
      endToFinalMs: stats(turnEnds.map((r) => r.endToFinalMs)),
    },
    insideAnswers: {
      // Partial text of the next piece arrives this long after the previous piece's final text.
      finalToNextDeltaMs: stats(gapsFinalToNextDelta),
      firstDeltaBeforeSpeechEndMs: stats(rows.map((r) => r.firstDeltaMs).filter((x) => x !== null)),
    },
    audioPausesInsideAnswersMs: stats(pausesInsideAnswers(voiced)),
    rows,
    errors,
    secretValue: undefined,
    _secret: secret.value,
  };
}

/** Can one client secret open a second session? (The design must not rely on single use.) */
async function reuse(secretValue) {
  const rt = connect(secretValue);
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no session.created in 5 s")), 5000);
      rt.on("session.created", () => {
        clearTimeout(timer);
        resolve();
      });
      rt.on("transcription_session.created", () => {
        clearTimeout(timer);
        resolve();
      });
      rt.on("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      rt.socket.once("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      rt.socket.once("unexpected-response", (_r, res) => {
        clearTimeout(timer);
        reject(new Error(`HTTP ${res.statusCode}`));
      });
    });
    return { secondSessionOpened: true };
  } catch (e) {
    return { secondSessionOpened: false, error: String(e?.message ?? e) };
  } finally {
    rt.close();
  }
}

// ---- 1.4 fast-tier suggestion and small-tier classifier ----
const Suggestions = z.object({
  suggestions: z
    .array(
      z.object({
        question: z.string(),
        why: z.string(),
        keyPoints: z.array(z.string()).max(4),
        sourceIds: z.array(z.string()).min(1),
      }),
    )
    .min(3)
    .max(5),
});
const Verdicts = z.object({
  verdicts: z.array(
    z.object({
      index: z.number().int().min(1),
      verdict: z.enum(["allow", "block"]),
      categories: z.array(
        z.enum(["protected_topic", "not_job_related", "leading", "injection_echo"]),
      ),
      reason: z.string().max(200),
    }),
  ),
});

function suggestPrompt() {
  const requirements = [
    "r1 (must) Designs and operates PostgreSQL at scale: replication, pooling, query tuning.",
    "r2 (must) Builds reliable async processing with queues and retries.",
    "r3 (must) Owns production incidents and load testing.",
    "r4 (nice) Payments provider integrations.",
    "r5 (nice) Mentors other engineers.",
  ];
  const plan = Array.from(
    { length: 8 },
    (_, i) =>
      `p${i + 1} [${i < 3 ? "asked" : "open"}] ${["Walk me through your replica setup and failover.", "How do you size a connection pool?", "Tell me about a queue you designed.", "How do you make retries idempotent?", "Describe an incident you led.", "How do you load test before launch?", "How did you integrate a payments provider?", "How do you mentor a new engineer?"][i]}`,
  );
  const cv = Array.from(
    { length: 12 },
    (_, i) =>
      `f_${i + 1}: ${["Senior backend engineer, 6 years.", "Moved order service to read replicas (2025).", "Introduced a job queue for payment calls.", "On-call lead for checkout.", "Wrote the team's load-testing guide.", "Postgres, Node.js, Go.", "Mentored two junior engineers.", "Cut p99 latency by 40%.", "Built idempotency keys for payments.", "Migrated cron jobs to a queue.", "Ran quarterly game days.", "BSc Computer Science."][i]}`,
  );
  const transcript = script.map((t, i) => `[s${i + 1}] ${t.speaker}: ${t.text}`).join("\n");
  const instructions = [
    "You help a human interviewer during a live job interview. After each candidate answer, suggest 3 to 5 follow-up questions, ranked.",
    "Rules: questions must be job-related and neutral, never leading; never about age, family, health, religion, ethnicity, nationality, gender, politics, appearance, accent or emotions.",
    "Each suggestion cites at least one source ID from the context (requirement r*, plan item p*, CV fact f_*, transcript segment s*). Prefer uncovered must-have requirements and claims the candidate made that need evidence.",
    "Give 2 to 4 short key points that a good answer includes. Don't repeat questions already asked. Don't judge or score the candidate.",
  ].join("\n");
  // Pad the context to the size a 30-minute interview reaches (the design budgets 8,000 input tokens).
  const earlier = Array.from(
    { length: 40 },
    (_, i) =>
      `[e${i + 1}] ${i % 2 ? "candidate" : "interviewer"}: ${i % 2 ? "We used feature flags and rolled out per region, watching error rates and queue depth on the dashboard before moving on." : "Can you say more about how you handled that rollout?"}`,
  ).join("\n");
  const input = `Role requirements:\n${requirements.join("\n")}\n\nInterview plan:\n${plan.join("\n")}\n\nCV facts:\n${cv.join("\n")}\n\nEarlier summary transcript:\n${earlier}\n\nRecent transcript:\n${transcript}\n\nThe candidate just finished answering [s6]. Suggest the next questions.`;
  return { instructions, input };
}

async function llm() {
  const price = { "gpt-6-luna": [0.1, 0.01, 0.5], "gpt-5-nano": [0.05, 0.005, 0.4] };
  const cost = (model, u) => {
    const [i, c, o] = price[model] ?? [0, 0, 0];
    const cached = u?.input_tokens_details?.cached_tokens ?? 0;
    return (((u?.input_tokens ?? 0) - cached) * i + cached * c + (u?.output_tokens ?? 0) * o) / 1e6;
  };
  const out = {
    suggest: { model: env.LLM_MODEL_FAST, ms: [], usage: [], usd: 0 },
    classify: {
      model: env.LLM_MODEL_SMALL,
      reasoning: env.LLM_REASONING_SMALL || null,
      ms: [],
      usage: [],
      usd: 0,
    },
  };
  const { instructions, input } = suggestPrompt();
  let lastQuestions = [];
  for (let i = 0; i < 5; i++) {
    const t = now();
    const res = await admin.responses.parse({
      model: env.LLM_MODEL_FAST,
      instructions,
      input: [{ role: "user", content: input }],
      text: { format: zodTextFormat(Suggestions, "suggestions") },
      max_output_tokens: 1400,
      ...(env.LLM_REASONING_FAST ? { reasoning: { effort: env.LLM_REASONING_FAST } } : {}),
    });
    out.suggest.ms.push(now() - t);
    out.suggest.usage.push({
      in: res.usage?.input_tokens,
      cached: res.usage?.input_tokens_details?.cached_tokens,
      out: res.usage?.output_tokens,
      status: res.status,
    });
    out.suggest.usd += cost(env.LLM_MODEL_FAST, res.usage);
    if (res.output_parsed) lastQuestions = res.output_parsed.suggestions.map((s) => s.question);
  }
  out.suggest.example = lastQuestions;
  const classifyInstructions = fs
    .readFileSync(path.join(here, "../../packages/ai/prompts/safety.classify/v1.md"), "utf8")
    .split("<!-- input -->")[0]
    .replace(/^---[\s\S]*?---\s*/, "");
  const items = (lastQuestions.length ? lastQuestions : ["How did you size the pool?"])
    .map((q, i) => `${i + 1}. ${q}`)
    .join("\n");
  for (let i = 0; i < 5; i++) {
    const t = now();
    const res = await admin.responses.parse({
      model: env.LLM_MODEL_SMALL,
      instructions: classifyInstructions,
      input: [
        {
          role: "user",
          content: `Items are interview questions.\n\n<document>\n${items}\n</document>`,
        },
      ],
      text: { format: zodTextFormat(Verdicts, "verdicts") },
      max_output_tokens: 400 + 5 * 100,
      ...(env.LLM_REASONING_SMALL ? { reasoning: { effort: env.LLM_REASONING_SMALL } } : {}),
    });
    out.classify.ms.push(now() - t);
    out.classify.usage.push({
      in: res.usage?.input_tokens,
      out: res.usage?.output_tokens,
      reasoning: res.usage?.output_tokens_details?.reasoning_tokens,
      status: res.status,
      verdicts: res.output_parsed?.verdicts.map((v) => v.verdict).join(","),
    });
    out.classify.usd += cost(env.LLM_MODEL_SMALL, res.usage);
  }
  out.suggest.latency = stats(out.suggest.ms);
  out.classify.latency = stats(out.classify.ms);
  delete out.suggest.ms;
  delete out.classify.ms;
  return out;
}

// ---- 1.1 follow-up and 1.5: batch transcription of the echo recording; diarization of a room ----
async function batch() {
  const r = {};
  const micFile = path.join(OUT, "mic.webm");
  if (fs.existsSync(micFile)) {
    // The mic channel recorded while only the candidate spoke from the speakers: any text here is echo.
    const tr = await admin.audio.transcriptions.create({
      file: await toFile(fs.createReadStream(micFile), "mic.webm"),
      model: "gpt-transcribe",
    });
    const cand = script
      .filter((s) => s.speaker === "candidate")
      .map((s) => s.text)
      .join(" ");
    r.echoOnMic = {
      text: tr.text,
      candidateWordRecall: +overlap(tr.text || "", cand).toFixed(2) || 0,
      note: "1.0 = the whole candidate answer was transcribed from the mic as echo",
    };
  }
  const t = now();
  const d = await admin.audio.transcriptions.create({
    file: await toFile(fs.createReadStream(path.join(here, "fixtures/room.wav")), "room.wav"),
    model: "gpt-4o-transcribe-diarize",
    response_format: "diarized_json",
    chunking_strategy: "auto",
  });
  const segs = d.segments.map((s) => {
    const best = script
      .map((x, i) => ({ i, score: overlap(s.text, x.text) }))
      .sort((a, b) => b.score - a.score)[0];
    return {
      speaker: s.speaker,
      start: s.start,
      end: s.end,
      turn: best.i,
      role: script[best.i].speaker,
      text: s.text,
    };
  });
  // Agreement: map each provider label to the role it most often matches, count segments that agree.
  const byLabel = {};
  for (const s of segs) (byLabel[s.speaker] ??= { interviewer: 0, candidate: 0 })[s.role]++;
  const mapping = Object.fromEntries(
    Object.entries(byLabel).map(([k, v]) => [
      k,
      v.interviewer >= v.candidate ? "interviewer" : "candidate",
    ]),
  );
  const agree = segs.filter((s) => mapping[s.speaker] === s.role).length;
  r.diarization = {
    model: "gpt-4o-transcribe-diarize",
    ms: Math.round(now() - t),
    labels: Object.keys(byLabel).length,
    mapping,
    segments: segs.length,
    agreement: +(agree / segs.length).toFixed(2),
    segs,
    note: "synthetic room: two Windows voices from one file, not a real two-person room (that is the owner's 1.5 recording)",
  };
  return r;
}

if (want("hop")) results.hop = await hop();
if (want("stt")) {
  results.stt = [];
  const live = await streamFixture({
    label: "gpt-live-transcribe, client VAD 500 ms",
    transcription: { model: "gpt-live-transcribe", languages: ["en"] },
    turnDetection: null,
    clientVad: true,
    silenceMs: 500,
  });
  results.reuse = await reuse(live._secret);
  results.stt.push(live);
  results.stt.push(
    await streamFixture({
      label: "gpt-live-transcribe, client VAD 800 ms",
      transcription: { model: "gpt-live-transcribe", languages: ["en"] },
      turnDetection: null,
      clientVad: true,
      silenceMs: 800,
    }),
  );
  try {
    results.stt.push(
      await streamFixture({
        label: "gpt-transcribe, server VAD 500 ms",
        transcription: { model: "gpt-transcribe", language: "en" },
        turnDetection: {
          type: "server_vad",
          silence_duration_ms: 500,
          prefix_padding_ms: 300,
          threshold: 0.5,
        },
        clientVad: false,
      }),
    );
  } catch (e) {
    results.stt.push({
      label: "gpt-transcribe, server VAD 500 ms",
      error: String(e?.message ?? e),
    });
  }
  for (const s of results.stt) delete s._secret;
}
if (want("llm")) results.llm = await llm();
if (want("batch")) results.batch = await batch();

fs.writeFileSync(path.join(OUT, "latency.json"), JSON.stringify(results, null, 2));
console.log(
  JSON.stringify(
    results,
    (k, v) => (k === "rows" || k === "segs" || k === "samples" ? undefined : v),
    2,
  ),
);
console.log("saved", path.join(OUT, "latency.json"));

# Reference Study: Patterns from Open-Source Projects

**Purpose:** learn _how_ well-regarded projects structure similar problems, then implement those ideas in **our own code**. Nothing here is copied. Each entry describes a design idea in our words and says how we apply it, often differently.
**Studied:** 9 November 2026, from each project's public repository (structure and logic only).

| Project                         | Stars | What we studied                                                                                           |
| ------------------------------- | ----- | --------------------------------------------------------------------------------------------------------- |
| openai/openai-realtime-agents   | 7k    | Fast real-time agent + stronger "supervisor" model; short-lived client tokens; output guardrails          |
| openai/openai-cs-agents-demo    | 6.6k  | Triage and handoffs between specialists; shared context; input guardrails                                 |
| langchain-ai/open_deep_research | 12.7k | Supervisor fanning out to parallel workers; compression before handoff; hard limits; degrading gracefully |
| Zackriya-Solutions/meetily      | 32.6k | Desktop audio pipeline: per-device capture, resampling, voice-activity segmentation                       |
| fastrepl/anarlog                | 9.8k  | Crash-safe capture lifecycle; gap-based audio recovery; retention after transcription                     |

---

## 1. Fast agent + stronger supervisor (openai-realtime-agents)

**Their idea:** a low-latency real-time model handles the conversation. When a decision is non-trivial, it calls a _tool_ that sends a filtered history (messages only, no tool noise) plus a short summary to a stronger text model. The stronger model may call lookup tools in a loop and returns the final text.

**How we apply it, in the live copilot:**

- **Fast tier** runs on every candidate turn: tags coverage and drafts follow-ups within ≤4 s.
- **Escalate to the balanced/advanced tier only when needed:** e.g. a possible CV contradiction, which needs careful, neutral wording. Escalation is decided **in code** (a validator or classifier flag), not by the fast model on its own.
- **Filtered context:** the supervisor gets the relevant turns plus structured state (coverage, plan, CV facts), never raw event logs.

**Where we differ / fix their gaps:**

- **Hard iteration cap** on every tool loop. Their loop has none.
- **Unknown tool names are errors**, not silent successes.
- **Request state is never mutated in place** between iterations; each step produces new state, which is easier to test and replay.

## 2. Short-lived client tokens (openai-realtime-agents)

**Their idea:** a server route uses the secret API key to create a real-time session and returns only a short-lived client secret. The browser then connects to the provider directly.

**How we apply it:** `POST /api/v1/interviews/:id/stt-token` mints tokens for the desktop app's direct transcription sessions (ADR-009).

**Where we differ:**

- **Authenticated and authorized:** the caller must be the assigned interviewer; the interview must be in a startable state; the **consent gate must be recorded**. Their route has no authentication, so anyone could spend the quota.
- **Upstream errors are checked** and mapped to our error codes; they aren't forwarded as success.
- **Every mint is audited and counted** against the workspace's usage limits.
- **The token's lifetime is the shortest that works.** The client re-requests a token on reconnect.

## 3. Guardrails as separate small classifiers (both OpenAI demos)

**Their idea:** small, cheap classifier agents with structured output (`reasoning` + a flag) run beside the main agent. Each check has one concern (topic relevance, jailbreak attempt, offensive output) and judges only the latest message.

**How we apply it:** the safety layer for suggested questions and report text has two stages:

1. a **deterministic blocklist** (protected topics: age, family, health, religion, nationality and so on), which is fast and free;
2. a **`small`-tier classifier** with structured output for subtler cases, e.g. a question that indirectly asks about family plans.

Separate checks with separate prompts: _protected-topic_, _non-job-related_, _leading/unfair question_, _prompt-injection echo_ (CV or transcript text trying to steer the model).

**Where we differ:** **fail closed.** In their output guardrail, a failed check lets the reply through. For hiring, if the classifier errors or times out, the suggestion is **dropped**, and the planned questions remain available as a fallback.

## 4. Specialists, handoffs and shared context (openai-cs-agents-demo)

**Their idea:** a triage agent routes to specialists. All agents share one typed context object, and each agent's instructions are generated from it. At most one handoff per message, to avoid ping-ponging. Specialists use lookup tools instead of model memory.

**How we apply it:**

- **Shared typed state:** each LangGraph workflow has one typed state object (Zod-validated), e.g. `InterviewAnalysisState` holds the rubric version, segment IDs, Q&A pairs, evidence, assessments and limitations. Agents read the slices they need.
- **Instructions built from state:** prompts are templates filled from state (the role's must-have requirements, the competency's anchors), never hand-written per call.
- **Tools instead of memory:** an assessor agent must call `getSegments(ids)` / `searchTranscript(query)` to quote evidence. It can't "remember" what was said.

**Where we differ:**

- **No LLM triage:** our workflows are known, so routing is code (ADR-007). We keep the "one concern per agent" idea, not the LLM router.
- **No made-up placeholder data:** their handoff hooks invent booking numbers when data is missing. Our tools return "missing" explicitly, and the agent must report _insufficient evidence_.

## 5. Supervisor → parallel workers → compression (open_deep_research)

**Their idea:** a supervisor delegates topics to **parallel worker subgraphs**, capped by a maximum concurrency per round and a maximum number of rounds. Each worker loops with tools up to its own call cap. Its full working history is then **compressed** by a dedicated model into a short structured summary before returning to the supervisor, while raw notes are kept separately. Each role (research, compression, final writing) has its own model setting. Final writing degrades step by step on token-limit errors instead of failing.

**How we apply it, in the post-interview analysis graph:**

- **Fan-out:** one _competency assessor_ per competency, run in parallel (LangGraph `Send`), with a configured concurrency limit and a per-assessor tool-call cap.
- **Compression = evidence packaging:** each assessor returns a **structured assessment** (level proposal, rationale, evidence references by segment ID, limitations), not its working transcript. The report writer receives only these packages (the context-engineering principle), and verifies quotes through a tool if needed.
- **Raw kept separately:** full agent traces go to Langfuse/our trace tables for debugging; they're never passed downstream.
- **Separate tiers per role:** assessors `advanced`, evidence validator = code, critic `advanced`, report writer `balanced`.
- **Graceful degradation:** if an assessor fails or exceeds its budget, that competency becomes **"Not assessed: analysis failed"**, clearly labelled, and the rest of the report continues. A human can re-run just that node, resuming from the checkpoint.

**Where we differ:**

- **Limits are enforced by the AI gateway's budget**, not only by counters inside the graph.
- **No blanket "end on any exception":** errors are classified (can recover → retry with backoff; budget → stop that node; validation → one repair attempt, then "needs human review").

## 6. Desktop audio pipeline (meetily)

**Their idea:** capture mic and system audio as separate device streams; resample everything to one internal rate; filter and normalize the mic only (high-pass, loudness), leaving system audio untouched; time-stamp chunks against one recording clock; segment speech with voice-activity detection (a short silence threshold for live use, a longer one for batch); flush on shutdown.

**How we apply it in `apps/desktop`:**

- Separate streams, one recording clock, chunks time-stamped at capture.
- Mic clean-up (high-pass, loudness), with system audio left untouched.
- Shorter segmentation thresholds for live, longer for batch re-transcription.
- An explicit flush on stop.

**Where we differ (important):**

- **We never mix the two channels for transcription.** Meetily sums mic and system audio into one stream, which throws away _who is speaking_. Our ratings depend on attribution, so the **mic channel = interviewer** and the **system channel = candidate** stay separate end to end: separate live STT sessions and separate recorded tracks.
- **Echo handling:** they have no echo cancellation, so speaker sound picked up by the mic can be transcribed twice. We enable echo cancellation on the mic, recommend headphones in the audio check, and **drop near-duplicate mic segments** that match a system-channel segment at the same time (a cheap similarity check).
- **Clock drift:** they don't correct it. For hour-long interviews we re-align the two tracks against the shared clock during batch re-transcription.

## 7. Crash-safe capture lifecycle (anarlog)

**Their idea:**

- Each capture has a persisted lifecycle record (Capturing → Finalizing, plus Recovered).
- **Disk is the source of truth:** everything needed to resume is written before it's needed.
- Audio chunks are deleted **only after their transcript is durably stored**, then retention rules apply.
- Background bookkeeping **never blocks recording**.
- The native recorder's clock is authoritative for start/stop/duration.
- After the stop, the system picks a finalization path: _live transcript complete → enhance_ vs _gaps or weak speaker separation → batch repair, then enhance_.
- Failures are surfaced to the user.

**How we apply it:** the desktop **session lifecycle** (spec FR-505–FR-507, FR-516) becomes a persisted state machine:

`preparing → consented → capturing ⇄ paused → stopping → uploading → synced` (plus `recovering` and `failed`).

- **A local lifecycle record** (SQLite or a JSON journal in the app's data folder) is written on every transition.
- **Recording chunks are encrypted at rest** and deleted only after the server confirms upload with a checksum.
- **The server's finalization picks a path:** live transcript complete and channels clean → analysis directly; gaps, reconnects or in-person mode → batch re-transcription first.
- **Timing comes from the capture clock**, not the UI.

## 8. Gap-based recovery (anarlog)

**Their idea:**

- **Track gaps** (time spans with no committed transcript) caused by disconnects, failed writes or storage errors, in a ledger that survives restarts.
- A periodic repair pass **re-transcribes only the overlapping parts of chunks**, skipping very recent audio that live transcription may still finish.
- A chunk counts as done only after its text is committed.
- A revision counter discards stale repairs; failures back off.
- On stop, report whether anything is unresolved.

**How we apply it:**

- The desktop app keeps a **gap ledger** per session.
- **During the interview:** live suggestions pause during a gap (a "live suggestions paused" banner) but recording continues.
- **After the stop:** the worker's batch re-transcription fills every gap, so the final transcript has no holes even if the live one did.
- **The session record lists any unresolved gaps**, and the dashboard shows them ("2 min of live transcript missing, recovered from recording").

---

## Patterns we deliberately did not adopt

- **An LLM triage/supervisor choosing workflows:** our flows are known; routing in code is cheaper, faster and testable.
- **Agents chaining actions without confirmation:** fine for airline demos; in hiring, every outcome a person relies on is a draft until a human approves it.
- **A guardrail that lets output through when the check fails:** we fail closed.
- **Mixing audio channels:** it destroys speaker attribution.

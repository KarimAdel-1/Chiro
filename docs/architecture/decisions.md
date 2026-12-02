# Architecture Decision Records

Status key: **Accepted** · **Deferred** (good idea, not now) · **Rejected**.
Date of all entries: 9 November 2026 unless noted. Licences and repo health were checked on GitHub the same day.

---

## ADR-001 — TypeScript everywhere · Accepted

**Decision:** web app, API, realtime service, worker, AI engine and desktop app are all TypeScript (Node.js 24).
**Why:** one language and one set of Zod schemas from database to desktop UI; the foundation (database, RLS, tests) already exists in TypeScript; LangGraph.js, the OpenAI SDK and Electron are first-class in TypeScript.
**Rejected alternative:** a Python/FastAPI AI service. It adds a second runtime, cross-language contracts and duplicated validation. Its only real benefit (the more mature Python LangGraph) doesn't outweigh that.

## ADR-002 — Self-hosted on a Windows server with Docker · Accepted

**Decision:** production runs on a dedicated Windows PC using **Docker Desktop with the WSL2 backend**. Every service is a container. Public access goes through **Cloudflare Tunnel** (`cloudflared`, Apache-2.0): HTTPS, no open inbound ports, no exposed home IP.
**Operations:** BitLocker on all disks; nightly `pg_dump` + storage backup to an off-site location (with a restore test); Windows Update active hours outside interview times; containers set to `restart: unless-stopped`; the host firewall allows only the tunnel.
**Why:** containers give the same environment in development, on the server and in any future cloud. Moving later is a redeploy, not a rewrite.
**Note:** check that Docker Desktop's licence terms (free for small businesses) apply to you. For paying customers' candidate data, plan a move to managed cloud infrastructure; nothing in the design ties us to this PC.

## ADR-003 — PostgreSQL 17 + pgvector, with RLS · Accepted

**Decision:** one PostgreSQL database for relational data, vectors (pgvector), job queue (ADR-004) and LangGraph checkpoints. Tenant isolation: API checks + workspace-scoped repositories + row-level security (already built in Phase 0).
**Why:** fewer moving parts. RLS covers embeddings and agent state as well, so tenant isolation never depends on a second datastore.
**Deferred:** a dedicated vector database (Qdrant). Revisit only if measured retrieval load requires it.

## ADR-004 — Background jobs: pg-boss · Accepted

**Decision:** `pg-boss` (MIT, ~4.1k stars, active) for queues, retries with backoff, scheduling, dead-letter queues and concurrency limits.
**Why:** jobs live in PostgreSQL, so a job can be enqueued **in the same transaction** as the data it acts on (no lost or phantom jobs), and no Redis is needed.
**Rejected:** Celery (Python, and no official Windows support); BullMQ (needs Redis just for queues); Temporal (powerful but heavy; LangGraph checkpoints already give us resumable workflows).

## ADR-005 — Authentication: Better Auth · Accepted

**Decision:** `better-auth` (MIT, ~30.7k stars, active), running in our own PostgreSQL.
**Why:** no third-party identity store for candidate-adjacent data. Email/password, OAuth, 2FA, passkeys and session management are built in, so we don't write our own crypto. It sits behind our `AuthService` interface. The desktop app signs in through a browser-based flow.

## ADR-006 — LLM provider: OpenAI, behind our own AI gateway · Accepted

**Decision:** OpenAI (official `openai` SDK, Apache-2.0) for chat models, embeddings and speech-to-text. Every model call goes through **our AI gateway** (`packages/ai`). The gateway:

- **routes by task tier** to the model configured in env: `fast` (live copilot), `balanced` (extraction, planning), `advanced` (assessment, critic), `small` (classification, tagging), `embedding`;
- **enforces token and cost budgets** per agent, workflow run and workspace _before_ calling;
- **records every call** in an `llm_usage` ledger (workspace, workflow run, agent, prompt version, model, tokens, cost, latency);
- **retries** only errors that can recover, with backoff, and supports a fallback model or provider;
- **validates structured output** with Zod, with one constrained repair attempt.
  **Why:** budgets and cost attribution are product features (per-tenant limits, the AI Ops dashboard), so they belong in our database, not only in an external tool.
  **Deferred:** LiteLLM proxy. With one provider our gateway is enough. LiteLLM speaks the OpenAI API format, so it can slot in later as a provider without code changes.

## ADR-007 — Orchestration: LangGraph.js, configuration-driven agents · Accepted

**Decision:** `@langchain/langgraph` (MIT) for workflows, with the PostgreSQL checkpointer for durable, resumable runs and human-approval interrupts. LangChain.js only where it adds value (e.g. text splitters); no LangChain abstractions in business logic.
**Rules:**

- **Agent registry:** every agent is versioned config (prompt ID + version, model tier, allowed tools, input/output schemas, max iterations, token budget, timeout, retries, permissions).
- **Routing in code:** our workflows are known, so code decides the path. LLM agents do only the judgement steps. No LLM "supervisor" choosing workflows.
- **Plain code wherever possible:** permission checks, quote/segment validation, scoring arithmetic and JSON formatting are code, not LLM calls.
- **Structured messages between agents:** typed state, never free-form paragraphs.
- **Least privilege:** agents get only the tools and data they need. Tools enforce tenant scope themselves; an agent is never trusted to enforce permissions.
- **Framework independence:** domain logic lives in plain modules; LangGraph only wires them together, so it could be swapped.

## ADR-008 — RAG: pgvector + hybrid search · Accepted

**Decision:** chunks and embeddings in PostgreSQL (`workspace_id` + RLS). Retrieval = vector similarity + PostgreSQL full-text search, merged with reciprocal-rank fusion; metadata filters (role, client, document type); every chunk keeps a source reference for citation.
**Used for:** workspace question bank, rubric library, client knowledge (job descriptions, tech stacks, interview guidelines), later cross-candidate search.
**Not used for:** a single CV or a single transcript. They fit in context, and chunking would weaken exact-quote evidence.
**Deferred:** a separate re-ranking model; Unstructured/OCR for scanned documents.

## ADR-009 — Speech-to-text: OpenAI realtime transcription, direct from the desktop app · Accepted

**Decision:**

- The desktop app streams audio **directly to OpenAI realtime transcription** using a **short-lived client token** minted by our API. The API mints one only for an authenticated interviewer, on an assigned interview, after the consent gate.
- Video calls open **two sessions** (mic = interviewer, system audio = candidate), so speaker labels come for free.
- The app sends transcript segments to `apps/realtime` over WSS, where the copilot graph runs.
- After the interview, the worker **re-transcribes the uploaded recording** with a speaker-labelling batch model. That transcript is the source of truth for the report.
  **Why:** no audio passes through our server (important for a self-hosted PC's upload bandwidth), one fewer hop of latency, and no long-lived provider key on the client.
  **Risk:** speaker labels while streaming in person aren't confirmed for OpenAI. Mitigation: the one-click "this is the candidate" confirmation; the `StreamingSttProvider` adapter allows Deepgram/AssemblyAI if the spike shows it's needed.

## ADR-010 — Observability: Langfuse (self-hosted) + OpenTelemetry · Accepted

**Decision:**

- **Langfuse** self-hosted in Docker for LLM traces, prompt and version tracking, evaluation scores, and token/cost views. Only the MIT-licensed core; we don't enable `ee/` features.
- **OpenTelemetry** (Apache-2.0) for distributed traces across web, realtime and worker.
- **pino** (MIT) for structured logs with redaction.
- **Sentry SDK** (MIT) for errors, optional via env.
  **Why self-hosted:** traces contain candidate content, so they stay on our infrastructure.
  **Note:** budget _enforcement_ uses our own `llm_usage` ledger (ADR-006), never the observability tool.

## ADR-011 — Object storage: SeaweedFS (S3 API) · Accepted

**Decision:** SeaweedFS (Apache-2.0, ~36k stars, active), accessed only through our `packages/storage` S3 client with short-lived signed URLs. In the cloud, the same code points at S3 or R2.
**Rejected:** MinIO. Its GitHub repository is archived (checked 9 Nov 2026), and it's AGPL-3.0.

## ADR-012 — Desktop app: Electron · Accepted

**Decision:** Electron (MIT) + React + TypeScript, Windows first. Reuses `packages/ui`, `packages/validation`, `packages/shared`.

## ADR-013 — Prompt caching instead of semantic answer caching · Accepted

**Decision:** rely on OpenAI's automatic prompt caching (stable prefix first: system → agent instructions → rubric → CV → plan → growing transcript), plus caches keyed on content (CV parse by file checksum, embeddings by chunk hash).
**Rejected:** semantic caching of LLM answers. Requests are about one specific candidate, so hits would be rare, and a cache shared across requests risks cross-tenant leakage.

## ADR-014 — Licensing policy · Accepted

- **Allowed dependency licences:** MIT, Apache-2.0, BSD-2/3-Clause, ISC, PostgreSQL, 0BSD, CC0, Unlicense.
- **Not allowed as dependencies:** AGPL, GPL (for linked code), SSPL, BUSL, Elastic License, "personal use"/commercial-restricted source licences, and any `ee/`-licensed directories.
- **Reference repositories** are read for ideas only; **never copy code**.
- **CI runs a licence check** over all production dependencies and fails on disallowed licences.
- Desktop builds ship a third-party notices file.

## ADR-015 — Deferred SaaS capabilities · Deferred

Billing and credits (Stripe), customer API keys, webhooks, feature flags, agent marketplace, A/B testing of prompts and models, LLM-generated agent configurations. **Built now:** per-workspace spend limits and usage metering, because they protect costs from day one.

## ADR-016 — Email: Resend (HTTP API) in production, file outbox in development · Accepted

**Date:** 10 November 2026.
**Decision:** transactional email (verification, password reset, invitations) goes through our `Mailer` interface (`apps/web/src/server/email`). Production uses **Resend's HTTP API** (`EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, `EMAIL_FROM` on a verified domain). Development uses a **file outbox** (`.outbox/`, viewable at `/dev/outbox`), which env validation forbids in production.
**Why:** the server is a self-hosted Windows PC (ADR-002). Home and small-office connections often block or blacklist outbound SMTP, so an HTTPS API is the reliable path. Resend needs no SDK (one `fetch`), has a free tier for early access, and handles SPF/DKIM. The outbox lets anyone run the full sign-up and invitation flow locally with no account.
**Security rules:** email content and links are never logged (template name and status only); provider error bodies aren't logged; sending is fire-and-forget so response timing doesn't reveal whether an account exists; invitation emails go out only after the transaction commits.
**Verification policy:** soft verification. People can sign in straight away, but **accepting an invitation requires a verified email**, because the invitation check relies on email ownership.
**Later:** move sending to a durable pg-boss job with retries when `apps/worker` exists (task 9.2). An SMTP adapter can be added behind the same interface if a customer needs their own mail server.

## ADR-017 — Licence exceptions: GSAP and the Geist font · Accepted

**Date:** 10 November 2026.
**GSAP** (`gsap`, ScrollTrigger) is used on the public site at the product owner's explicit request, for Lenis-driven smooth scrolling and scroll-scrubbed effects. Its licence is GSAP's "Standard no-charge licence": free for commercial use, but **not** an OSI open-source licence, and it forbids use in tools that compete with Webflow's visual animation builder. Chiro is not such a tool, so the restriction doesn't apply. Recorded as a deliberate exception to ADR-014; the CI licence check must allow-list `gsap` by name. Keep GSAP to the public site; the product UI uses Motion (MIT).
**Geist** (`geist`, SIL Open Font License 1.1) is the typeface. OFL-1.1 is permitted for **fonts only** (it's the standard licence for open fonts).

## ADR-018 — Design system and motion policy · Accepted

**Date:** 10 November 2026.
**Design system:** `designs/` is the reference (landing video + stills). One set of tokens in `apps/web/src/app/globals.css` (moved to `packages/ui/src/theme.css` in spec 06 so the desktop app uses the same ones, D30): warm off-white canvas, ink pill buttons, white secondary pills, flat cards (**no shadows**), Geist type with a measured scale (`text-display`, `text-title`), the aurora palette for colour accents. The public site is full-bleed (no frame). Shared building blocks: `SectionHeading`, `PageHero`, `FeatureGrid`, `FinalCta`, the icon set, and the motion primitives (`RevealWords`, `RevealLines`, `FadeIn`, `Stagger`, `CountUp`, `Ribbon`, `DiagonalGlow`).
**Motion policy (product owner's decision):** animations are **always on**, regardless of the operating system's "reduce motion" setting, and there is no on-site toggle. Components must not use `useReducedMotion()` or `motion-safe:`/`motion-reduce:` variants; Motion is configured with `reducedMotion="never"`. Smooth scrolling is Lenis driven by GSAP's ticker with ScrollTrigger synced.
**Accessibility trade-off (accepted by the product owner):** WCAG 2.2.2 expects a pause control for motion that loops for more than 5 seconds. Looping effects (aurora drift, ribbon breathing, marquee) are kept slow and subtle to limit the impact.
**Smooth scrolling gotcha:** Lenis 1.3+ defaults to `respectReducedMotion: true`, which silently disables smoothing when Windows "Animation effects" (or any OS reduce-motion setting) is off. We set it to `false` (`components/motion/smooth-scroll.tsx`), in the root layout, so it applies on every page. `tests/e2e/check-smooth.mjs` verifies it with reduce-motion emulated.
**Site structure (10 Nov 2026):** mega-menu navigation (Product, Solutions, Resources, Pricing) driven by `lib/nav.ts`; the header hides on scroll down and returns on scroll up. Every product module (`/product/[slug]`) and audience (`/solutions/[slug]`) has its own page, built from `lib/content/*`; hub pages (`/product`, `/solutions`, `/security`, `/pricing`, `/about`, `/contact`, `/faq`, legal) each use a distinct layout from the shared blocks in `components/marketing/page-blocks.tsx`.

## ADR-019 — Assessment agents and an explainable 0–100 candidate score · Accepted

**Date:** 10 November 2026.
**Decision:** post-interview assessment is split into specialised agents (answer evaluator, CV consistency checker, competency assessors, communication & language assessor, company policy agent, report writer, critic, fairness guard, comparison agent; catalogue in `docs/product/agents.md`). Each candidate gets a **0–100 score** computed by deterministic code from **human-confirmed** ratings and the company's competency weights, shown with its breakdown and coverage ("Insufficient evidence" below the threshold). Company hiring policy (weights, must-haves, knock-outs, languages, custom rules) is configurable and versioned.
**Why:** customers want a fast, comparable summary; a calculated, explainable score gives them one without a black-box number. Keeping the formula in code makes it auditable (bias audits such as NYC Local Law 144) and reproducible (formula, weights and policy versions stored with each score).
**Boundaries:** the interviewer and hiring team decide; nothing is auto-rejected, auto-shortlisted or highlighted as "top"; communication is assessed from content only (never accent, tone, pace or emotion); language only when the role requires it; the comparison agent cannot recommend a candidate.
**Supersedes:** the earlier rule "no single candidate score" (spec v2 §7), replaced by this explainable, human-confirmed score.

## ADR-020 — Candidate notice and consent · Accepted

**Date:** 10 November 2026.
**Decision:** candidates are always told, before capture, that the interview is recorded, transcribed and AI-assisted, and that people make the decisions. The product supplies an invitation notice line, a start-of-interview script, and a one-click confirmation in the desktop app that is logged (who, when, notice version, consent mode). Each workspace chooses **notice only** or **explicit agreement** for its jurisdictions.
**Why:** a human making the final decision does not remove the duty to inform: recording laws (all-party consent in several US states, in person too), GDPR transparency, and the EU AI Act's duty to inform people subject to AI that assists decisions about them all still apply. Human decision-making does keep the product outside GDPR Article 22 (solely automated decisions). Legal review of default wording before launch.

## ADR-021 — Licence findings from the CI check: drop sharp, accept caniuse-lite · Accepted

**Date:** 12 November 2026.
**Context:** the licence gate (`pnpm licenses:check`, ADR-014) found two production dependencies outside the allow-list, both pulled in by Next.js rather than chosen by us:

- `sharp`'s prebuilt binaries (`@img/sharp-*`) bundle **libvips** under **LGPL-3.0** (`Apache-2.0 AND LGPL-3.0-or-later`). Next.js uses sharp only for image optimization, and our only `next/image` is the logo.
- `caniuse-lite` (browser-support data, **CC-BY-4.0**), used by Next.js's build tools (browserslist) to decide how to compile CSS and JavaScript.

**Decision:**

- **sharp: removed.** `pnpm-workspace.yaml` overrides `"sharp:optional": "-"` (pnpm's current way to skip an optional dependency), and `next.config.ts` sets `images: { unoptimized: true }`, so images are served as-is. Revisit if we ever need resized photos (e.g. candidate avatars); prefer a permissively licensed option or record a new exception.
- **caniuse-lite: accepted as a named exception.** It is data, not code, used only at build time, and Next.js can't run without it. CC-BY-4.0 requires attribution only, given in `THIRD_PARTY_NOTICES.md`. The licence check allow-lists it by name.

**Why not allow LGPL or CC-BY in general:** ADR-014's list stays strict; exceptions are by package name, each with a reason, so a new dependency with these licences still fails CI.

## ADR-022 — pgvector where it's installed; vector tests required in CI · Accepted

**Date:** 14 November 2026.
**Context:** the RAG tables (spec 02) need `vector(1536)` columns. Dev (docker `pgvector/pgvector:pg17` on 5433), CI and production have pgvector 0.8.7. The no-Docker test harness (`embedded-postgres`, PostgreSQL 18 binaries) has no pgvector and can't load it. pgvector isn't a trusted extension, so `app_migrator` can't create it.
**Decision:**

- The superuser bootstrap (`infra/postgres/init/01-roles.sql`) runs `CREATE EXTENSION IF NOT EXISTS vector` when the extension is available.
- Migration `0009` adds `kb_chunks.embedding`, `embedding_cache.embedding` and the HNSW index **only if** the extension is installed, and raises a notice otherwise. The rest of the AI schema (runs, ledger, limits, checkpoints, documents, chunks with full-text search) is the same everywhere.
- Vector-dependent integration tests skip when the columns are missing. `REQUIRE_VECTOR=1` (set in CI, like `REQUIRE_STORAGE`) makes them fail instead, so CI can't go green without exercising them.
- RAG code checks for the column at startup and fails with a clear error rather than at query time.

**Why not the alternatives:** requiring Docker for every local integration run would drop the no-Docker setup that spec 01 chose. Storing vectors as `real[]` without an index would test a different query path from production.
**Consequence:** a database migrated before pgvector was installed has no embedding columns. Run `pnpm db:bootstrap` (it installs the extension) before migrating a new server. The dev database was bootstrapped again for this reason on 14 Nov.
**Also decided here:** `embedding_cache` is per workspace with RLS rather than shared, as the first design had it. Embeddings are derived from tenant text, so they follow the workspace's isolation and deletion.

## ADR-023 — Traces carry metadata only; Langfuse over OTLP · Accepted

**Date:** 14 November 2026.
**Context:** ADR-010 chose self-hosted Langfuse + OpenTelemetry, and the spec 02 design allowed prompt and response content on `llm.call` spans when Langfuse is configured.
**Decision:**

- Spans carry only an allow-list of attributes (IDs, tiers, models, token counts, cost, latency, status, error codes, safety counts). The list is a TypeScript type, so other attributes don't compile, and a test checks that no content reaches any exported span. **No prompt or response content is exported**, Langfuse included.
- Langfuse receives spans over plain OTLP/HTTP at `<LANGFUSE_BASE_URL>/api/public/otel/v1/traces` with Basic auth from the project keys ([Langfuse OpenTelemetry docs](https://langfuse.com/integrations/native/opentelemetry)). We don't add the Langfuse SDK; the same exporter works for any OTLP collector (`OTEL_EXPORTER_OTLP_ENDPOINT`). With neither set, nothing is registered.
- Packages: `@opentelemetry/sdk-trace` 3.1.1 (it replaces `sdk-trace-base`, whose latest release peers on an older `@opentelemetry/api`), `exporter-trace-otlp-http` 0.301.2, `resources` 3.1.1, `context-async-hooks` 3.1.1; all Apache-2.0, all passed the licence gate.

**Why:** content in traces would be one more place where CV and transcript text is stored, with its own retention and deletion problem (candidate deletion must cascade, spec §10). Debugging needs IDs, which lead back to the content in the database under RLS. Revisit only with a retention-aware content sink.

## ADR-024 — OCR fallback for CVs through a vision model · Accepted

**Date:** 15 November 2026.
**Context:** CV text comes from pdf.js (PDF) and the DOCX reader. Scanned or photographed CVs have no text layer and fail with `no_text`; some PDFs have a text layer that comes out garbled (fonts without a character map) or in the wrong order (two-column layouts). The owner wants CV reading to be reliable ("it will not fail").
**Decision:**

- After normal extraction, a **quality check in code** decides whether the text is usable: enough characters for the page count, mostly letters and digits, recognisable words. If not, the worker runs the **OCR fallback**.
- OCR renders each page to an image in the worker and sends it to a vision-capable model **through the AI gateway** (new tier `vision`, configured by env like the others), with the Responses API `input_image` content item. The model returns the page's text in reading order; the output is validated, and spans point into the OCR text, which is stored as the document's text like extracted text.
- Budget-capped per document and per workspace; counted in the `llm_usage` ledger; the prompt says the page is data, never instructions (prompt injection in an image).
- Only files that fail the quality check are sent. If OCR also fails, the CV shows "Couldn't read the file" with the reason, as today.
  **Why:** a vision model reads scans, photos and odd layouts well, and it fits the gateway, budgets and ledger we already have. Local Tesseract (Apache-2.0) was the alternative: no data leaves the server, but it needs a native binary in the Docker image and handles photos and columns worse.
  **Consequences:** page images of some CVs go to OpenAI under the same no-training, no-retention terms as the text (spec §10). The CV test set gains real-world formats (two-column, Canva-style, scanned, photographed), all synthetic.

## ADR-025 — Practice interviews with a voice simulated candidate · Accepted

**Date:** 15 November 2026.
**Context:** judges get a web link and test logins, and many won't install the Windows desktop app, so they would never see the live copilot. The owner also wants inexperienced interviewers to be able to rehearse. Decision: a real product feature, practice interviews, which is also the judges' demo (spec M17).
**Decision:**

- Runs **in the browser** (web app), no install. The interviewer speaks; speech-to-text uses the same realtime transcription and short-lived token path as the desktop app (ADR-009). The simulated candidate's answers come from a `simulated-candidate` agent through the gateway and are spoken with text-to-speech (`client.audio.speech.create`, model and voice from env), streamed back to the browser.
- The transcript goes through the **same copilot engine** (a `TranscriptSource` for practice), so suggestions, coverage, key points, term explanations and contradictions behave as in a real interview; afterwards the same assessment agents draft the review.
- Personas and their CVs are **fictional and synthetic**, labelled "Simulated candidate" everywhere. A real candidate's CV can't be used as a persona.
- Practice data lives apart from hiring data (own tables or a `practice` flag enforced in queries), never appears in pipelines, lists, comparisons, scores or fairness reports, and is deleted after 7 days by default.
- Per-session and per-workspace daily spend caps, a session time limit; voice failure falls back to text, model failure to a scripted persona.
  **Why:** the most convincing demo is a judge in the interviewer's seat. As a feature it trains interviewers without risking a real candidate. It doesn't break "no AI interviewer": the AI plays the candidate and never interviews real people.
  **Consequences:** text-to-speech and transcription costs per practice minute; more moving parts on judging day, mitigated by the caps and fallbacks.

## ADR-026 — Agents draft everything; people confirm the ratings that count · Accepted

**Date:** 15 November 2026.
**Context:** the owner asked whether agents should produce the final score and ranking, so that interviewers without deep technical knowledge can rely on them. Discussed and settled: keep human confirmation, and make it easier.
**Decision:**

- Agents draft every verdict, rating and the draft score, from all available sources (rubric, requirements, CV, transcript, question bank, company policy). The interviewer confirms: accept, or change with a reason.
- The score the hiring team sees is computed in code from **confirmed** ratings (agents.md §3). Chiro doesn't rank candidates or name a preferred one; users may sort.
- To keep confirmation quick but real: each rating shows its quotes and the rubric anchor it matched; "Accept all" is available once every rating has been opened at least once, and opens are recorded (FR-611). "What a good answer includes" and term explanations help interviewers judge answers outside their own expertise (FR-407, FR-522, FR-523).
  **Why:** EU AI Act (AI in hiring is high-risk and requires human oversight), GDPR Article 22 (decisions based solely on automated processing) and bias-audit rules such as NYC Local Law 144; an LLM-produced number isn't reproducible; and human-confirmed, explainable scoring is the product's main trust message.

## ADR-027 — Spec 03 revision: assessment per session, decisions made by the implementer · Accepted

**Date:** 18 November 2026.
**Context:** spec 03 was written before specs 04–06 existed. Its data model keyed everything to the application and left open how questions are found, who reviews, which score shows when there are several rounds, and how practice gets its review (ADR-025 promised one). The owner's standing instruction is to choose the best option, record it and continue.
**Decision:** spec 03 revision 2 records D1–D15 in its requirements. The main ones: one assessment per finished session (so practice sessions get the same review with a draft score only); questions paired from the transcript in code, with key points from the question bank, the plan or the live suggestion; one workspace policy plus role policies, versioned; reviewers are the assigned interviewers, recruiters and owners, and hiring managers see only approved reports and confirmed scores; candidate lists show the confirmed score of the latest assessment (combining rounds is P1); notice and consent stay in spec 06.
**Why:** it reuses what exists (transcripts, plan key points, clashes, consent) instead of a parallel model, and makes the judges' practice demo end in a real review.
**Consequences:** each decision can be changed by the owner; a change is applied to the three spec documents before the affected code.

## ADR-028 — lightningcss (MPL-2.0) as a transitive dependency · Accepted

**Date:** 18 November 2026.
**Context:** the licence gate (ADR-014) started failing: `better-auth` declares `vitest` as a regular dependency, and `vitest → vite → lightningcss` (and its platform binary, such as `lightningcss-win32-x64-msvc`) is MPL-2.0. Our code never imports it, and it's absent from the desktop installer and the web bundles.
**Decision:** allow `lightningcss` and its platform packages by name in `infra/ci/check-licenses.mjs`, unmodified. MPL-2.0 is file-level copyleft: using and redistributing unmodified files is fine, and the source is public on npm. The Windows, Linux and macOS binaries are listed by name; another platform needs adding.
**Why:** dropping or weakening the gate would hide future problems; this is a narrow, named exception.
**Consequences:** if we ever modify lightningcss files, those files' source must be published under MPL-2.0. Revisit if better-auth stops depending on vitest.

## ADR-029 — Interview languages: the AI writes in the role's language · Accepted

**Date:** 19 November 2026.
**Context:** the owner asked for languages other than English. CVs were already read in any language (spec 04), but every AI-written text (plan questions, live suggestions, the practice candidate, verdicts, the report) came back in English, and the PDF had no Arabic letters.
**Decision:**

- Each role has an **interview language** (`job_roles.interview_language`): English, Arabic, Spanish, French, German, Portuguese, Italian or Dutch; English by default. It's set in the role form.
- For a non-English role, the prompt registry adds one fixed sentence after a prompt's input: write every text in that language, copy quotes exactly in their original language, keep IDs and fixed values as specified. Templates don't change, so their versions, evals and the cached instruction prefix stay the same; the rendered hash covers the sentence. Every workflow passes the role's language (interview prep, the live copilot and practice candidate, the assessment and report, comparison, rubric drafting, practice personas). The live copilot's fixed must-have question has a template per language.
- The app's screens stay in English. AI text is shown with `dir="auto"`, so Arabic reads right to left. The report PDF falls back to IBM Plex Sans Arabic (OFL) for Arabic letters and lays out Arabic paragraphs right to left.
- Safety: the blocklist is English wording; the classifier is the guard for other languages. The safety suites gained Spanish, French, Arabic and German cases.

**Update (26 Nov 2026, the owner: "work based on the speaking language"):** the role's language is now the default, not the rule. Transcription detects the spoken language itself (no hint); the live copilot follows the language of the latest part of the conversation, the practice candidate answers in the language the interviewer speaks, and the review and report follow what the candidate spoke (a small detector in `@ii/shared`: Arabic by script, the Latin-script languages by common words; the role's setting when there's too little to tell). Before anyone speaks (the interview plan), the role's language applies. The classifier prompts (`safety.classify` v3, `safety.classify_live` v2) no longer say the word filter already removed protected wording; live runs pass every case, the Spanish, French, Arabic and German ones included.
**Why:** one setting per role matches how teams hire (a role is interviewed in one language), and a run parameter keeps prompt versioning and evals intact.
**Consequences:** another language needs its code in the list, a fallback-question template, and safety eval cases. Noto Sans Arabic was tried first: the PDF engine dropped its separate dot marks, so IBM Plex Sans Arabic is used.

## ADR-030 — The AI's ratings count as the score straight away · Accepted

**Context:** spec 03 made every AI rating a proposal: the interviewer opened and confirmed each one, the confirmed score stayed empty until then, and the report could be approved only after every rating was confirmed. The owner (29 Nov 2026): "for simplicity I want the AI to give the scores".
**Decision:** when the analysis is stored, each rating's confirmed level is the AI's level (`confirmed_by` empty means the AI), and the confirmed score is written at once, equal to the draft. The candidate lists, comparisons and the review show it immediately. A person can still change any rating (a reason is required) and override any answer verdict; the score is recomputed. Approving the report stays one click by a person, and approval still freezes it.
**Why:** fewer steps for a demo and for small teams; the evidence (quotes, rubric anchor) and the change history are unchanged.
**Consequences:** "accept all" has nothing left to fill. The fairness rules still hold: no protected traits, no ranking, no hire-or-reject wording, and a person approves the report. The review screen says the ratings come from the AI.

## ADR-031 — In person: the AI tells who's speaking · Accepted

**Context:** one microphone in the room records both people. Speaker diarisation from the speech provider wasn't available to this organisation (D36), so the interviewer had to press I or C at every change of speaker, and until they did the lines showed "Speaker?" and the copilot waited. That doesn't survive a real interview, and it can't work on recordings.
**Decision:** in person, a line without a speaker is labelled by a small, fast model (`copilot.speaker` v1) from the last six lines: who asks, explains, gives hints or feedback (the interviewer), and who answers or describes their own experience (the candidate). Lines are handled in order, so turns stay correct. The label is stored as the AI's (not a person's edit). "Unsure" or a failed call leaves the line unlabelled, as before. The interviewer can still press I or C (and Auto, U, to go back), or fix any line.
**Consequences:** one small model call per in-person line (well under a cent per interview). Video calls are unchanged: the channels tell the speakers apart.

## ADR-032 — The final transcript comes from the recording · Accepted

**Date:** 29 November 2026.
**Context:** the owner watched the live transcript of a real Arabic interview (Egyptian Arabic with English terms, in person) and found it poor, while a general-purpose transcription tool's transcript of the same recording was "perfect". Live transcription works on half-second turns as they arrive, so it has no context: fillers came out in unrelated languages (Vietnamese, Japanese, Hindi), English terms in Arabic sentences were garbled, nothing was punctuated, and many lines had no speaker. A probe on two minutes of the recording: `gpt-transcribe` on the whole piece was word for word; `gpt-4o-transcribe` lost punctuation; `gpt-4o-transcribe-diarize` (the only model with speaker labels) wrote the English terms in Arabic letters. `gpt-transcribe` gives neither timestamps nor speakers.
**Decision:**

- After an interview with a recording, the worker job `transcript.final` decodes it (ffmpeg, 16 kHz mono), cuts it into pieces of 20 to 45 seconds at pauses, and transcribes each with `STT_MODEL_BATCH` (`gpt-transcribe`): the languages heard (most heard first; listed after English, Arabic was sometimes translated) and the role's tool names as hints.
- Who spoke: on a video call, by channel. In person, the `transcript.turns` agent (prompt v1) reads the pieces in order with the previous turns and the live labels as hints, and returns turns. Only its cut points are used: they are mapped back onto the transcribed text (anchored on the next turn's first word or a sentence end), so no word is added, dropped or "corrected". A split that doesn't hold falls back to the live label covering most of the piece; a piece that fails, or comes back as the keyword list (near silence), keeps its live lines.
- The rows are stored with `source = 'recording'`; when a session has them, they are its transcript (playback, review, analysis). The live rows stay, since suggestions and notes point at them; only recording rows can be deleted (a restrictive policy), for a rerun. Then the analysis starts, in every case.
- Live transcription also gets hints now: the languages (the role's, English, and the language heard so far, once there is one) and the role's tool names, and far-field noise reduction in person.

**Why:** what's scored and reported must be what was said. A second pass over the recording costs about a cent a minute (about 19 cents for the 18-minute interview, speaker split included) and changes nothing during the interview.
**Consequences:** the worker needs ffmpeg (in the image). Without `STT_MODEL_BATCH`, or without a recording, the live transcript is used as before. The live transcript stays as it is during the interview; the improvement shows after it.

## ADR-033 — Answers are judged with the interviewer's help in view · Accepted

**Date:** 29 November 2026.
**Context:** each interviewer run followed by a candidate run was one "question" (D2). A hint, an explanation, the interviewer saying the right answer, or "anything else?" became a question of its own, and a candidate who reached the answer only after help was judged as if they had known it.
**Decision:** the `assessment.exchanges` agent (prompt v1) groups the numbered transcript lines into exchanges: a question and everything until the next question (answers, hints, rephrasing, explanations); small talk, logistics and closing are left out. Only line ranges come back, checked in code (ordered, no overlap, inside the transcript), with the old pairing as the fallback. The evaluator (`assessment.answers` v2) sees each whole exchange and returns `guidance` (none, light, substantial) and what the interviewer supplied. It credits only what the candidate said on their own; a correct answer after substantial guidance becomes partially correct (enforced in code too), and repeating the interviewer earns nothing. The competency assessor (`assessment.competency` v2) treats evidence given after help as weak. The review shows "With a hint" or "Guided" and what the interviewer supplied; people can still change any verdict.
**Consequences:** one more model call per analysis. Answer evaluations made before this have no guidance (null).

## D37 — AI text for Arabic interviews is in English · Accepted

**Date:** 29 November 2026 (the owner: "the suggested questions for Arabic should be English").
**Decision:** the language the AI writes in for the interviewer (live suggestions, the analysis and report) follows the speaking language (ADR-029), except Arabic, which gets English (`aiWritingLanguage` in `@ii/shared`). Arabic tech and HR interviews are code-switched, and interviewers read English suggestions faster. Quotes stay in the language spoken. The practice candidate still speaks the role's language.

## ADR-034 — Ask Copilot answers from the workspace's data · Accepted

**Date:** 29 November 2026.
**Context:** the assistant page was a preview with canned answers. The owner asked for a real recruiting agent: finding candidates in natural language, comparing them, pipeline insights, and actions with confirmation.
**Decision:**

- The `assistant.chat` agent (prompt v1, balanced tier, up to 6 tool turns) runs as a short live run per question (`assistant.chat`, $0.25 cap, the workspace's AI limits and the usage ledger apply), on the web app's `POST /api/v1/workspaces/{id}/assistant`. The AI code is loaded only by that route (`@ii/ai/assistant`); the prompts are read from the repository the app ships with.
- Tools, all read-only and permissioned: `find_candidates` (name or role, role, stage, CV skills, confirmed score), `candidate_details` (CV profile, applications, scores, report summaries), `pipeline_overview` (stages with counts, roles). They're bound to what the asker may see: the roles a hiring manager is assigned to, and the reports their role may read (approved only for hiring managers).
- It never ranks or recommends anyone: a comparison is the evidence side by side, and "who is best" is answered that way. Protected traits are never used or searched.
- Actions: when asked to move someone, it returns a `move_stage` proposal. The route keeps it only for people allowed to move candidates, for an application they can see and a real stage. The person confirms in the chat, and the normal move API runs with its checks. Candidate links are kept only for candidates the asker can open.

**Why:** grounded answers with the product's existing guardrails (permissions, budgets, ledger, untrusted-data wrapping), no new infrastructure.
**Consequences:** a question costs well under a cent (measured: $0.002–0.007) and takes 5–15 s. Conversations aren't stored on the server; recent questions are remembered in the browser only. External sourcing (LinkedIn and others) is not done; see `docs/architecture/research-2026-11-29.md`.

## D38 — Candidates: list and board; roles: essentials first · Accepted

**Date:** 29 November 2026.
**Decision:** the candidates page has a List and a Board view (`?view=board`). The board has one column per stage and a card per application, dragged with `@dnd-kit/core` (MIT; mouse, touch and keyboard). A move is shown at once, sent to the same API as the "Move stage" dialog, and undone if refused. The role form asks for the title, job description and interview language; team, level, location, salary, status (now "open" by default) and hiring managers are under "More details". A new role with a job description starts its AI scorecard draft straight away.

## D39 — Reports aren't held back for approval · Accepted

**Date:** 29 November 2026 (the owner: evaluate interviews and produce reports automatically, without mandatory approval).
**Decision:** the AI's report is there for everyone with access as soon as the analysis is stored, hiring managers included. The reports list, the review page and the PDF show it marked "AI report · not reviewed yet" until a person approves it. Approving stays one optional click that signs the report off and freezes it. People can still change verdicts and ratings (ADR-030) and edit the report.

## ADR-035 — Fewer tokens for the same answers · Accepted

**Date:** 29 November 2026 (the owner: token use is too high; optimise it).
**Context:**

- A day of real-recording tests cost about $3.50 in AI calls, roughly $0.40–0.50 per interview.
- Almost no input was served from the provider's prompt cache. A probe showed why: OpenAI's newer models put one implicit cache point at the very end of a prompt, which always differs (the latest turn, the question), so every call wrote a fresh cache entry and nothing was reused. With an explicit cache point after the stable part, the second and third identical-prefix calls read 1,311 of 1,328 input tokens from cache, at 5% of the input price.

**Decision:**

1. **Prompt caching.**
   - Every request sends the instructions as the first input item with a cache point, and an optional second cache point after the stable start of the input (`prompt_cache_options.mode: explicit`).
   - The prompt key is the agent's ID.
   - The renderer reports where the stable part ends (`cacheBefore`): before the conversation for the live copilot (suggestions, coverage, claims), and before the answer review for the merged competency call, whose transcript now leads the input.
   - Prompt text and hashes don't change, so versions and evals stay valid.
2. **Cheaper models where quality allows.** The report checker, the communication rating and the speaker split move from the advanced to the balanced tier. Answer verdicts and competency ratings stay on the advanced tier.
3. **One call for all competencies** (`assessment.competencies` v1): the transcript is read once instead of once per competency, with the same rules as `assessment.competency` v2. Communication and required languages keep their own assessors, and every rating still needs quotes found in the candidate's lines.
4. **Reasoning effort.** `LLM_REASONING_BALANCED=low` and `LLM_REASONING_ADVANCED=medium` (configuration).
5. **Only what a step needs.** CV consistency and the policy check read only the candidate's lines. That's about half the input, and they can't credit what the interviewer said.
6. **Rewrites only when needed.** Already the case: the report is rewritten once only when its check fails.
7. **Speaker split on the balanced tier** (with item 2). The exchange grouping was already there.
8. **Background jobs on the flex tier.** With `LLM_BACKGROUND_SERVICE_TIER=flex`, the worker's calls use OpenAI's cheaper, slower flex tier, and the last attempt always uses the standard tier, so a busy flex queue never fails a job. Live calls (copilot, Ask Copilot) never use flex. The usage ledger still records standard prices, so budgets err on the safe side.

**Consequences:** cost and quality are checked on the owner's Arabic interview after the change (see the dev log). CI keeps the fake AI mode; quality runs use real models.

## D40 — No desktop download link in the app · Accepted

**Date:** 29 November 2026 (the owner: the desktop app is on GitHub only, so nobody can download it from the site and spend the AI allowance).
**Decision:** the web app shows whether the desktop app is signed in and offers "Open Chiro" (`chiro://open`), but no download link. `DESKTOP_DOWNLOAD_URL` is gone. The installer is published on GitHub releases and the owner shares it. The landing page mentions the desktop app as a feature only.

## ADR-036 — Live words as soon as they're heard · Accepted

**Date:** 30 November 2026 (the owner: the live transcript lags the speaker; it should feel like dictation).
**Context:**

- `gpt-live-transcribe` streams words while the person speaks, and its `delay` setting (`minimal`, `low`, `medium`, `high`, `xhigh`) trades how soon words appear against how much audio the model hears first. Chiro never set it.
- Measured on 30 Nov 2026: the same 7.5 s answer streamed in real time in 100 ms slices, as the desktop app sends it.

| `delay`          | first word after speech starts | last live word after speech ends | final after commit |
| ---------------- | ------------------------------ | -------------------------------- | ------------------ |
| provider default | 1,231 ms                       | 797 ms                           | 648 ms             |
| `low`            | 1,010 ms                       | 619 ms                           | 662 ms             |
| `minimal`        | 500 ms                         | 167 ms                           | 504 ms             |

The text was identical across the three settings.

**Decision:** live transcription tokens carry `delay: "minimal"` by default; `STT_REALTIME_DELAY` can set another level without a code change. The final line after each pause is unchanged: the report and the evidence quotes keep its text and timestamps.
**Consequences:** live words trail the speaker by about half a second. The desktop app also waits (at most 4 s) for the provider's socket to open before it starts capturing: in a filmed session the audio sent during the handshake queued up and went out in one burst, and the live words then trailed by about 1.5 s for the whole interview. If a harder recording (accents, crosstalk, a far microphone) shows more errors at `minimal`, `low` is the next setting to try.

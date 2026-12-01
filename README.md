<div align="center">

<img src="apps/web/src/assets/chiro-mark.png" alt="Chiro" width="88" />

# Chiro

**The interview copilot for fair, evidence-based hiring.**

Chiro prepares every interview from the CV and the role, suggests the next best question while you talk, and turns the conversation into an evidence-backed scorecard. People make every decision.

[![License: MIT](https://img.shields.io/badge/license-MIT-0d0d10.svg)](LICENSE)
![Kiroween 2026](https://img.shields.io/badge/Kiroween%202026-Frankenstein-9a86ff.svg)
[![Built with Kiro](https://img.shields.io/badge/built%20with-Kiro-ff5fae.svg)](https://kiro.dev)
![Node 24](https://img.shields.io/badge/node-24-0d0d10.svg)

[Product spec](docs/product/spec.md) · [Architecture decisions](docs/architecture/decisions.md) · [Kiro specs](.kiro/specs/) · [Kiro dev log](docs/kiro/dev-log.md)

</div>

<br />

![Chiro dashboard](docs/media/app-dashboard.png)

## Why Chiro

Most interviews are run from memory and judged by gut feeling. Interviewers juggle notes, questions and the conversation at once. Candidates for the same role are asked different things, and hiring teams end up comparing impressions instead of evidence.

Chiro (from _Chiroptera_: bats find their way by listening) gives every interview the same structure and keeps the interviewer present:

- **Before:** it reads the CV, compares it with the role's must-haves, flags claims worth probing and writes a question plan.
- **During:** a desktop copilot listens (after the candidate is told and agrees), shows a live transcript, tracks which requirements are covered and suggests the next follow-up, citing what was just said.
- **After:** every answer gets a draft verdict with the candidate's own words as evidence, each competency a rating and the interview a 0–100 score. Missing evidence is labelled _not assessed_, never guessed.

> **AI drafts; people decide.** Chiro never rejects, shortlists, ranks or hires anyone. The AI's ratings count towards the score as soon as the analysis is ready, and the report is marked "not reviewed yet" until a person approves it. Anyone with permission can change a verdict, or a rating with a reason; the score is computed in code and shows its breakdown.

## Features

| Module                    | What it does                                                                                                             |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| **Workspaces & access**   | Multi-tenant workspaces, roles and permissions, invitations, audit log; sign-up can be closed                            |
| **Roles & candidates**    | Pipeline as a list or a drag-and-drop board, rubrics with weighted competencies, CV extraction you check (OCR for scans) |
| **Interview preparation** | Scheduling, CV-against-requirements analysis, claims to verify, a question plan with every item cited                    |
| **Desktop app**           | Electron, beside any video call or in the room: consent gate, audio check, hidden from screen sharing                    |
| **Live copilot**          | Live transcript, coverage, cited follow-up suggestions behind a safety filter, CV contradictions, term explanations      |
| **Practice interview**    | A voice or typed interview with a simulated candidate in the browser, with the same copilot beside it                    |
| **Ratings & reports**     | Final transcript from the recording, answer review, CV consistency, ratings with quotes, policy checks, score, PDF       |
| **Comparison**            | Candidates side by side on the same rubric, with an AI summary of the differences that names no winner                   |
| **Ask Copilot**           | Questions about your pipeline, answered from the workspace's own data                                                    |
| **Languages**             | The app in English, Spanish, French, Arabic and German; interviews in eight languages                                    |

Not built yet: recording selection decisions with their reasons. All screenshots show fictional data.

<table>
  <tr>
    <td width="50%"><img src="docs/media/app-live.png" alt="Desktop app: live transcript, suggested questions and coverage" /></td>
    <td width="50%"><img src="docs/media/app-report-review.png" alt="Interview review: verdicts with quotes, score and approval" /></td>
  </tr>
  <tr>
    <td><img src="docs/media/app-candidate.png" alt="Candidate profile: work experience and the CV against the role's requirements" /></td>
    <td><img src="docs/media/app-ask.png" alt="Ask Copilot answering a question about a candidate" /></td>
  </tr>
</table>

## The Frankenstein stack

Chiro is our entry in the **Frankenstein** category of Kiroween 2026: one product stitched together from parts that don't usually live together.

```mermaid
flowchart LR
  subgraph Desktop["Desktop app · Electron"]
    cap["Mic + system audio<br/>consent gate, local recording"]
  end
  subgraph Server["Self-hosted server · Docker"]
    rt["Realtime server<br/>WebSocket"]
    stt["Streaming speech-to-text"]
    ai["AI engine<br/>LangGraph multi-agent + RAG"]
    web["Next.js web app<br/>Better Auth"]
    db[("PostgreSQL + pgvector<br/>row-level security")]
    s3[("Object storage<br/>SeaweedFS")]
    jobs["Worker · pg-boss"]
  end
  cap -- audio chunks --> rt --> stt --> ai
  ai -- cited suggestions --> rt -- live --> cap
  web <--> db
  ai <--> db
  jobs <--> db
  cap -- encrypted upload --> s3
  web -- reports, ratings --> ai
```

| Layer          | Technology                                                                                            |
| -------------- | ----------------------------------------------------------------------------------------------------- |
| Web app        | Next.js 16 (App Router), React 19, Tailwind CSS 4, Motion, GSAP + Lenis (public site)                 |
| Auth & data    | Better Auth, Drizzle ORM, PostgreSQL 17 + pgvector, row-level security per workspace                  |
| AI             | OpenAI (configurable model tiers), LangGraph multi-agent workflows, hybrid retrieval, evaluation sets |
| Live           | Electron desktop app, WebSocket realtime server, streaming speech-to-text                             |
| Infrastructure | pnpm + Turborepo monorepo, Docker Compose on a Linux server with Caddy HTTPS, SeaweedFS (S3 API)      |
| Quality        | TypeScript strict, Vitest (unit + integration against a real PostgreSQL), Playwright, property tests  |

## Built with Kiro

Chiro is developed spec-first with [Kiro](https://kiro.dev). Everything Kiro works from is committed:

- **[`.kiro/specs/`](.kiro/specs/):** six specs, each with requirements, design and tasks: foundation, AI engine, assessment agents, roles and candidates, interview preparation, and the desktop app with the live copilot.
- **[`.kiro/steering/`](.kiro/steering/):** seven files (product, architecture, coding standards, AI SDK calls, safety and privacy, UI, hackathon), so sessions start with the same rules.
- **[`.kiro/hooks/`](.kiro/hooks/):** seven hooks: package tests on save, isolation tests for new or changed migrations, AI evals when a prompt changes, a secret scan before commits, a screenshot check for UI files and a dev-log entry when a task is done.
- **[`.kiro/settings/mcp.json`](.kiro/settings/mcp.json):** MCP servers for GitHub (read-only CI), Playwright, Postgres and Context7.
- **[`.kiro/crew/`](.kiro/crew/):** the Kiro Crew briefs that drafted the specs for interview preparation and the desktop app.
- **Property-based tests:** fast-check properties for the rules that must always hold (AI budgets, workspace-scoped storage keys, source and quote checks, plan merging, turn detection, the safety blocklist, the score); each spec's design lists them.
- **[`docs/kiro/dev-log.md`](docs/kiro/dev-log.md):** a dated log of what was asked, which Kiro feature was used, what came out and what we learned. It also marks work done outside Kiro.

## Getting started

### Prerequisites

- **Node.js 24** (see `.nvmrc`)
- **pnpm 12** (`corepack enable` picks the version from `package.json`)
- **PostgreSQL and object storage:** either Docker, or no Docker at all:
  - PostgreSQL: `pnpm db:local` runs an embedded server (binaries come with `pnpm install`).
  - Storage: download the SeaweedFS release for your OS from [github.com/seaweedfs/seaweedfs/releases](https://github.com/seaweedfs/seaweedfs/releases) (we use 4.53) and put `weed`/`weed.exe` in `.tools/seaweedfs/` (git-ignored). The storage integration tests use it too, and skip with a warning if it's missing.

### Run it locally

```bash
pnpm install
cp .env.example .env          # then set BETTER_AUTH_SECRET (instructions in the file)

# Services: pick one
docker compose up -d          # PostgreSQL + pgvector on 5433, SeaweedFS (S3 API) on 8333, private bucket
# or, without Docker, in two terminals:
pnpm db:local                 # embedded PostgreSQL on 5433, migrated (keeps running; Ctrl+C to stop)
pnpm storage:local            # SeaweedFS S3 API on 8333 (keeps running)
pnpm storage:init             # once: create the private bucket

pnpm db:migrate               # apply migrations (db:local already does this)
pnpm db:seed                  # demo workspaces and accounts
pnpm dev                      # web :3000, worker health :4100, realtime :4200
```

Open http://localhost:3000 for the website, then sign in and go to `/app`. PostgreSQL runs on port **5433** so it doesn't clash with a local installation on 5432.

For real AI, set `OPENAI_API_KEY` and the model names in `.env` (`LLM_MODEL_*`, `STT_MODEL_*`, and `TTS_MODEL` / `TTS_VOICE` for the practice candidate's voice).

### Try it without an API key (fake mode)

Set `AI_FAKE=1` (in `.env`, or run `pnpm dev:e2e:fake`) and every AI feature answers from a built-in fake provider: interview plans, the live copilot's suggestions with sources and key points, coverage, the clarification question when a candidate contradicts their CV, term explanations, and the practice candidate's answers. Nothing is sent to a paid provider, the answers are the same on every run, and the services refuse to start with `AI_FAKE` in production. With an `OPENAI_API_KEY` and no `AI_FAKE`, the real models are used.

### The desktop app

```bash
pnpm --filter @ii/desktop start       # builds and opens the app; in development it uses http://localhost:3000
pnpm --filter @ii/desktop build:win   # Windows installer (build:mac, on a Mac, for disk images)
```

Sign in from the app (it opens the browser), pick an interview under **Today**, run the audio check, confirm the candidate's consent and start. The app's window is hidden from screen sharing. After **End**, the recording uploads (encrypted on disk until then) and the session appears on the interview's page in the dashboard.

Health checks: `GET /api/health` and `/api/ready` on the web app, `/health` and `/ready` on the worker (`:4100`) and realtime (`:4200`). Readiness reports only check names and pass/fail. In development the first request to each page compiles it, which can take a minute on slow disks; the realtime service waits up to 30 s for the web app's session check in development (3 s in production, `REALTIME_SESSION_CHECK_TIMEOUT_MS` to override) and refuses the socket on timeout.

**Slow dev server?** `next dev` needs plenty of free memory and a fast disk. On a machine with little free RAM, or with the repo on a hard disk, close memory-heavy apps or move the repo to an SSD. Excluding the repo folder from antivirus scanning, or using a Windows Dev Drive, also helps ([Next.js guide](https://nextjs.org/docs/app/guides/local-development)).

### Demo accounts (local only)

`pnpm db:seed` creates the Northwind Recruiting and Contoso Talent workspaces with one verified account per role. It also creates `judge@chiro.demo` for evaluators; set `DEMO_EVALUATORS` (comma-separated full names) to give each person their own login and demo workspace. The local password for all of them is `demo-password-2026`; set `DEMO_PASSWORD` to change it. In production the seed runs only with `ALLOW_DEMO_SEED=1` and its own `DEMO_PASSWORD`.

| Workspace            | Owner                         | Recruiter                         | Hiring manager                         | Interviewer                         |
| -------------------- | ----------------------------- | --------------------------------- | -------------------------------------- | ----------------------------------- |
| Northwind Recruiting | `owner@northwind.example.com` | `recruiter@northwind.example.com` | `hiring-manager@northwind.example.com` | `interviewer@northwind.example.com` |
| Contoso Talent       | `owner@contoso.example.com`   | `recruiter@contoso.example.com`   | `hiring-manager@contoso.example.com`   | `interviewer@contoso.example.com`   |

### Emails in development

With `EMAIL_PROVIDER=outbox` (the default), verification, password-reset and invitation emails are saved to `apps/web/.outbox/` and listed at http://localhost:3000/dev/outbox. Production uses Resend and refuses to start without it.

### Commands

| Command                 | What it does                                                                    |
| ----------------------- | ------------------------------------------------------------------------------- |
| `pnpm dev`              | Web app, worker and realtime server in development mode                         |
| `pnpm dev:web`          | Web app only                                                                    |
| `pnpm lint`             | ESLint across all packages                                                      |
| `pnpm typecheck`        | TypeScript (strict) across all packages                                         |
| `pnpm test`             | Unit tests (including fast-check property tests)                                |
| `pnpm test:integration` | Integration tests against throwaway PostgreSQL and SeaweedFS (no Docker)        |
| `pnpm dev:e2e`          | `pnpm dev` tuned for E2E runs (Turbopack's persistent dev cache off)            |
| `pnpm test:e2e`         | Playwright smoke + keyboard tests against a running `pnpm dev:e2e`              |
| `pnpm dev:e2e:fake`     | `pnpm dev:e2e` with `AI_FAKE=1` (web, worker and realtime)                      |
| `pnpm test:e2e:fake`    | The `@fake` Playwright tests (practice interview) against `pnpm dev:e2e:fake`   |
| `pnpm licenses:check`   | Fails on production dependencies outside the licence allow-list (ADR-014)       |
| `pnpm eval --fixtures`  | AI evaluation sets against recorded answers (no paid calls)                     |
| `pnpm test:hooks`       | Tests for the secret-scan hook                                                  |
| `pnpm db:bootstrap`     | Create database, roles and schema on an empty server (`DATABASE_SUPERUSER_URL`) |
| `pnpm build`            | Production build                                                                |
| `pnpm format`           | Prettier                                                                        |

Tests can only reach loopback: a Vitest setup file blocks every other connection, so no test can call a paid provider by accident. For `pnpm test:e2e` on Windows, `PW_CHANNEL=msedge` uses the installed Edge.

Visual checks (Playwright, Microsoft Edge) live in [`tests/e2e/`](tests/e2e/). For example, `node e2e/capture-app.mjs <outDir>` captures every product screen, and `node e2e/capture-phone.mjs <outDir>` captures them at phone size.

Desktop app tests: `pnpm --filter @ii/desktop test` (unit) and `pnpm --filter @ii/desktop test:e2e` (Electron, against a local stub server). On Windows, run them from a terminal where `ELECTRON_RUN_AS_NODE` is not set.

CI (`.github/workflows/ci.yml`) runs the static checks, unit tests and licence check; the integration tests on PostgreSQL and SeaweedFS containers; the Playwright smoke test; and the fake-mode E2E run.

## Deploying

One Linux server runs everything with Docker Compose, and Caddy handles HTTPS. The guide is [docs/deploy/vps.md](docs/deploy/vps.md). Production refuses fake AI mode and needs a real email provider; the deploy package closes sign-up by default.

## Repository layout

```
apps/
  web/            Next.js app: public website + product under /app/<workspace>
  worker/         Background jobs (pg-boss on PostgreSQL) + health server
  realtime/       WebSocket server: live copilot and practice sessions (session-checked) + health
  desktop/        Electron app: briefing, consent, capture, live copilot, encrypted upload
packages/
  ai/             AI gateway, agents, workflows (LangGraph), prompts, fake provider
  database/       Drizzle schema, migrations, row-level security, repositories, test harness
  shared/         Roles, permissions, domain errors, health server, test network guard
  validation/     Zod schemas (environment, API, realtime and desktop messages)
  storage/        Private object storage: workspace-scoped keys, short-lived signed URLs
  ui/             Shared React components, including the live copilot panels
infra/            Database and object-storage bootstrap, CI licence check
evals/            AI evaluation datasets, baselines and runner
docs/             Product spec, architecture decisions, deploy guide, Kiro dev log, hackathon rules
tests/e2e/        Playwright smoke, keyboard and visual checks
.github/          CI workflow
.kiro/            Kiro specs, steering, hooks, MCP settings and Crew briefs
```

## Security and privacy

- **Tenant isolation in three layers:** every handler checks membership and permission; repositories only accept a workspace-bound scope; PostgreSQL row-level security enforces it in the database (the app connects as a role that owns no tables). Details in [tenant isolation](docs/architecture/tenant-isolation.md).
- **Private files:** objects live under `workspaces/<id>/…` and are reached only through signed URLs that expire within 15 minutes; a workspace can't sign another workspace's key.
- **Consent first:** nothing is recorded or transcribed until the interviewer confirms the candidate was informed and agreed.
- **Job-related only:** suggestions about protected topics (age, health, family, religion…) are blocked, and blocked whenever the safety check fails.
- **No hidden scoring:** no emotion, personality or voice analysis. Every rating cites what the candidate said.
- **Your data stays yours:** candidate data is never used to train models.

## Roadmap

| Phase                          | Status                                                |
| ------------------------------ | ----------------------------------------------------- |
| 0 · Foundation                 | ✅ Done                                               |
| 1a · AI engine                 | ✅ Done                                               |
| 1 · Roles & candidates         | ✅ Done                                               |
| 2 · Interview preparation      | ✅ Done                                               |
| 3 · Desktop app & live copilot | ✅ Built · 🔧 production run and installer check left |
| 4 · Ratings & reports          | ✅ Done                                               |
| 5 · Comparison & selection     | ✅ Comparison · Planned: decisions with reasons       |
| 6 · Hardening & demo           | 🔧 In progress                                        |

Full plan and exit gates: [product spec §12](docs/product/spec.md).

## License

[MIT](LICENSE) © 2026 [KarimAdel-1](https://github.com/KarimAdel-1)

<div align="center">

<img src="apps/web/src/assets/kivra-mark.png" alt="Kivra" width="88" />

# Kivra

**The interview copilot for fair, evidence-based hiring.**

Kivra prepares every interview from the CV and the role, suggests the next best question while you talk, and turns the conversation into an evidence-backed scorecard. People make every decision.

[![License: MIT](https://img.shields.io/badge/license-MIT-0d0d10.svg)](LICENSE)
[![Kiroween 2026](https://img.shields.io/badge/Kiroween%202026-Frankenstein-9a86ff.svg)](https://kiroween.devpost.com/)
[![Built with Kiro](https://img.shields.io/badge/built%20with-Kiro-ff5fae.svg)](https://kiro.dev)
![Node 24](https://img.shields.io/badge/node-24-0d0d10.svg)

[Product spec](docs/product/spec.md) · [Architecture decisions](docs/architecture/decisions.md) · [Kiro specs](.kiro/specs/) · [Kiro dev log](docs/kiro/dev-log.md)

</div>

<br />

![Kivra dashboard](docs/media/landing-dashboard.png)

## Why Kivra

Most interviews are run from memory and judged by gut feeling. Interviewers juggle notes, questions and the conversation at once. Candidates for the same role are asked different things, and hiring teams end up comparing impressions instead of evidence.

Kivra gives every interview the same structure and keeps the interviewer present:

- **Before:** a briefing maps the CV against the role's must-haves, flags claims worth probing and plans questions for every competency.
- **During:** a desktop copilot listens (after the candidate is told and agrees), tracks which competencies are covered and suggests the next best follow-up, grounded in what was just said.
- **After:** each competency gets a proposed rating with quotes as evidence. Missing evidence is labelled _not assessed_, never guessed. The interviewer confirms every rating, approves the report, and the team compares candidates on the same rubric.

> **AI drafts; people decide.** Kivra never rejects, shortlists, ranks or hires anyone on its own. Scores come only from ratings a person has confirmed.

## Features

| Module                     | What it does                                                                                       | Status                       |
| -------------------------- | -------------------------------------------------------------------------------------------------- | ---------------------------- |
| **Workspaces & access**    | Multi-tenant workspaces, roles and permissions, invitations, audit log                             | ✅ Built                     |
| **Candidates & roles**     | Pipeline per role, CV extraction you can check, rubrics with weighted competencies                 | 🎨 UI built · 🔧 data next   |
| **Interview preparation**  | CV-to-role briefing, claims to verify, question plan per competency                                | 🎨 UI built · 🔧 in progress |
| **Live copilot**           | Live transcript, coverage tracking, cited follow-up suggestions, safety filter on every suggestion | 🔧 In progress               |
| **Desktop app (Electron)** | Works beside any video call or in the room; consent gate; separate mic and system-audio channels   | 🔧 In progress               |
| **Ratings & reports**      | Proposed levels with quotes, human confirmation, explainable 0–100 score, approval workflow        | 🎨 UI built · 🔧 in progress |
| **Comparison & selection** | Side-by-side comparison on the same rubric, gaps shown honestly, decisions recorded with reasons   | 🔧 Planned                   |

The product screens are complete and responsive (desktop and phone) and currently run on fictional sample data while the backend modules are built.

<table>
  <tr>
    <td width="50%"><img src="docs/media/app-dashboard.png" alt="Dashboard" /></td>
    <td width="50%"><img src="docs/media/app-report-review.png" alt="Report review: confirm each rating, live confirmed score" /></td>
  </tr>
  <tr>
    <td><img src="docs/media/app-candidate.png" alt="Candidate profile: CV vs requirements, score breakdown" /></td>
    <td><img src="docs/media/app-phone.png" alt="Phone: dashboard, candidates and Copilot" /></td>
  </tr>
</table>

## The Frankenstein stack

Kivra is our entry in the **Frankenstein** category of Kiroween 2026: one product stitched together from parts that don't usually live together.

```mermaid
flowchart LR
  subgraph Desktop["Desktop app · Electron"]
    cap["Mic + system audio<br/>consent gate, local recording"]
  end
  subgraph Server["Self-hosted Windows server · Docker"]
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

| Layer          | Technology                                                                                           |
| -------------- | ---------------------------------------------------------------------------------------------------- |
| Web app        | Next.js 16 (App Router), React 19, Tailwind CSS 4, Motion, GSAP + Lenis (public site)                |
| Auth & data    | Better Auth, Drizzle ORM, PostgreSQL 17 + pgvector, row-level security per workspace                 |
| AI             | OpenAI (configurable model tiers), LangGraph multi-agent workflows, hybrid RAG, evaluation harness   |
| Live           | Electron desktop app, WebSocket realtime server, streaming speech-to-text                            |
| Infrastructure | pnpm + Turborepo monorepo, Docker on a self-hosted Windows server, SeaweedFS (S3 API)                |
| Quality        | TypeScript strict, Vitest (unit + integration against a real PostgreSQL), Playwright, property tests |

## Built with Kiro

Kivra is developed spec-first with [Kiro](https://kiro.dev). Everything Kiro works from is committed:

- **[`.kiro/specs/`](.kiro/specs/):** one spec per roadmap phase, with requirements, design and tasks (foundation, AI engine, assessment agents, and more as each phase starts).
- **[`.kiro/steering/`](.kiro/steering/):** product rules, architecture, coding standards, safety and privacy, UI rules and the hackathon plan, so every Kiro session starts with the same context.
- **Hooks, MCP servers, property-based tests and custom agents:** added as the build progresses. Each one is recorded in the dev log.
- **[`docs/kiro/dev-log.md`](docs/kiro/dev-log.md):** a dated, factual log of how Kiro was used: what was asked, which feature, what came out, and what we learned.

## Getting started

### Prerequisites

- **Node.js 24** (see `.nvmrc`)
- **pnpm 12** (`corepack enable` picks the version from `package.json`)
- **PostgreSQL:** either Docker, or nothing at all (`pnpm db:local` runs an embedded PostgreSQL)

### Run it locally

```bash
pnpm install
cp .env.example .env          # then set BETTER_AUTH_SECRET (instructions in the file)

# Database: pick one
docker compose up -d          # PostgreSQL + pgvector on 5433, SeaweedFS (S3 API) on 8333
pnpm db:local                 # or: embedded PostgreSQL on 5433 (keeps running; Ctrl+C to stop)

pnpm db:migrate               # apply migrations
pnpm db:seed                  # demo workspaces and accounts
pnpm dev:web                  # http://localhost:3000
```

Open http://localhost:3000 for the website, then sign in and go to `/app`. PostgreSQL runs on port **5433** so it doesn't clash with a local installation on 5432.

### Demo accounts (local only)

`pnpm db:seed` creates two workspaces with one verified account per role. The password for all of them is `demo-password-2026` (set `DEMO_PASSWORD` to change it; the seed refuses to run in production).

| Workspace            | Owner                         | Recruiter                         | Hiring manager                         | Interviewer                         |
| -------------------- | ----------------------------- | --------------------------------- | -------------------------------------- | ----------------------------------- |
| Northwind Recruiting | `owner@northwind.example.com` | `recruiter@northwind.example.com` | `hiring-manager@northwind.example.com` | `interviewer@northwind.example.com` |
| Contoso Talent       | `owner@contoso.example.com`   | `recruiter@contoso.example.com`   | `hiring-manager@contoso.example.com`   | `interviewer@contoso.example.com`   |

### Emails in development

With `EMAIL_PROVIDER=outbox` (the default), verification, password-reset and invitation emails are saved to `apps/web/.outbox/` and listed at http://localhost:3000/dev/outbox. Production uses Resend and refuses to start without it.

### Commands

| Command                 | What it does                                                                 |
| ----------------------- | ---------------------------------------------------------------------------- |
| `pnpm dev:web`          | Web app in development mode                                                  |
| `pnpm lint`             | ESLint across all packages                                                   |
| `pnpm typecheck`        | TypeScript (strict) across all packages                                      |
| `pnpm test`             | Unit tests                                                                   |
| `pnpm test:integration` | Integration tests against a throwaway embedded PostgreSQL (no Docker needed) |
| `pnpm build`            | Production build                                                             |
| `pnpm format`           | Prettier                                                                     |

Visual checks (Playwright, Microsoft Edge) live in [`tests/e2e/`](tests/e2e/). For example, `node e2e/capture-app.mjs <outDir>` captures every product screen, and `node e2e/capture-phone.mjs <outDir>` captures them at phone size.

## Repository layout

```
apps/
  web/            Next.js app: public website + product under /app/<workspace>
packages/
  database/       Drizzle schema, migrations, row-level security, repositories, test harness
  shared/         Roles, permissions, domain errors
  validation/     Zod schemas (environment, API)
  storage/        Private object storage helpers
  ui/             Shared React components
infra/            Database and object-storage bootstrap
docs/             Product spec, architecture decisions, Kiro dev log, hackathon rules
tests/e2e/        Playwright visual and end-to-end checks
.kiro/            Kiro specs and steering
```

The worker, realtime server and Electron desktop app are added under `apps/` as their phases start.

## Security and privacy

- **Tenant isolation in three layers:** every handler checks membership and permission; repositories only accept a workspace-bound scope; PostgreSQL row-level security enforces it in the database (the app connects as a role that owns no tables). Details in the [foundation design](.kiro/specs/01-foundation/design.md).
- **Consent first:** nothing is recorded or transcribed until the interviewer confirms the candidate was informed and agreed.
- **Job-related only:** suggestions about protected topics (age, health, family, religion…) are blocked, and blocked whenever the safety check fails.
- **No hidden scoring:** no emotion, personality or voice analysis. Every rating cites what the candidate said.
- **Your data stays yours:** candidate data is never used to train models.

## Roadmap

| Phase                          | Status       |
| ------------------------------ | ------------ |
| 0 · Foundation                 | 🔧 Finishing |
| 1a · AI engine                 | 🔧 Next      |
| 1 · Roles & candidates         | 🎨 UI ready  |
| 2 · Interview preparation      | 🎨 UI ready  |
| 3 · Desktop app & live copilot | Planned      |
| 4 · Ratings & reports          | 🎨 UI ready  |
| 5 · Comparison & selection     | Planned      |
| 6 · Hardening & demo           | Planned      |

Full plan and exit gates: [product spec §12](docs/product/spec.md).

## License

[MIT](LICENSE) © 2026 [KarimAdel-1](https://github.com/KarimAdel-1)

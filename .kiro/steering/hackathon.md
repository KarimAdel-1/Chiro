---
inclusion: always
---

# Kiroween 2026: how we build so the submission wins

Kiviro is our entry to **Kiroween 2026**, category **Frankenstein** ("stitch together a chimera of technologies into one app"). Source: `docs/hackathon/rules.txt` and `docs/hackathon/resources.txt`. Deadline: **Friday 4 December 2026, 2:00 PM Pacific** (no extensions). Projects must be built during the Submission Period (30 Oct – 4 Dec 2026).

## How we are judged

- **Stage one (pass/fail):** fits the category and _reasonably applies Kiro_. "Insufficient use of Kiro will result in disqualification."
- **Stage two, five equal criteria (10 points each):**
  - **Potential impact.** A real problem for a real audience, shown working.
  - **Technological implementation.** _How thoroughly and skilfully we use Kiro_: a thoughtful AI-development strategy, a _variety_ of Kiro tools used to real effect, deep understanding, experimentation.
  - **Design.** A complete, coherent, polished product, not a proof of concept.
  - **Innovation.** A novel concept and an unusual combination of technologies.
  - **Presentation.** A video under 3 minutes showing the project end to end, with a clear problem, audience and why it matters.
- Last year's overall winners stood out on technological implementation: their write-ups centre on _how Kiro was used_. The same applies here. Every Kiro feature we use must leave visible evidence in this repo and in the dev log.

## Use the whole Kiro toolbox (and leave evidence)

The submission write-up must answer each of these. Build so the answers are real.

1. **Spec-driven development.**
   - One spec per roadmap phase in `.kiro/specs/NN-name/` (`requirements.md` with EARS acceptance criteria, `design.md`, `tasks.md`).
   - Existing: 01 foundation, 02 ai-engine, 03 assessment-agents.
   - Still to write, from `docs/product/spec.md` §12: roles & candidates, interview prep, desktop app & live copilot, selection & comparison, hardening & demo.
   - Execute task by task, tick boxes as you go, and keep requirements traceable (tasks reference requirement IDs).
2. **Steering.**
   - Keep the steering files current; add one when a pattern repeats (e.g. an OpenAI/LangGraph API steering file with the exact SDK calls we use, so Kiro never invents APIs).
   - Use `fileMatch` inclusion for area-specific rules (see `ui.md`).
3. **Agent hooks.** Automate real workflows and record each in the dev log. Candidates:
   - On save in `packages/ai/**` or `packages/database/**`: run the related vitest tests.
   - On a new or changed migration: run the RLS tenant-isolation integration tests.
   - On a change under `apps/web/src/app/app/**` or `components/app/**`: run `tests/e2e/capture-app.mjs` and `capture-phone.mjs`, then flag layout regressions.
   - On a prompt file change in `packages/ai/prompts/**`: run the evaluation fixtures.
   - Before commit: secret scan and the licence allow-list check.
   - After a spec task completes: append an entry to `docs/kiro/dev-log.md`.
4. **MCP.**
   - Playwright (visual and e2e checks).
   - Postgres (schema and RLS inspection on the local DB, port 5433 only).
   - GitHub.
   - A documentation server for OpenAI, LangGraph, Next.js and Electron, so code follows current docs.
   - Configure in `.kiro/settings/mcp.json` and note what each one unlocked.
5. **Property-based testing** (fast-check), wired into the specs:
   - `computeScore`: always 0–100 or null; `not_assessed` never changes the value; coverage below the threshold gives null; monotonic in each level.
   - Tenant isolation: a random workspace never reads another workspace's rows.
   - RAG chunker: chunks re-join to the source and stay within size limits.
   - Budget guard: spend never exceeds the limit under random call sequences.
   - Safety filter: protected-topic questions are always blocked.
6. **Custom agents and Kiro Crew.**
   - Define focused agents (e.g. _RLS auditor_, _UI wirer_ that connects screens to real data following `ui.md`, _spec reviewer_).
   - Use Kiro Crew to run independent phases in parallel (e.g. desktop app and web API).
   - Log what each agent did. A separate Kiro Crew app repo can also enter _Best Kiro Crew App_.
7. **Kiro powers.** Check which powers fit (database, testing, AWS, observability) and use them where they genuinely help; log it.
8. **Surfaces.** If the IDE, CLI and Web are used for different jobs (e.g. CLI in CI, IDE for specs), say how they differed.

## Dev log (feeds the write-up, blog and video)

Keep `docs/kiro/dev-log.md`: dated entries with what was asked, which Kiro feature was used, what came out, what went wrong and how it was fixed, and spec-driven vs vibe-coding comparisons. Keep screenshots of specs, hooks and Crew runs under `docs/kiro/media/`. Be factual: this log is evidence.

## Building from here

- Build the core product with Kiro: real data behind the existing screens, the AI engine, the agents, the live copilot and the desktop app.
- The dev log records only what Kiro actually did.

## Submission checklist

- **Repository.** Public GitHub repo; MIT `LICENSE` visible in the About section; `/.kiro` at the root and **never** in `.gitignore`. No secrets in git.
- **App.**
  - A working app URL for judges, with test credentials in the private submission field. It stays up and free until **29 Jan 2027** (end of judging).
  - The desktop app needs a downloadable Windows build.
- **Video.** Under 3 minutes, public on YouTube, showing the project running end to end.
  - **No third-party trademarks or copyrighted music.** Don't show Zoom, Teams, Meet or Webex logos or brand names on screen; use a generic call window.
  - Use the synthetic demo data and label it as such.
- **Text.** A description of the features and a Kiro write-up covering every item in the toolbox above.
- **Categories.** Frankenstein (category), plus bonuses as eligible:
  - Best Startup: needs a founder confirmation, LinkedIn and a website.
  - Best Demo: automatic.
  - Blog Prize: needs a post that mentions Kiroween 2026.
  - Social Blitz: a post starting with `#KiroweenHackathon26`.
  - Best Kiro Crew App: needs a separate repo.
- **Credits.** Request the 4,000 Kiro credits by **1 Dec 2026, 12:00 PM PT** and redeem them by 4 Dec.

## Frankenstein story (say it everywhere)

One product stitches together parts that don't normally live together:

- an Electron desktop app capturing a native video call or an in-room conversation, with consent;
- realtime speech-to-text;
- a LangGraph multi-agent engine with RAG over CVs and company policy;
- an evidence-grounded scoring rule computed in code;
- a multi-tenant Next.js web app on Postgres row-level security, self-hosted on a Windows server.

People make every decision; the AI only drafts and cites.

# Review of spec 06 as written by Kiro Crew

- **Subject:** `.kiro/specs/06-desktop-live-copilot/` as committed by Crew run `plan_1794714559653828000` (commit `6f58e40`, 1,178 lines, 16 of 16 steps, no replans).
- **Reviewer:** an independent sub-agent in a clean context (15 Nov 2026), read-only, checking the spec against `docs/product/spec.md`, `agents.md`, the ADRs, the steering files, spec 04's format and the code by search.
- **Verdict:** request changes. The draft was merged as written so the Crew output stays visible in history; the fixes below follow in separate commits.

## What passed

- **Traceability:** 168 acceptance criteria. Every requirement has a task, and every requirement ID a task cites exists.
- **Structure:** tasks 0–19 with no gaps. Task 0 is the ⚠ decision task, task 1 the capture spike, task 19 the exit gate.
- **FR coverage:** every M5 P0 FR (501–518) and FR-901, 902 and 907 is covered. FR-906 and FR-902 are only partly covered.
- **Safety rules are right:**
  - nothing infers emotion, tone, accent, pace, honesty or personality;
  - no auto-ranking, and no score shown live;
  - STT uses a short-lived token, no key on the client, and live audio never passes through our servers;
  - suggestion validation runs schema → IDs → quotes → blocklist → classifier, fails closed, and allows one repair before falling back to planned questions.
- **Citations:** every ADR and FR number it cites exists. The `clientSecrets.create({ expires_after, session })` call matches `ai-sdk.md`.

## Blockers

- **B1. Recording upload path contradicts itself.**
  - Some sections send chunks to storage through signed URLs. Others send the raw bytes through `apps/web`, whose `withApi` caps bodies at 1 MB while chunks are 5–8 MiB.
  - **Fix:** one presigned PUT per chunk. Verify the hashes at finalize by reading the objects back.
- **B2. The copilot doesn't fit the built AI runtime.**
  - It sets `thread_id = sessionId:turnSeq`, but checkpoints are keyed by a workflow run ID (uuid).
  - Budgets, concurrency and the `llm_usage` ledger also hang off the run, and checkpoints keyed by session and turn would never be deleted.
  - **Fix:** one `copilot.live` workflow run per session, executed in `apps/realtime`, deleted when the session ends.
- **B3. Wrong CV fact ID schema.** `factId: z.string().uuid()`, but real fact IDs are `f_[a-z0-9]{8,}`. Every CV-sourced suggestion would have been dropped.
- **B4. Latency budget can't meet 4 s.**
  - It already sums to 4,000 ms without the safety classifier call, the end-of-speech wait or the repair call.
  - The fallback timer is 3.5 s in one place and 4 s in another.
- **B5. Session status machine contradicts itself.** The design's states don't match the requirements, and spec 05's interview status was ignored.
- **B6. Consent flow has gaps** (consent is a non-negotiable):
  - a "declined" path can't be recorded;
  - a notice edit cuts off live transcription mid-interview;
  - old consent can be reused for a new session;
  - explicit agreement isn't stored;
  - the session record can't be checked against its consent.

## Should fix

- **S1. Routes miss `workspaceId`,** which `withApi` requires.
- **S2. The WebSocket design ignores the existing `apps/realtime` protocol:**
  - the existing protocol uses path `/ws`, auth during the connection upgrade, discriminator `type` and 64 KB frames;
  - the design has two incompatible policies for invalid messages.
- **S3. The web app would load the OpenAI SDK,** which `@ii/ai/start` exists to avoid. `AI_DISABLED` / `aiConfigured()` isn't mentioned.
- **S4. The exit gate can't be shown in CI,** which runs with AI off. There's no fake-provider mode for the running processes and no owner-approved paid latency run.
- **S5. Error codes are inconsistent,** with two lists, neither matching the UPPER_SNAKE `DomainError` codes. Also 403 vs 404 for unassigned users.
- **S6. Missing protocol messages and columns** for manual coverage overrides and transcript text edits.
- **S7. Internal contradictions:**
  - turn-end silence: 1.2 s vs 1.5 s;
  - chunk size;
  - the fallback list being replaced vs "a shown list must not move";
  - behaviour when there's no plan;
  - when window protection turns on.
- **S8. Wrong names:**
  - `requirements` / `competencies` should be `job_requirements` / `rubric_competencies`;
  - `locate` should be `locateQuote`;
  - the prompt path;
  - registry fields such as `retry.maxAttempts`, whose minimum is 1;
  - storage keys should come from `buildKey`;
  - "spec 07" should be spec 03.
- **S9. Existing screens aren't wired** (`interview-board.tsx`, `DesktopAppCard`, the demo `Interview.status` type), contrary to `ui.md`.
- **S10. No task produces the downloadable Windows build** the hackathon requires.
- **S11. Consent fields overlap with spec 05's interview columns.** The invitation notice line (FR-906) has no owner.
- **S12. Local recording continues after access is revoked,** with no defined end.
- **S13. FR-1502 company rules are missing** from the copilot's context.
- **S14. Transcript retention has no requirement or task.**
- **S15. Unverified claim** that an STT client secret works for one connection only.

## Nits

- Task 0 and the spike have no command in their Verify line.
- The paid spike call isn't marked "⚠ paid call".
- Audit event names are duplicated.
- The in-person channel should be `mic`, not `mixed`.
- The renderer's CSP allows OpenAI although the STT sockets run in the main process.
- Job names don't match between design and tasks, and two jobs have no task.
- `evals/fixtures/` should be `evals/datasets/`.
- Desktop screens 7–8 of spec §16.8 aren't explicit.
- The local-copy retention limit is given twice, differently.
- Hiding transcripts from hiring managers is a product choice that should be a recorded decision.
- The dedupe threshold is undefined.
- `consentMode` should come from server settings, not the request body.
- Consider Better Auth's token plugins instead of a custom `desktop_sessions` table.

## Summary

The scope, traceability, safety rules and EARS wording are of a high standard, and the format matches spec 04. It needs a revision that:

- makes the upload path, status machine and consent flow consistent;
- fits the copilot to `RlsCheckpointSaver` / `WorkflowRunner`, the real CV fact IDs, `withApi` and the existing realtime protocol.

These lessons were added to the spec 05 brief before its Crew run.

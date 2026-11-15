# Kiro evidence screenshots

Captured with `node tests/e2e/capture-evidence.mjs <name> <title> <files…>` (Playwright, Edge). Each image is a rendering of the real file or the real terminal output at the time.

| File                                   | What it shows                                                                                                                                                        | Date        |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `spec-02-tasks.png`                    | Spec 02 `tasks.md`, every task ticked with its status note and verification results                                                                                  | 14 Nov 2026 |
| `hooks.png`                            | The six agent hooks in `.kiro/hooks/`                                                                                                                                | 14 Nov 2026 |
| `eval-report-fixtures.png`             | `pnpm eval --fixtures` report for the safety classifier (as run by CI and the prompt-change hook)                                                                    | 14 Nov 2026 |
| `eval-baselines.png`                   | The committed fixtures and live baselines (gpt-5-nano, low reasoning effort)                                                                                         | 14 Nov 2026 |
| `live-check-12-2.png`                  | Spec 02 task 12.2 live check on OpenAI: final ledger ($0.000432) and the failed-closed first run that exposed the reasoning-token bug                                | 14 Nov 2026 |
| `spec-04-rubric-draft-with-ai.png`     | Role rubric tab at 1440 px with the "Draft with AI" control (spec 04 task 11), seeded synthetic data                                                                 | 14 Nov 2026 |
| `spec-04-candidate-profile-review.png` | Candidate profile at 1440 px with "Review profile" (task 12) and the CV panel; the "Compiling" badge is the Next.js dev indicator                                    | 14 Nov 2026 |
| `spec-04-candidate-profile-phone.png`  | The same profile at 390 px                                                                                                                                           | 14 Nov 2026 |
| `crew-spec-06-run.webm`, `.png`        | Kiro Crew Task Runner writing spec 06: the brief split into 16 dependent steps (DAG view), early in the run. Recorded headless by `tests/e2e/capture-crew-video.mjs` | 15 Nov 2026 |
| `crew-spec-06-done.webm`, `.png`       | The same run completed: 16 of 16 steps done, no replans                                                                                                              | 15 Nov 2026 |
| `crew-spec-05-done.webm`, `.png`       | Kiro Crew Task Runner run for spec 05 (interview prep) completed: 8 of 8 steps, including a "Verify names against code" step it planned from the brief's lessons     | 15 Nov 2026 |

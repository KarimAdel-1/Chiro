# Kiro evidence screenshots

Captured with `node tests/e2e/capture-evidence.mjs <name> <title> <files…>` (Playwright, Edge). Each image is a rendering of the real file or the real terminal output at the time.

| File                       | What it shows                                                                                                                         | Date        |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `spec-02-tasks.png`        | Spec 02 `tasks.md`, every task ticked with its status note and verification results                                                   | 14 Nov 2026 |
| `hooks.png`                | The six agent hooks in `.kiro/hooks/`                                                                                                 | 14 Nov 2026 |
| `eval-report-fixtures.png` | `pnpm eval --fixtures` report for the safety classifier (as run by CI and the prompt-change hook)                                     | 14 Nov 2026 |
| `eval-baselines.png`       | The committed fixtures and live baselines (gpt-5-nano, low reasoning effort)                                                          | 14 Nov 2026 |
| `live-check-12-2.png`      | Spec 02 task 12.2 live check on OpenAI: final ledger ($0.000432) and the failed-closed first run that exposed the reasoning-token bug | 14 Nov 2026 |

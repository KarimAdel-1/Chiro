# AI evaluations

Spec 02 Req 11. Each suite measures one agent on a versioned dataset of **synthetic** cases.

```
datasets/<agent-id>/v<N>.jsonl   one case per line; each suite defines its case schema
baselines/<suite>.<mode>.json    last accepted scores, committed
reports/latest.md                written by every run (git-ignored)
src/suites/                      one file per suite
```

- `pnpm eval --fixtures` (the default, used by CI and the prompt-change hook): replays each case's recorded model response through the fake provider. Free and deterministic.
- `pnpm eval --fixtures --update-baseline`: accept the current scores (only if every threshold passes).
- `pnpm eval --live --budget 0.10`: the same cases on the configured OpenAI models, capped at the budget. **Paid**: run on demand only, never in CI.

A run fails when a metric misses its threshold, drops more than 0.02 below the baseline, or when a prompt version's text changed after its baseline (add `v<N+1>` instead).

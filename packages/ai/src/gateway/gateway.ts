import type { WorkspaceContext } from "@ii/database";
import { z, type ZodType } from "zod";
import type { Tier } from "../config/models";
import {
  SPEECH_PRICES_PER_MINUTE,
  TRANSCRIBE_PRICES_PER_MINUTE,
  type ModelPrice,
} from "../config/prices";
import type { FileTranscriber } from "../providers/transcriber";
import { pcmDurationMs, type SpeechProvider } from "../providers/speech";
import { AiError, isAiError } from "../errors";
import { inSpan, type AiSpan } from "../observability/tracing";
import {
  EMBEDDING_DIMENSIONS,
  ProviderError,
  type LlmProvider,
  type Message,
  type ProviderRequest,
  type ProviderResponse,
  type ReasoningEffort,
  type ToolCall,
  type ToolSpec,
  type Usage,
} from "../providers/types";
import type { BudgetHandle, Reservation } from "./budget";
import { costMicros, estimateCostMicros, estimateInputTokens, microsToUsd } from "./cost";
import type { LedgerEntry, UsageLedger } from "./ledger";
import { DEFAULT_BACKOFF, backoffMs, isRetryable, sleep, type BackoffOptions } from "./retry";
import type { ModelRouter, Route } from "./router";
import { parseStructured, repairInstruction } from "./structured";

/**
 * The AI gateway (spec 02 Req 1–3, design.md "Gateway call sequence"). Every model call in the
 * product goes through here: resolve tier → estimate and reserve budget → span → call with
 * timeout, retry, backoff and fallback → validate (one repair) → ledger row → settle budget.
 */

export type CallContext = {
  /** Workspace and acting user. The ledger writes in its own short transaction (no Scope held). */
  workspace: WorkspaceContext;
  workflowRunId: string | null;
  agent: { id: string; version: number };
  prompt: { id: string; version: number; hash: string } | null;
  budget: BudgetHandle;
  /** Cancellation (Req 7.5): checked before every attempt and passed to the provider. */
  signal: AbortSignal;
  /** Per-attempt timeout (Req 1.5). Default 60 s. */
  timeoutMs?: number;
  /** Attempts on the primary model, including the first (Req 1.4). Default 3. */
  retry?: { maxAttempts: number };
  /**
   * Live calls (spec 06 D27): override the tier's reasoning effort ("none" on the live path) and
   * ask for the provider's priority tier.
   */
  live?: { reasoningEffort?: ReasoningEffort; serviceTier?: "priority" | "default" };
};

export type ChatTier = Exclude<Tier, "embedding">;

export type StructuredRequest<T> = {
  tier: ChatTier;
  instructions: string;
  messages: Message[];
  schema: ZodType<T>;
  schemaName?: string;
  maxOutputTokens: number;
  tools?: ToolSpec[];
};

export type StepResult<T> =
  { type: "output"; value: T } | { type: "tool_calls"; calls: ToolCall[] };

export type StreamRequest = {
  tier: ChatTier;
  instructions: string;
  messages: Message[];
  maxOutputTokens: number;
};

/** Speech for practice interviews (spec 06 D19): provider, model and a built-in voice. */
export type SpeechDeps = { provider: SpeechProvider; model: string; voice: string };

/** File transcription after the interview (ADR-032): provider and model. */
export type TranscriberDeps = { provider: FileTranscriber; model: string };

type Deps = {
  provider: LlmProvider;
  /**
   * ADR-035: the provider tier for calls that aren't live (the worker's jobs). "flex" is cheaper
   * and slower; the last attempt always uses the standard tier, so a busy flex queue never fails
   * a job. Unset: standard.
   */
  backgroundServiceTier?: "flex";
  speech?: SpeechDeps;
  transcriber?: TranscriberDeps;
  router: ModelRouter;
  ledger: UsageLedger;
  backoff?: BackoffOptions;
  random?: () => number;
  now?: () => number;
};

type Target = {
  model: string;
  price: ModelPrice;
  fallback: boolean;
  reasoningEffort: ReasoningEffort | null;
  serviceTier?: "priority" | "default" | "flex" | null;
};
type Counter = { n: number };

const EMBED_BATCH = 128;
const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_ATTEMPTS = 3;

export class AiGateway {
  private readonly backoff: BackoffOptions;
  private readonly random: () => number;
  private readonly now: () => number;

  constructor(private readonly deps: Deps) {
    this.backoff = deps.backoff ?? DEFAULT_BACKOFF;
    this.random = deps.random ?? Math.random;
    this.now = deps.now ?? (() => performance.now());
  }

  /** The primary model behind a tier (for cache keys such as the embedding cache; never for routing). */
  modelFor(tier: Tier): string {
    return this.deps.router.resolve(tier).model;
  }

  /** Structured output validated against `schema` (Req 1.3). Throws `AI_OUTPUT_INVALID` after one repair. */
  async structured<T>(ctx: CallContext, req: Omit<StructuredRequest<T>, "tools">): Promise<T> {
    const res = await this.step(ctx, req);
    if (res.type !== "output")
      throw new AiError("AI_OUTPUT_INVALID", "The model returned no output.");
    return res.value;
  }

  /**
   * One model turn for the agent executor: either validated output, or the tool calls the model
   * asked for (only when `tools` were offered). The caller validates tool arguments (Req 6.3).
   */
  async step<T>(ctx: CallContext, req: StructuredRequest<T>): Promise<StepResult<T>> {
    const route = this.deps.router.resolve(req.tier);
    const schemaName = req.schemaName ?? "output";
    const base: Omit<ProviderRequest, "model"> = {
      instructions: req.instructions,
      messages: req.messages,
      // ADR-035: one cache key per agent, so its calls share the cached instructions.
      cacheKey: ctx.agent.id,
      maxOutputTokens: req.maxOutputTokens,
      output: { name: schemaName, schema: req.schema },
      ...(req.tools?.length ? { tools: req.tools } : {}),
    };
    const counter: Counter = { n: 0 };
    const schemaJson = safeSchemaJson(req.schema);

    const first = await this.complete(ctx, route, base, counter, schemaJson, false);
    if (req.tools?.length && first.toolCalls.length)
      return { type: "tool_calls", calls: first.toolCalls };
    const parsed =
      first.finish === "content_filter" ? null : parseStructured(first.text, req.schema);
    if (parsed?.ok) return { type: "output", value: parsed.value };

    // One constrained repair (design.md step 5): no tools, the invalid answer, the error summary.
    const summary = parsed
      ? parsed.summary
      : "The response was withheld by the provider's content filter.";
    const repair: Omit<ProviderRequest, "model"> = {
      instructions: req.instructions,
      cacheKey: ctx.agent.id,
      messages: [
        ...req.messages,
        { role: "assistant", content: first.text },
        { role: "user", content: repairInstruction(summary) },
      ],
      maxOutputTokens: req.maxOutputTokens,
      output: { name: schemaName, schema: req.schema },
    };
    const second = await this.complete(ctx, route, repair, counter, schemaJson, true);
    const reparsed =
      second.finish === "content_filter" ? null : parseStructured(second.text, req.schema);
    if (reparsed?.ok) return { type: "output", value: reparsed.value };
    throw new AiError(
      "AI_OUTPUT_INVALID",
      "The model's output did not match the required schema.",
      {
        agentId: ctx.agent.id,
        attempts: counter.n,
      },
    );
  }

  /** Streaming text for UI-facing calls (Req 1.6). Retries and fallback apply until the first delta. */
  async *stream(ctx: CallContext, req: StreamRequest): AsyncGenerator<string, void, undefined> {
    const route = this.deps.router.resolve(req.tier);
    const base: Omit<ProviderRequest, "model"> = {
      instructions: req.instructions,
      messages: req.messages,
      // ADR-035: one cache key per agent, so its calls share the cached instructions.
      cacheKey: ctx.agent.id,
      maxOutputTokens: req.maxOutputTokens,
    };
    const counter: Counter = { n: 0 };
    const plan = this.plan(route, ctx);
    let lastErr: unknown;
    for (let i = 0; i < plan.length; i++) {
      const target = plan[i]!;
      const started = { yes: false };
      try {
        yield* this.streamOnce(ctx, route.tier, target, base, counter, started);
        return;
      } catch (err) {
        if (started.yes || !isRetryable(err)) throw finalError(err);
        lastErr = err;
        await this.pause(ctx, plan, i);
      }
    }
    throw finalError(lastErr);
  }

  /**
   * Text-to-speech, streamed (spec 06 Req 31.3, 34.5). The worst case (about 1 s of audio per
   * 12 characters) is reserved on the budget before the call; the cost is settled from the audio
   * actually received and written to the ledger like any model call (tier "speech"). Throws
   * `AI_PROVIDER_UNAVAILABLE` when this process has no speech provider.
   */
  async *speak(
    ctx: CallContext,
    req: { text: string; instructions?: string },
  ): AsyncGenerator<Uint8Array, { durationMs: number }, undefined> {
    const speech = this.deps.speech;
    if (!speech) throw new AiError("AI_PROVIDER_UNAVAILABLE", "Speech is not configured.");
    const perMinute = SPEECH_PRICES_PER_MINUTE[speech.model];
    if (perMinute === undefined)
      throw new AiError("REGISTRY_INVALID", `No price for speech model ${speech.model}.`);
    const perMs = (perMinute * 1_000_000) / 60_000; // micro-dollars per ms of audio
    const worstMs = Math.max(2_000, Math.ceil(req.text.length / 12) * 1_000 + 2_000);
    const reservation = ctx.budget.reserve({
      costMicros: Math.ceil(worstMs * perMs),
      inputTokens: 0,
      outputTokens: 0,
    });
    const started = this.now();
    let bytes = 0;
    let errorCode: string | null = null;
    try {
      for await (const part of speech.provider.speak(
        {
          model: speech.model,
          voice: speech.voice,
          input: req.text,
          ...(req.instructions ? { instructions: req.instructions } : {}),
        },
        ctx.signal,
      )) {
        bytes += part.byteLength;
        yield part;
      }
      return { durationMs: pcmDurationMs(bytes) };
    } catch (err) {
      errorCode = ctx.signal.aborted
        ? "RUN_CANCELLED"
        : err instanceof ProviderError
          ? `provider_${err.kind}`
          : "speech_failed";
      throw err instanceof ProviderError ? toAiError(err) : err;
    } finally {
      const durationMs = pcmDurationMs(bytes);
      const cost = Math.ceil(durationMs * perMs);
      reservation.settle({ costMicros: cost, inputTokens: 0, outputTokens: 0 });
      await this.deps.ledger
        .record(ctx.workspace, {
          workflowRunId: ctx.workflowRunId,
          agentId: ctx.agent.id,
          agentVersion: ctx.agent.version,
          promptId: null,
          promptVersion: null,
          promptHash: null,
          tier: "speech",
          model: speech.model,
          inputTokens: 0,
          cachedInputTokens: 0,
          cacheWriteTokens: 0,
          outputTokens: 0,
          costUsd: microsToUsd(cost),
          latencyMs: Math.max(0, Math.round(this.now() - started)),
          status: errorCode ? "error" : "ok",
          errorCode,
          attempt: 1,
        })
        .catch(() => {});
    }
  }

  /** Whether this process can transcribe recordings (ADR-032). */
  get canTranscribe(): boolean {
    return Boolean(this.deps.transcriber);
  }

  /**
   * Transcribe one piece of a recording (ADR-032). The piece's duration is reserved on the budget
   * before the call and written to the ledger like any model call (tier "speech"). One retry on
   * a retryable provider error. Throws `AI_PROVIDER_UNAVAILABLE` without a transcriber.
   */
  async transcribe(
    ctx: CallContext,
    req: { audio: Uint8Array; durationMs: number; languages?: string[]; keywords?: string[] },
  ): Promise<string> {
    const t = this.deps.transcriber;
    if (!t) throw new AiError("AI_PROVIDER_UNAVAILABLE", "Transcription is not configured.");
    const perMinute = TRANSCRIBE_PRICES_PER_MINUTE[t.model];
    if (perMinute === undefined)
      throw new AiError("REGISTRY_INVALID", `No price for transcription model ${t.model}.`);
    const cost = Math.ceil(((perMinute * 1_000_000) / 60_000) * Math.max(1_000, req.durationMs));
    const reservation = ctx.budget.reserve({ costMicros: cost, inputTokens: 0, outputTokens: 0 });
    const started = this.now();
    let errorCode: string | null = null;
    try {
      for (let attempt = 1; ; attempt++) {
        try {
          const out = await t.provider.transcribe(
            {
              model: t.model,
              audio: req.audio,
              ...(req.languages?.length ? { languages: req.languages } : {}),
              ...(req.keywords?.length ? { keywords: req.keywords } : {}),
            },
            ctx.signal,
          );
          return out.text.trim();
        } catch (err) {
          if (attempt >= 2 || ctx.signal.aborted || !isRetryable(err)) throw err;
          await sleep(1_500, ctx.signal).catch(() => undefined);
        }
      }
    } catch (err) {
      errorCode = ctx.signal.aborted
        ? "RUN_CANCELLED"
        : err instanceof ProviderError
          ? `provider_${err.kind}`
          : "transcribe_failed";
      throw err instanceof ProviderError ? toAiError(err) : err;
    } finally {
      reservation.settle({ costMicros: errorCode ? 0 : cost, inputTokens: 0, outputTokens: 0 });
      await this.deps.ledger
        .record(ctx.workspace, {
          workflowRunId: ctx.workflowRunId,
          agentId: ctx.agent.id,
          agentVersion: ctx.agent.version,
          promptId: null,
          promptVersion: null,
          promptHash: null,
          tier: "speech",
          model: t.model,
          inputTokens: 0,
          cachedInputTokens: 0,
          cacheWriteTokens: 0,
          outputTokens: 0,
          costUsd: microsToUsd(errorCode ? 0 : cost),
          latencyMs: Math.max(0, Math.round(this.now() - started)),
          status: errorCode ? "error" : "ok",
          errorCode,
          attempt: 1,
        })
        .catch(() => {});
    }
  }

  /** Embeddings at the fixed dimension, in batches, each batch a ledger row (Req 9.2, 9.6). */
  async embed(ctx: CallContext, texts: string[]): Promise<number[][]> {
    const route = this.deps.router.resolve("embedding");
    const out: number[][] = [];
    const counter: Counter = { n: 0 };
    for (let i = 0; i < texts.length; i += EMBED_BATCH) {
      const batch = texts.slice(i, i + EMBED_BATCH);
      const vectors = await this.withPlan(ctx, route, (target) =>
        this.embedOnce(ctx, target, batch, counter),
      );
      out.push(...vectors);
    }
    return out;
  }

  /* -------------------------------------------------------------------------------- internals */

  /** Primary × maxAttempts, then the fallback once (Req 1.5). */
  private plan(route: Route, ctx: CallContext): Target[] {
    const attempts = Math.max(1, ctx.retry?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
    const background = !ctx.live && attempts > 1 ? this.deps.backgroundServiceTier : undefined;
    const plan: Target[] = Array.from({ length: attempts }, (_, i) => ({
      model: route.model,
      price: route.price,
      fallback: false,
      reasoningEffort: ctx.live?.reasoningEffort ?? route.reasoningEffort,
      serviceTier: ctx.live?.serviceTier ?? (background && i < attempts - 1 ? background : null),
    }));
    if (route.fallback)
      plan.push({
        model: route.fallback.model,
        price: route.fallback.price,
        fallback: true,
        reasoningEffort: null,
      });
    return plan;
  }

  /** Backoff between primary attempts; none before the fallback. Cancellation ends the wait. */
  private async pause(ctx: CallContext, plan: Target[], i: number): Promise<void> {
    const next = plan[i + 1];
    if (!next || next.fallback) return;
    try {
      await sleep(backoffMs(i + 1, this.backoff, this.random), ctx.signal);
    } catch {
      throw cancelled();
    }
  }

  private async withPlan<R>(
    ctx: CallContext,
    route: Route,
    run: (t: Target) => Promise<R>,
  ): Promise<R> {
    const plan = this.plan(route, ctx);
    let lastErr: unknown;
    for (let i = 0; i < plan.length; i++) {
      try {
        return await run(plan[i]!);
      } catch (err) {
        if (!isRetryable(err)) throw finalError(err);
        lastErr = err;
        await this.pause(ctx, plan, i);
      }
    }
    throw finalError(lastErr);
  }

  private complete(
    ctx: CallContext,
    route: Route,
    base: Omit<ProviderRequest, "model">,
    counter: Counter,
    schemaJson: string,
    repair: boolean,
  ): Promise<ProviderResponse> {
    return this.withPlan(ctx, route, (target) =>
      this.completeOnce(ctx, route.tier, target, base, counter, schemaJson, repair),
    );
  }

  /** Reserve before the call, then settle to the actual cost (Req 2.4). */
  private reserve(
    ctx: CallContext,
    inputTokens: number,
    maxOutputTokens: number,
    price: ModelPrice,
  ): Reservation {
    if (ctx.signal.aborted) throw cancelled();
    return ctx.budget.reserve({
      costMicros: estimateCostMicros(inputTokens, maxOutputTokens, price),
      inputTokens,
      outputTokens: maxOutputTokens,
    });
  }

  private async completeOnce(
    ctx: CallContext,
    tier: Tier,
    target: Target,
    base: Omit<ProviderRequest, "model">,
    counter: Counter,
    schemaJson: string,
    repair: boolean,
  ): Promise<ProviderResponse> {
    const estIn = estimateInputTokens({ ...base, schemaJson });
    const reservation = this.reserve(ctx, estIn, base.maxOutputTokens, target.price);
    const attempt = ++counter.n;
    return inSpan("llm.call", this.spanAttrs(ctx, tier, target, attempt, repair), async (span) => {
      const { signal, timedOut } = this.attemptSignal(ctx);
      const t0 = this.now();
      let res: ProviderResponse;
      try {
        res = await this.deps.provider.complete(withTarget(base, target), signal);
      } catch (err) {
        throw await this.fail(
          ctx,
          tier,
          target,
          attempt,
          reservation,
          err,
          timedOut(),
          this.now() - t0,
          span,
        );
      }
      await this.settle(
        ctx,
        tier,
        target,
        attempt,
        reservation,
        res.usage,
        this.now() - t0,
        span,
        null,
      );
      return res;
    });
  }

  private async *streamOnce(
    ctx: CallContext,
    tier: Tier,
    target: Target,
    base: Omit<ProviderRequest, "model">,
    counter: Counter,
    started: { yes: boolean },
  ): AsyncGenerator<string, void, undefined> {
    const estIn = estimateInputTokens(base);
    const reservation = this.reserve(ctx, estIn, base.maxOutputTokens, target.price);
    const attempt = ++counter.n;
    const { signal, timedOut, abort } = this.attemptSignal(ctx);
    const t0 = this.now();
    const attrs = this.spanAttrs(ctx, tier, target, attempt, false);
    let state: "open" | "done" | "failed" = "open";
    try {
      for await (const ev of this.deps.provider.stream(withTarget(base, target), signal)) {
        if (ev.type === "text") {
          started.yes = true;
          yield ev.delta;
        } else {
          state = "done";
          await inSpan("llm.stream", attrs, (s) =>
            this.settle(
              ctx,
              tier,
              target,
              attempt,
              reservation,
              ev.usage,
              this.now() - t0,
              s,
              null,
            ),
          );
        }
      }
      if (state !== "done") throw new ProviderError("other");
    } catch (err) {
      if (state === "done") throw err;
      state = "failed";
      throw await inSpan("llm.stream", attrs, (s) =>
        this.fail(ctx, tier, target, attempt, reservation, err, timedOut(), this.now() - t0, s),
      );
    } finally {
      if (state === "open") {
        // The consumer stopped reading early: stop the provider and count the whole reservation
        // as spent, since tokens may have been billed and their number is unknown.
        abort();
        const usage: Usage = {
          inputTokens: estIn,
          cachedInputTokens: 0,
          cacheWriteTokens: 0,
          outputTokens: base.maxOutputTokens,
        };
        await this.settle(
          ctx,
          tier,
          target,
          attempt,
          reservation,
          usage,
          this.now() - t0,
          { set: () => {} },
          "STREAM_ABANDONED",
        );
      }
    }
  }

  private async embedOnce(
    ctx: CallContext,
    target: Target,
    batch: string[],
    counter: Counter,
  ): Promise<number[][]> {
    const estIn = batch.reduce((n, t) => n + Math.ceil(t.length / 3), 0);
    const reservation = this.reserve(ctx, estIn, 0, target.price);
    const attempt = ++counter.n;
    return inSpan(
      "llm.embed",
      {
        ...this.spanAttrs(ctx, "embedding", target, attempt, false),
        "ai.batch_size": batch.length,
      },
      async (span) => {
        const { signal, timedOut } = this.attemptSignal(ctx);
        const t0 = this.now();
        let res: { vectors: number[][]; usage: Usage };
        try {
          res = await this.deps.provider.embed(
            { model: target.model, input: batch, dimensions: EMBEDDING_DIMENSIONS },
            signal,
          );
        } catch (err) {
          throw await this.fail(
            ctx,
            "embedding",
            target,
            attempt,
            reservation,
            err,
            timedOut(),
            this.now() - t0,
            span,
          );
        }
        // Billed even if the shape is wrong; recorded, then refused (not retried).
        await this.settle(
          ctx,
          "embedding",
          target,
          attempt,
          reservation,
          res.usage,
          this.now() - t0,
          span,
          null,
        );
        if (
          res.vectors.length !== batch.length ||
          res.vectors.some((v) => v.length !== EMBEDDING_DIMENSIONS)
        ) {
          throw new AiError("AI_OUTPUT_INVALID", "The embedding response had the wrong shape.");
        }
        return res.vectors;
      },
    );
  }

  /** The run's signal plus this attempt's timeout. */
  private attemptSignal(ctx: CallContext) {
    const local = new AbortController();
    const timeout = AbortSignal.timeout(ctx.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const signal = AbortSignal.any([ctx.signal, timeout, local.signal]);
    return {
      signal,
      timedOut: () => timeout.aborted && !ctx.signal.aborted,
      abort: () => local.abort(),
    };
  }

  private async settle(
    ctx: CallContext,
    tier: Tier,
    target: Target,
    attempt: number,
    reservation: Reservation,
    usage: Usage,
    latencyMs: number,
    span: AiSpan,
    errorCode: string | null,
  ): Promise<void> {
    const cost = costMicros(usage, target.price);
    reservation.settle({
      costMicros: cost,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
    });
    span.set({
      "ai.input_tokens": usage.inputTokens,
      "ai.cached_input_tokens": usage.cachedInputTokens,
      "ai.output_tokens": usage.outputTokens,
      "ai.cost_micros": cost,
      "ai.latency_ms": Math.round(latencyMs),
      "ai.status": errorCode ? "error" : "ok",
    });
    await this.deps.ledger.record(
      ctx.workspace,
      this.entry(ctx, tier, target, attempt, usage, cost, latencyMs, errorCode),
    );
  }

  /** Record a failed attempt (no tokens billed for provider errors) and classify the error. */
  private async fail(
    ctx: CallContext,
    tier: Tier,
    target: Target,
    attempt: number,
    reservation: Reservation,
    err: unknown,
    timedOut: boolean,
    latencyMs: number,
    span: AiSpan,
  ): Promise<unknown> {
    reservation.release();
    if (isAiError(err)) return err;
    const providerErr =
      err instanceof ProviderError
        ? err.kind === "aborted" && timedOut
          ? new ProviderError("timeout", undefined, err.errorClass)
          : err
        : new ProviderError("other");
    const runCancelled = ctx.signal.aborted;
    const code = runCancelled ? "RUN_CANCELLED" : `provider_${providerErr.kind}`;
    span.set({
      "ai.status": "error",
      "ai.error_code": code,
      "ai.latency_ms": Math.round(latencyMs),
    });
    const zero: Usage = {
      inputTokens: 0,
      cachedInputTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
    };
    await this.deps.ledger
      .record(ctx.workspace, this.entry(ctx, tier, target, attempt, zero, 0, latencyMs, code))
      .catch(() => {
        // The original error matters more than a failed error row; the budget was released anyway.
      });
    return runCancelled ? cancelled() : providerErr;
  }

  private entry(
    ctx: CallContext,
    tier: Tier,
    target: Target,
    attempt: number,
    usage: Usage,
    cost: number,
    latencyMs: number,
    errorCode: string | null,
  ): LedgerEntry {
    return {
      workflowRunId: ctx.workflowRunId,
      agentId: ctx.agent.id,
      agentVersion: ctx.agent.version,
      promptId: ctx.prompt?.id ?? null,
      promptVersion: ctx.prompt?.version ?? null,
      promptHash: ctx.prompt?.hash ?? null,
      tier,
      model: target.model,
      inputTokens: usage.inputTokens,
      cachedInputTokens: usage.cachedInputTokens,
      cacheWriteTokens: usage.cacheWriteTokens,
      outputTokens: usage.outputTokens,
      costUsd: microsToUsd(cost),
      latencyMs: Math.max(0, Math.round(latencyMs)),
      status: errorCode ? "error" : "ok",
      errorCode,
      attempt,
    };
  }

  private spanAttrs(
    ctx: CallContext,
    tier: Tier,
    target: Target,
    attempt: number,
    repair: boolean,
  ) {
    return {
      "ai.workspace_id": ctx.workspace.workspaceId,
      "ai.workflow_run_id": ctx.workflowRunId ?? undefined,
      "ai.agent_id": ctx.agent.id,
      "ai.agent_version": ctx.agent.version,
      "ai.prompt_id": ctx.prompt?.id,
      "ai.prompt_version": ctx.prompt?.version,
      "ai.tier": tier,
      "ai.model": target.model,
      "ai.attempt": attempt,
      "ai.fallback": target.fallback,
      "ai.repair": repair,
    };
  }
}

function cancelled(): AiError {
  return new AiError("RUN_CANCELLED", "The run was cancelled.");
}

/** The provider request for one attempt: the target's model and, for its tier, reasoning effort. */
function withTarget(base: Omit<ProviderRequest, "model">, target: Target): ProviderRequest {
  return {
    ...base,
    model: target.model,
    ...(target.reasoningEffort ? { reasoningEffort: target.reasoningEffort } : {}),
    ...(target.serviceTier ? { serviceTier: target.serviceTier } : {}),
  };
}

/** Provider errors become typed AI errors; anything else (e.g. a ledger write) passes through. */
function finalError(err: unknown): unknown {
  return err instanceof ProviderError ? toAiError(err) : err;
}

/** Map what's left after retries to a typed, safe error. */
export function toAiError(err: unknown): AiError {
  if (isAiError(err)) return err;
  if (err instanceof ProviderError) {
    if (err.kind === "timeout")
      return new AiError("AI_TIMEOUT", "The AI provider timed out.", { kind: err.kind });
    if (err.kind === "aborted") return cancelled();
    return new AiError(
      "AI_PROVIDER_UNAVAILABLE",
      "The AI provider could not complete the request.",
      {
        kind: err.kind,
        ...(err.status ? { status: err.status } : {}),
      },
    );
  }
  return new AiError("AI_PROVIDER_UNAVAILABLE", "The AI provider could not complete the request.", {
    kind: "other",
  });
}

/** The schema's JSON size counts toward the input estimate (the provider sends it). */
function safeSchemaJson(schema: ZodType): string {
  try {
    return JSON.stringify(z.toJSONSchema(schema));
  } catch {
    return "";
  }
}

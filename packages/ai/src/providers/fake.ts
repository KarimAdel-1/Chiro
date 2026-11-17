import type {
  LlmProvider,
  ProviderRequest,
  ProviderResponse,
  ProviderStreamEvent,
  ToolCall,
  Usage,
} from "./types";
import { EMBEDDING_DIMENSIONS, ProviderError, type ProviderErrorKind } from "./types";

/**
 * Scripted provider for tests (spec 02 Req 12.1). Each call takes the next scripted step, or a
 * step matched by a predicate. Supports text/JSON answers, tool calls, invalid JSON, errors,
 * latency and cancellation. Never touches the network.
 */
export type FakeStep =
  | { kind: "json"; value: unknown; usage?: Partial<Usage> }
  | { kind: "text"; text: string; usage?: Partial<Usage> }
  | {
      kind: "tools";
      calls: { name: string; arguments: unknown; callId?: string }[];
      usage?: Partial<Usage>;
    }
  | { kind: "error"; error: ProviderErrorKind; status?: number }
  | { kind: "length"; text: string };

type Matched = {
  when: (req: ProviderRequest) => boolean;
  step: FakeStep | ((req: ProviderRequest) => FakeStep);
};

const DEFAULT_USAGE: Usage = {
  inputTokens: 100,
  cachedInputTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 50,
};

export class FakeLlmProvider implements LlmProvider {
  readonly name = "fake";
  readonly calls: ProviderRequest[] = [];
  readonly embedCalls: { model: string; input: string[]; dimensions: number }[] = [];
  private queue: FakeStep[] = [];
  private matchers: Matched[] = [];
  private seq = 0;

  /** `latencyMs` may depend on the request, to replay recorded provider delays (spec 06 task 31.4). */
  constructor(
    private readonly opts: { latencyMs?: number | ((req: ProviderRequest) => number) } = {},
  ) {}

  /** Append steps answered in order. */
  script(...steps: FakeStep[]): this {
    this.queue.push(...steps);
    return this;
  }

  /** Answer requests matching `when` (checked before the queue), e.g. per agent or model. */
  on(when: Matched["when"], step: Matched["step"]): this {
    this.matchers.push({ when, step });
    return this;
  }

  get remaining(): number {
    return this.queue.length;
  }

  private next(req: ProviderRequest): FakeStep {
    const m = this.matchers.find((x) => x.when(req));
    if (m) return typeof m.step === "function" ? m.step(req) : m.step;
    const step = this.queue.shift();
    if (!step) throw new Error("FakeLlmProvider: no scripted response left");
    return step;
  }

  private async wait(signal: AbortSignal, req?: ProviderRequest) {
    if (signal.aborted) throw new ProviderError("aborted");
    const ms =
      typeof this.opts.latencyMs === "function"
        ? req
          ? this.opts.latencyMs(req)
          : 0
        : this.opts.latencyMs;
    if (!ms) return;
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, ms);
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(t);
          reject(new ProviderError("aborted"));
        },
        { once: true },
      );
    });
  }

  async complete(req: ProviderRequest, signal: AbortSignal): Promise<ProviderResponse> {
    this.calls.push(
      structuredClone({
        ...req,
        output: req.output ? { name: req.output.name, schema: undefined } : undefined,
      }) as ProviderRequest,
    );
    await this.wait(signal, req);
    const step = this.next(req);
    const usage = (u?: Partial<Usage>): Usage => ({ ...DEFAULT_USAGE, ...u });
    switch (step.kind) {
      case "error":
        throw new ProviderError(step.error, step.status);
      case "json":
        return {
          model: req.model,
          text: JSON.stringify(step.value),
          toolCalls: [],
          finish: "stop",
          usage: usage(step.usage),
        };
      case "text":
        return {
          model: req.model,
          text: step.text,
          toolCalls: [],
          finish: "stop",
          usage: usage(step.usage),
        };
      case "length":
        return {
          model: req.model,
          text: step.text,
          toolCalls: [],
          finish: "length",
          usage: usage(),
        };
      case "tools": {
        const toolCalls: ToolCall[] = step.calls.map((c) => ({
          callId: c.callId ?? `call_${++this.seq}`,
          name: c.name,
          arguments: typeof c.arguments === "string" ? c.arguments : JSON.stringify(c.arguments),
        }));
        return {
          model: req.model,
          text: "",
          toolCalls,
          finish: "tool_calls",
          usage: usage(step.usage),
        };
      }
    }
  }

  async *stream(req: ProviderRequest, signal: AbortSignal): AsyncIterable<ProviderStreamEvent> {
    const res = await this.complete(req, signal);
    for (const word of res.text.split(/(?<=\s)/)) {
      if (signal.aborted) throw new ProviderError("aborted");
      yield { type: "text", delta: word };
    }
    yield { type: "done", model: res.model, usage: res.usage };
  }

  async embed(req: { model: string; input: string[]; dimensions: number }, signal: AbortSignal) {
    this.embedCalls.push({ ...req, input: [...req.input] });
    await this.wait(signal);
    return {
      vectors: req.input.map((t) => fakeEmbedding(t, req.dimensions)),
      usage: {
        inputTokens: req.input.reduce((n, t) => n + Math.ceil(t.length / 4), 0),
        cachedInputTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
      },
    };
  }
}

/**
 * Deterministic bag-of-words embedding: texts sharing words get similar vectors, so retrieval
 * tests behave sensibly without a model. Unit length.
 */
export function fakeEmbedding(text: string, dimensions = EMBEDDING_DIMENSIONS): number[] {
  const v = new Array<number>(dimensions).fill(0);
  for (const word of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    let h = 2166136261;
    for (let i = 0; i < word.length; i++) h = Math.imul(h ^ word.charCodeAt(i), 16777619);
    v[Math.abs(h) % dimensions]! += 1;
  }
  const norm = Math.hypot(...v) || 1;
  return v.map((x) => x / norm);
}

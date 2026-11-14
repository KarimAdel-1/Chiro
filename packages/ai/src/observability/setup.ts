import { context, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import {
  BatchSpanProcessor,
  SimpleSpanProcessor,
  TracerProvider,
  type SpanExporter,
} from "@opentelemetry/sdk-trace";

/**
 * Tracing setup (spec 02 Req 10.2, ADR-010). Exports over OTLP/HTTP to the self-hosted Langfuse
 * (its `/api/public/otel` endpoint, Basic auth from the project keys) or to any OTLP collector.
 * With nothing configured it registers nothing, so every span is a no-op.
 *
 * Spans carry only the allow-listed attributes in tracing.ts: IDs, counts, tiers, models, costs
 * and status. Prompt and response content isn't exported (a deliberate narrowing of the design,
 * which allowed content for self-hosted Langfuse: see decisions.md ADR-023).
 */

export type TracingEnv = {
  LANGFUSE_BASE_URL?: string;
  LANGFUSE_PUBLIC_KEY?: string;
  LANGFUSE_SECRET_KEY?: string;
  OTEL_EXPORTER_OTLP_ENDPOINT?: string;
};

export type TracingHandle = { enabled: boolean; shutdown(): Promise<void> };

const NOOP: TracingHandle = { enabled: false, shutdown: async () => {} };

/** Which exporter the env asks for, or null. Langfuse wins when both are set. */
export function tracingTarget(
  env: TracingEnv,
): { url: string; headers: Record<string, string>; kind: "langfuse" | "otlp" } | null {
  const trim = (s?: string) => (s?.trim() ? s.trim().replace(/\/+$/, "") : undefined);
  const base = trim(env.LANGFUSE_BASE_URL);
  const pub = env.LANGFUSE_PUBLIC_KEY?.trim();
  const secret = env.LANGFUSE_SECRET_KEY?.trim();
  if (base && pub && secret) {
    const auth = Buffer.from(`${pub}:${secret}`).toString("base64");
    return {
      kind: "langfuse",
      url: `${base}/api/public/otel/v1/traces`,
      headers: { Authorization: `Basic ${auth}` },
    };
  }
  const otlp = trim(env.OTEL_EXPORTER_OTLP_ENDPOINT);
  if (otlp) return { kind: "otlp", url: `${otlp}/v1/traces`, headers: {} };
  return null;
}

let active: TracingHandle | null = null;

/**
 * Register the global tracer provider once per process. `exporter` (tests) overrides the env and
 * exports each span synchronously.
 */
export function startTracing(opts: {
  serviceName: string;
  env: TracingEnv;
  exporter?: SpanExporter;
}): TracingHandle {
  if (active) return active;
  let processor;
  if (opts.exporter) {
    processor = new SimpleSpanProcessor({ exporter: opts.exporter });
  } else {
    const target = tracingTarget(opts.env);
    if (!target) return NOOP;
    processor = new BatchSpanProcessor({
      exporter: new OTLPTraceExporter({ url: target.url, headers: target.headers }),
    });
  }
  const provider = new TracerProvider({
    resource: resourceFromAttributes({ "service.name": opts.serviceName }),
    spanProcessors: [processor],
  });
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  trace.setGlobalTracerProvider(provider);
  active = {
    enabled: true,
    shutdown: async () => {
      await provider.shutdown();
      trace.disable();
      context.disable();
      active = null;
    },
  };
  return active;
}

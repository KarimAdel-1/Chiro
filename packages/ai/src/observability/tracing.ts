import { SpanStatusCode, trace, type Span } from "@opentelemetry/api";

/**
 * OpenTelemetry spans for the AI engine (spec 02 Req 10, design.md "Observability"). With no SDK
 * registered, the API is a no-op. Attributes are limited to this allow-list of IDs, counts and
 * labels, so prompts, outputs and candidate content can never become span attributes (Req 10.3).
 * (Task 10 adds the Langfuse exporter, which receives content only for self-hosted `llm.call` spans.)
 */
export type SpanAttributes = Partial<{
  "ai.workspace_id": string;
  "ai.workflow_run_id": string;
  "ai.workflow_type": string;
  "ai.node": string;
  "ai.agent_id": string;
  "ai.agent_version": number;
  "ai.prompt_id": string;
  "ai.prompt_version": number;
  "ai.tool_id": string;
  "ai.tier": string;
  "ai.model": string;
  "ai.attempt": number;
  "ai.fallback": boolean;
  "ai.repair": boolean;
  "ai.input_tokens": number;
  "ai.cached_input_tokens": number;
  "ai.output_tokens": number;
  "ai.cost_micros": number;
  "ai.latency_ms": number;
  "ai.status": string;
  "ai.error_code": string;
  "ai.batch_size": number;
  "ai.safety_checked": number;
  "ai.safety_blocked_blocklist": number;
  "ai.safety_blocked_classifier": number;
  "ai.safety_failed_closed": number;
}>;

export type SpanName =
  | "workflow.run"
  | "graph.node"
  | "agent.run"
  | "tool.call"
  | "llm.call"
  | "llm.embed"
  | "llm.stream"
  | "safety.check";

const tracer = () => trace.getTracer("@ii/ai");

function clean(attrs: SpanAttributes): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined) out[k] = v;
  return out;
}

export type AiSpan = { set(attrs: SpanAttributes): void };

/** Run `fn` inside a span; records the status and an error code (never the error message). */
export async function inSpan<T>(
  name: SpanName,
  attrs: SpanAttributes,
  fn: (span: AiSpan) => Promise<T>,
): Promise<T> {
  return tracer().startActiveSpan(name, { attributes: clean(attrs) }, async (span: Span) => {
    const handle: AiSpan = { set: (a) => span.setAttributes(clean(a)) };
    try {
      const out = await fn(handle);
      span.setStatus({ code: SpanStatusCode.OK });
      return out;
    } catch (err) {
      const code = (err as { code?: unknown }).code;
      span.setAttributes(clean({ "ai.error_code": typeof code === "string" ? code : "error" }));
      span.setStatus({ code: SpanStatusCode.ERROR });
      throw err;
    } finally {
      span.end();
    }
  });
}

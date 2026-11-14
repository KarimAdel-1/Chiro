import { listKbChunks } from "@ii/database";
import { Annotation, END, interrupt, Send, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";
import type { AgentDefinition } from "../../registry/agents";
import { parsePromptFile } from "../../registry/prompts";
import { checkGrounding, kbChunkLookup } from "../../safety/grounding";
import type { AgentExecutor } from "../executor";
import { withDegraded } from "../nodes";
import type { WorkflowDefinition } from "../runner";

/**
 * The spec 02 exit-gate workflow (design.md "Testing strategy"): load a knowledge document →
 * two agents in parallel (LangGraph `Send` fan-out, limited by the runner) → grounding validator
 * (drops points whose chunk or quote doesn't check out) → human approval interrupt → finish.
 * The "risks" agent degrades to a labelled placeholder if its provider fails; "strengths" doesn't.
 */

export const SAMPLE_AGENTS = ["sample.strengths", "sample.risks"] as const;

export const SAMPLE_PROMPT = parsePromptFile(
  `---
id: sample.summarise
version: 1
description: Extract cited points from a document (exit-gate fixture).
variables: focus
untrusted: chunks=document
---
You extract short points from a document. Every point cites a chunk ID and quotes it exactly.
<!-- input -->
Focus: {{focus}}
{{chunks}}
`,
  "sample",
);

const Point = z.object({ text: z.string().min(1), chunkId: z.string(), quote: z.string() });
const Output = z.object({ points: z.array(Point).max(10) });
const Input = z.object({
  focus: z.string(),
  chunks: z.array(z.object({ id: z.string(), text: z.string() })),
});

export const sampleAgents: AgentDefinition<z.infer<typeof Input>, z.infer<typeof Output>>[] =
  SAMPLE_AGENTS.map((id) => ({
    id,
    version: 1,
    description: `Exit-gate fixture agent (${id}).`,
    tier: "fast",
    prompt: { id: "sample.summarise", version: 1 },
    input: Input,
    output: Output,
    tools: [],
    maxIterations: 2,
    budget: { maxInputTokens: 20_000, maxOutputTokens: 400, maxCostUsd: 0.02 },
    timeoutMs: 10_000,
    retry: { maxAttempts: 1 },
    permissions: ["roles.read"],
    promptVariables: (i) => ({
      focus: i.focus,
      chunks: { id: "chunks", text: i.chunks.map((c) => `[${c.id}] ${c.text}`).join("\n") },
    }),
  }));

type SamplePoint = z.infer<typeof Point> & { agentId: string };

const State = Annotation.Root({
  documentId: Annotation<string>(),
  chunks: Annotation<{ id: string; text: string }[]>(),
  agentId: Annotation<string>(),
  points: Annotation<SamplePoint[]>({ reducer: (a, b) => a.concat(b), default: () => [] }),
  /** Points that passed grounding (set once by the `ground` node). */
  grounded: Annotation<SamplePoint[]>(),
  degraded: Annotation<string[]>({ reducer: (a, b) => a.concat(b), default: () => [] }),
  dropped: Annotation<number>(),
  decision: Annotation<"approved" | "rejected">(),
});
type S = typeof State.State;

const Approval = z.object({ approved: z.boolean() });

export type SampleHooks = {
  /** Called at the start of each node, e.g. to count runs or force a failure in tests. */
  onNode?: (node: string, agentId?: string) => void;
};

export function sampleWorkflow(
  executor: AgentExecutor,
  hooks: SampleHooks = {},
): WorkflowDefinition<{ documentId: string }> {
  return {
    type: "sample.review",
    input: z.object({ documentId: z.uuid() }),
    budgetUsd: 0.1,
    maxConcurrency: 1,
    // Tests read the final state from the checkpoint.
    retainCheckpoints: true,
    build(runtime, checkpointer) {
      const assess = async (s: S): Promise<Partial<S>> => {
        hooks.onNode?.("assess", s.agentId);
        const res = await runtime.limit(() =>
          executor.run<z.infer<typeof Output>>(
            s.agentId,
            { focus: s.agentId, chunks: s.chunks },
            runtime.agentContext,
          ),
        );
        return { points: res.output.points.map((p) => ({ ...p, agentId: s.agentId })) };
      };
      const assessNode = async (s: S): Promise<Partial<S>> =>
        s.agentId === "sample.risks"
          ? withDegraded(assess, (code): Partial<S> => ({
              degraded: [`${s.agentId}: not assessed (${code})`],
            }))(s)
          : assess(s);

      return new StateGraph(State)
        .addNode("load", async (s: S): Promise<Partial<S>> => {
          hooks.onNode?.("load");
          const chunks = await runtime.withScope((scope) => listKbChunks(scope, s.documentId));
          return { chunks: chunks.map((c) => ({ id: c.id, text: c.text })) };
        })
        .addNode("assess", assessNode)
        .addNode("ground", async (s: S): Promise<Partial<S>> => {
          hooks.onNode?.("ground");
          const problems = await checkGrounding(
            s.points.map((p) => ({ kind: "chunk" as const, id: p.chunkId, quote: p.quote })),
            { chunk: kbChunkLookup(runtime.withScope) },
          );
          const bad = new Set(problems.map((p) => p.index));
          return { grounded: s.points.filter((_, i) => !bad.has(i)), dropped: bad.size };
        })
        .addNode("approve", async (s: S): Promise<Partial<S>> => {
          hooks.onNode?.("approve");
          const answer = Approval.parse(
            interrupt({ kind: "approve_summary", points: s.grounded.length }),
          );
          return { decision: answer.approved ? "approved" : "rejected" };
        })
        .addNode("finish", async (): Promise<Partial<S>> => {
          hooks.onNode?.("finish");
          return {};
        })
        .addEdge(START, "load")
        .addConditionalEdges("load", (s: S) =>
          SAMPLE_AGENTS.map((agentId) => new Send("assess", { chunks: s.chunks, agentId })),
        )
        .addEdge("assess", "ground")
        .addEdge("ground", "approve")
        .addEdge("approve", "finish")
        .addEdge("finish", END)
        .compile({ checkpointer });
    },
  };
}

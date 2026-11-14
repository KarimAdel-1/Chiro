import { randomBytes } from "node:crypto";
import {
  findAiProfileForChecksum,
  getDocument,
  hasAiProfileForDocument,
  insertProfile,
  recordAudit,
} from "@ii/database";
import { CandidateProfileData, type ProfileFact } from "@ii/validation";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";
import type { AgentDefinition } from "../registry/agents";
import type { AgentExecutor } from "../runtime/executor";
import { WorkflowError } from "../runtime/nodes";
import type { WorkflowDefinition } from "../runtime/runner";
import { checkBlocklist, normalise } from "../safety/blocklist";
import { locateQuote } from "../safety/locate";
import { WORKFLOW_SPECS } from "./specs";

/**
 * AI CV parsing (spec 04 Req 8.4–8.7): extracted text → `candidates.cv_parser` → every fact
 * located in the CV by code (unmatched facts dropped) → personal details dropped → a profile
 * version with `origin = ai`. Cached by file checksum within the workspace.
 */

/** Longest CV text sent to the model (a long CV is under 20,000 characters). */
export const MAX_CV_CHARS = 40_000;

const Quoted = z.object({ text: z.string().min(1).max(500), quote: z.string().min(1).max(600) });
export const ParsedCv = z.object({
  headline: Quoted.nullable(),
  summary: Quoted.nullable(),
  skills: z.array(Quoted).max(60),
  experience: z
    .array(
      z.object({
        company: Quoted,
        title: Quoted,
        start: z.string().max(20).nullable(),
        end: z.string().max(20).nullable(),
        points: z.array(Quoted).max(12),
      }),
    )
    .max(20),
  education: z
    .array(
      z.object({
        institution: Quoted,
        qualification: Quoted.nullable(),
        end: z.string().max(20).nullable(),
      }),
    )
    .max(10),
  claims: z.array(Quoted).max(15),
});
export type ParsedCv = z.infer<typeof ParsedCv>;

const ParserInput = z.object({ cvText: z.string().min(1) });

export const CV_PARSER = { id: "candidates.cv_parser", version: 1 } as const;

export const cvParserAgent: AgentDefinition<z.infer<typeof ParserInput>, ParsedCv> = {
  ...CV_PARSER,
  description: "Structures a CV into a profile whose facts quote the CV.",
  tier: "balanced",
  prompt: { id: "cv.parse", version: 1 },
  input: ParserInput,
  output: ParsedCv,
  tools: [],
  maxIterations: 1,
  budget: { maxInputTokens: 20_000, maxOutputTokens: 8_000, maxCostUsd: 0.15 },
  timeoutMs: 150_000,
  retry: { maxAttempts: 2 },
  // Runs for an upload, as a system job: no user permission to check.
  permissions: [],
  promptVariables: (i) => ({ cv_text: { id: "cv", text: i.cvText } }),
};

export type GroundCounts = { kept: number; droppedUnmatched: number; droppedPersonal: number };

const YEAR_MONTH = /^\d{4}(-(0[1-9]|1[0-2]))?$/;
const factId = () => `f_${randomBytes(6).toString("hex")}`;
const itemId = (prefix: string) => `${prefix}_${randomBytes(6).toString("hex")}`;

/**
 * Turn the model's output into `CandidateProfileData` (Req 8.5). Each quote must be found in the
 * CV; the span and quote stored are the exact CV slice. For points, claims, the headline and the
 * summary the fact text *is* that slice; for short names (skills, companies, titles) the model's
 * text is kept only if the slice contains it. Facts naming personal details are dropped.
 */
export function groundProfile(
  parsed: ParsedCv,
  cvText: string,
): { data: CandidateProfileData; counts: GroundCounts } {
  const counts: GroundCounts = { kept: 0, droppedUnmatched: 0, droppedPersonal: 0 };
  const fact = (
    q: { text: string; quote: string } | null,
    mode: "verbatim" | "name",
  ): ProfileFact | null => {
    if (!q) return null;
    const at = locateQuote(cvText, q.quote);
    if (!at) {
      counts.droppedUnmatched++;
      return null;
    }
    const name = q.text.trim();
    const text =
      mode === "name" && name && normalise(at.quote).includes(normalise(name)) ? name : at.quote;
    if (checkBlocklist(text, "report").blocked) {
      counts.droppedPersonal++;
      return null;
    }
    counts.kept++;
    return {
      id: factId(),
      text: text.slice(0, 2_000),
      source: { kind: "cv", charStart: at.start, charEnd: at.end, quote: at.quote.slice(0, 2_000) },
    };
  };
  const list = (qs: { text: string; quote: string }[], mode: "verbatim" | "name") =>
    qs.map((q) => fact(q, mode)).filter((f): f is ProfileFact => f !== null);
  const date = (d: string | null) => (d && YEAR_MONTH.test(d.trim()) ? d.trim() : undefined);

  const experience = parsed.experience.flatMap((e) => {
    const company = fact(e.company, "name");
    const title = fact(e.title, "name");
    if (!company || !title) return [];
    const end = e.end?.trim().toLowerCase() === "present" ? ("present" as const) : date(e.end);
    return [
      {
        id: itemId("x"),
        company,
        title,
        start: date(e.start),
        end,
        points: list(e.points, "verbatim"),
      },
    ];
  });
  const education = parsed.education.flatMap((e) => {
    const institution = fact(e.institution, "name");
    if (!institution) return [];
    return [
      {
        id: itemId("d"),
        institution,
        qualification: fact(e.qualification, "name") ?? undefined,
        end: date(e.end),
      },
    ];
  });
  const data = CandidateProfileData.parse({
    headline: fact(parsed.headline, "verbatim") ?? undefined,
    summary: fact(parsed.summary, "verbatim") ?? undefined,
    skills: list(parsed.skills, "name"),
    experience,
    education,
    claims: list(parsed.claims, "verbatim"),
  });
  return { data, counts };
}

const State = Annotation.Root({
  documentId: Annotation<string>(),
  candidateId: Annotation<string>(),
  cvText: Annotation<string>(),
  /** "exists": this document already has an AI profile; "cached": copied from the same file. */
  outcome: Annotation<"parse" | "exists" | "cached">(),
  cached: Annotation<{ data: Record<string, unknown>; fromProfileId: string } | null>(),
  parsed: Annotation<ParsedCv>(),
  profile: Annotation<CandidateProfileData>(),
  counts: Annotation<GroundCounts>(),
});
type S = typeof State.State;

export function cvParseWorkflow(deps: {
  executor: AgentExecutor;
}): WorkflowDefinition<{ documentId: string }> {
  return {
    ...WORKFLOW_SPECS["cv.parse"],
    build(runtime, checkpointer) {
      return new StateGraph(State)
        .addNode("load", async (s: S): Promise<Partial<S>> =>
          runtime.withScope(async (scope) => {
            const doc = await getDocument(scope, s.documentId);
            if (!doc) throw new WorkflowError("DOCUMENT_NOT_FOUND");
            if (doc.status !== "extracted" || !doc.extractedText)
              throw new WorkflowError("DOCUMENT_NOT_EXTRACTED");
            const base = { candidateId: doc.candidateId, cvText: doc.extractedText };
            if (await hasAiProfileForDocument(scope, doc.id))
              return { ...base, outcome: "exists", cached: null };
            const hit = await findAiProfileForChecksum(scope, {
              sha256: doc.sha256,
              extractedText: doc.extractedText,
              excludeDocumentId: doc.id,
            });
            return hit
              ? { ...base, outcome: "cached", cached: { data: hit.data, fromProfileId: hit.id } }
              : { ...base, outcome: "parse", cached: null };
          }),
        )
        .addNode("parse", async (s: S): Promise<Partial<S>> => {
          const res = await deps.executor.run<ParsedCv>(
            CV_PARSER.id,
            { cvText: s.cvText.slice(0, MAX_CV_CHARS) },
            runtime.agentContext,
          );
          return { parsed: res.output };
        })
        .addNode("ground", async (s: S): Promise<Partial<S>> => {
          const { data, counts } = groundProfile(s.parsed, s.cvText);
          if (counts.kept === 0) throw new WorkflowError("PROFILE_EMPTY");
          return { profile: data, counts };
        })
        .addNode("save", async (s: S): Promise<Partial<S>> => {
          const cached = s.outcome === "cached" && s.cached;
          const data = cached ? CandidateProfileData.parse(s.cached!.data) : s.profile;
          const counts = cached ? null : s.counts;
          await runtime.withScope(async (scope) => {
            if (await hasAiProfileForDocument(scope, s.documentId)) return; // idempotent retry
            const profile = await insertProfile(scope, {
              candidateId: s.candidateId,
              documentId: s.documentId,
              origin: "ai",
              data: data as Record<string, unknown>,
              parser: {
                agent: CV_PARSER.id,
                agentVersion: CV_PARSER.version,
                prompt: cvParserAgent.prompt.id,
                promptVersion: cvParserAgent.prompt.version,
                workflowRunId: runtime.runId,
                ...(cached ? { cachedFromProfileId: s.cached!.fromProfileId } : { ...counts }),
              },
            });
            await recordAudit(scope, {
              action: "candidate.profile_parsed",
              resourceType: "candidate_profile",
              resourceId: profile.id,
              metadata: {
                candidateId: s.candidateId,
                documentId: s.documentId,
                version: profile.version,
                fromCache: Boolean(cached),
                ...(counts ?? {}),
              },
            });
          });
          return {};
        })
        .addEdge(START, "load")
        .addConditionalEdges(
          "load",
          (s: S) => (s.outcome === "exists" ? END : s.outcome === "cached" ? "save" : "parse"),
          ["parse", "save", END],
        )
        .addEdge("parse", "ground")
        .addEdge("ground", "save")
        .addEdge("save", END)
        .compile({ checkpointer });
    },
  };
}

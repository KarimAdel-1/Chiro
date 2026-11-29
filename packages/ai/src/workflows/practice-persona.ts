import { randomBytes } from "node:crypto";
import { getRole, insertPersona, listPersonas, listRequirements, recordAudit } from "@ii/database";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import type { AgentExecutor } from "../runtime/executor";
import { WorkflowError } from "../runtime/nodes";
import type { WorkflowDefinition } from "../runtime/runner";
import type { SafetyFilter } from "../safety/classifier";
import { PRACTICE_PERSONA, type PersonaOutput } from "./copilot-agents";
import { WORKFLOW_SPECS } from "./specs";

/**
 * `practice.persona` (spec 06 Req 30.5, D17): a fictional persona with a synthetic CV for one
 * role, written once by an agent, validated, safety-checked and stored. Nothing comes from a real
 * candidate: the only input is the role.
 */

const State = Annotation.Root({
  roleId: Annotation<string>(),
  seniority: Annotation<string>(),
  personaId: Annotation<string | null>({ reducer: (_, b) => b, default: () => null }),
});
type S = typeof State.State;

const factId = () => `f_${randomBytes(8).toString("hex")}`;

/** A persona's synthetic CV in the `CandidateProfileData` shape with `ProfileFact` IDs. */
export function personaProfile(out: PersonaOutput) {
  const fact = (text: string) => ({
    id: factId(),
    text,
    source: { kind: "added" as const, by: "persona" },
  });
  return {
    headline: fact(out.cv.headline),
    summary: fact(out.cv.summary),
    skills: out.cv.skills.map(fact),
    experience: out.cv.experience.map((e, i) => ({
      id: `e_${i + 1}`,
      company: fact(e.company),
      title: fact(e.title),
      start: /^\d{4}-\d{2}$/.test(e.start) ? e.start : undefined,
      end: e.end === "present" || /^\d{4}-\d{2}$/.test(e.end) ? e.end : undefined,
      points: e.points.map(fact),
    })),
    education: out.cv.education.map((e, i) => ({
      id: `ed_${i + 1}`,
      institution: fact(e.institution),
      ...(e.qualification ? { qualification: fact(e.qualification) } : {}),
      ...(/^\d{4}(-\d{2})?$/.test(e.start) ? { start: e.start } : {}),
      ...(/^\d{4}(-(0[1-9]|1[0-2]))?$/.test(e.end) ? { end: e.end } : {}),
    })),
    // Shown on the simulated candidate's CV; not part of the parsed profile schema.
    languages: out.cv.languages.map((l) => ({ name: l.name, level: l.level })),
    certificates: out.cv.certificates.map(fact),
    claims: [],
  };
}

export function practicePersonaWorkflow(deps: {
  executor: AgentExecutor;
  safety: SafetyFilter;
}): WorkflowDefinition<{ roleId: string; seniority: string }> {
  return {
    ...WORKFLOW_SPECS["practice.persona"],
    build(runtime, checkpointer) {
      return new StateGraph(State)
        .addNode("generate", async (s: S): Promise<Partial<S>> => {
          const role = await runtime.withScope(async (scope) => {
            const r = await getRole(scope, s.roleId);
            if (!r) throw new WorkflowError("ROLE_NOT_FOUND");
            return {
              title: r.title,
              description: r.description,
              language: r.interviewLanguage,
              requirements: await listRequirements(scope, r.id),
              // Names already used for this role, so a new candidate gets a different one.
              takenNames: (await listPersonas(scope, r.id)).map((x) => x.name),
            };
          });
          const res = await deps.executor.run<PersonaOutput>(
            PRACTICE_PERSONA.id,
            {
              seniority: s.seniority,
              takenNames: role.takenNames,
              roleText: [
                `Title: ${role.title}`,
                role.description ? `Description: ${role.description}` : "",
                "Requirements:",
                ...role.requirements.map(
                  (r) => `- (${r.priority === "must" ? "must-have" : "nice to have"}) ${r.text}`,
                ),
              ]
                .filter(Boolean)
                .join("\n"),
            },
            // ADR-029: the persona's CV and profile in the role's interview language.
            { ...runtime.agentContext, language: role.language },
          );
          const out = res.output;
          const texts = [
            out.background,
            ...out.strengths,
            ...out.gaps,
            out.cv.summary,
            ...out.cv.experience.flatMap((e) => e.points),
            ...out.scriptedAnswers,
          ];
          const { verdicts } = await deps.safety.check(texts, "report", {
            workspace: runtime.workspace,
            workflowRunId: runtime.runId,
            budget: runtime.budget,
            signal: runtime.signal,
          });
          if (!verdicts.every((v) => v.allowed)) throw new WorkflowError("PERSONA_BLOCKED");
          const persona = await runtime.withScope(async (scope) => {
            const p = await insertPersona(scope, {
              roleId: s.roleId,
              name: out.name,
              seniority: out.seniority,
              background: out.background,
              strengths: out.strengths,
              gaps: out.gaps,
              profile: personaProfile(out),
              scriptedAnswers: out.scriptedAnswers,
              origin: "generated",
              createdBy: runtime.workspace.userId,
            });
            await recordAudit(scope, {
              action: "practice.persona_created",
              resourceType: "practice_persona",
              resourceId: p.id,
            });
            return p;
          });
          return { personaId: persona.id };
        })
        .addEdge(START, "generate")
        .addEdge("generate", END)
        .compile({ checkpointer });
    },
  };
}

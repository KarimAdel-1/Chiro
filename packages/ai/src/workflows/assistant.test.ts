import { describe, expect, it } from "vitest";
import { PROMPTS_DIR } from "../index";
import { AgentRegistry } from "../registry/agents";
import { loadPromptRegistry } from "../registry/prompts";
import { ToolRegistry } from "../registry/tools";
import { assistantAgent, assistantTools, AssistantOutput } from "./assistant";

/** ADR-034: Ask Copilot's agent, tools and prompt pass the registry's startup checks. */
describe("Ask Copilot (ADR-034)", () => {
  const visibility = {
    roles: ["r1"],
    reports: { kind: "roles" as const, roleIds: ["r1"] },
    reportsApprovedOnly: true,
  };

  it("registers with read-only, permissioned tools", () => {
    const prompts = loadPromptRegistry(PROMPTS_DIR);
    const tools = new ToolRegistry(assistantTools(visibility));
    expect(() => new AgentRegistry([assistantAgent], { prompts, tools })).not.toThrow();
    for (const t of assistantTools(visibility)) {
      expect(t.sideEffects).toBe(false);
      expect(["candidates.read", "roles.read"]).toContain(t.permission);
    }
  });

  it("renders the conversation as data, with the fairness rules in the instructions", () => {
    const prompts = loadPromptRegistry(PROMPTS_DIR);
    const r = prompts.render(
      assistantAgent.prompt.id,
      assistantAgent.prompt.version,
      assistantAgent.promptVariables!({ today: "2026-11-29", conversation: "Recruiter: hi" }),
    );
    expect(r.instructions).toMatch(/Never rank candidates/);
    expect(r.input).toContain('<data source="document"');
    expect(r.input).toContain("2026-11-29");
  });

  it("has no ranking or recommendation field in its output", () => {
    const keys = Object.keys(AssistantOutput.shape);
    expect(keys).toEqual(["answer", "candidates", "actions"]);
  });
});

describe("prompt caching (ADR-035)", () => {
  it("marks where the stable part of a rendered input ends", () => {
    const prompts = loadPromptRegistry(PROMPTS_DIR);
    const vars = {
      company_rules: "- be kind",
      request: "Suggest the next questions.",
      targets: { id: "targets", text: "- r1 TypeScript" },
      cv_facts: { id: "cv-facts", text: "- f_1: Built a design system" },
      plan: { id: "plan", text: "(no plan yet)" },
      transcript: { id: "transcript", text: "[s1 00:01] candidate: hello" },
    };
    const r = prompts.render("copilot.suggest", 2, vars, { cacheBefore: "transcript" });
    expect(r.stableInputChars).toBeGreaterThan(0);
    const stable = r.input.slice(0, r.stableInputChars);
    expect(stable).toContain("Built a design system");
    expect(stable).not.toContain("hello");
    expect(r.input.slice(r.stableInputChars)).toContain("hello");
    // The same text and hash as without caching: prompt versions and evals don't change.
    const plain = prompts.render("copilot.suggest", 2, vars);
    expect(plain.input).toBe(r.input);
    expect(plain.hash).toBe(r.hash);
    expect(plain.stableInputChars).toBeUndefined();
  });
});

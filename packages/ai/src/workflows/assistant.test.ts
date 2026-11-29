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

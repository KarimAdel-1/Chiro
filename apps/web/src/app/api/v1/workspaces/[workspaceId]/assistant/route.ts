import { resolve } from "node:path";
import { getApplication, getCandidate, listStages } from "@ii/database";
import { can, errors } from "@ii/shared";
import { z } from "zod";
import { aiEnabled } from "@/server/ai";
import { withApi, workspaceParams } from "@/server/api/with-api";
import { getDb } from "@/server/db";
import { rateLimit } from "@/server/rate-limit";
import { interviewViewer } from "@/server/services/interview-access";
import { visibleRoleIds } from "@/server/services/visibility";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const Body = z.object({
  messages: z
    .array(
      z.object({ from: z.enum(["you", "copilot"]), text: z.string().trim().min(1).max(4_000) }),
    )
    .min(1)
    .max(20),
});

/** The prompts ship with the app's source (the image copies the repository). */
const PROMPTS_DIR =
  process.env.AI_PROMPTS_DIR ?? resolve(process.cwd(), "../../packages/ai/prompts");

const UUID = z.uuid();

/**
 * Ask Copilot (ADR-034). The asker's visibility is decided here (roles they're assigned to,
 * reports they may read) and the agent's tools are bound to it. What comes back is checked
 * again: links only to candidates this person can open, moves only to real stages of
 * applications they can see, and only for people allowed to move candidates.
 */
export const POST = withApi({
  permission: "candidates.read",
  params: workspaceParams,
  body: Body,
  handler: async ({ scope, workspace, body, requestId }) => {
    if (!aiEnabled()) throw errors.aiNotConfigured();
    if (body.messages.at(-1)!.from !== "you") throw errors.validation({ in: "body", issues: [] });
    rateLimit(`assistant:${scope.ctx.userId}`, 12, 60_000);
    const roles = await visibleRoleIds(scope, workspace.role);
    const reports = await interviewViewer(scope, workspace.role);
    const { ask } = await import("@ii/ai/assistant");
    const res = await ask({
      db: getDb(),
      env: process.env,
      promptsDir: PROMPTS_DIR,
      workspace: { workspaceId: scope.ctx.workspaceId, userId: scope.ctx.userId },
      role: workspace.role,
      visibility: { roles, reports, reportsApprovedOnly: workspace.role === "hiring_manager" },
      messages: body.messages,
      requestId,
    });
    if (!res.ok) {
      if (res.code === "BUDGET_EXCEEDED" || res.code === "AI_LIMIT_EXCEEDED")
        throw errors.rateLimited(60_000);
      return { ok: false as const, code: res.code };
    }
    const out = res.output;
    const stages = await listStages(scope);
    const canMove = can(workspace.role, "pipeline.move");
    const actions = [];
    for (const a of out.actions) {
      if (!canMove || !UUID.safeParse(a.applicationId).success) continue;
      const app = await getApplication(scope, a.applicationId, roles);
      const stage = stages.find((s) => s.key === a.toStageKey);
      if (!app || !stage || app.stageId === stage.id) continue;
      actions.push({
        kind: "move_stage" as const,
        applicationId: app.id,
        candidateName: a.candidateName,
        toStageId: stage.id,
        toStageLabel: stage.label,
        reason: a.reason,
      });
    }
    const candidates = [];
    for (const c of out.candidates) {
      if (!UUID.safeParse(c.candidateId).success) continue;
      if (await getCandidate(scope, c.candidateId, roles))
        candidates.push({ candidateId: c.candidateId, name: c.name, note: c.note });
    }
    return { ok: true as const, answer: out.answer, candidates, actions };
  },
});

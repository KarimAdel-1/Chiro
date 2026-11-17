import { CreatePersonaBody, PersonaListQuery } from "@ii/validation";
import { getRole } from "@ii/database";
import { errors } from "@ii/shared";
import { created, withApi, workspaceParams } from "@/server/api/with-api";
import { getWorkflowStarter, mapAiStartError } from "@/server/ai";
import {
  listPracticePersonas,
  practiceAvailable,
  practiceRoleIds,
} from "@/server/services/practice";

export const dynamic = "force-dynamic";

/** Personas for a role the member may practise for (spec 06 Req 30.1). Fictional only (D17). */
export const GET = withApi({
  permission: "practice.run",
  params: workspaceParams,
  query: PersonaListQuery,
  handler: async ({ scope, workspace, query }) => ({
    personas: await listPracticePersonas(scope, workspace.role, query.roleId),
  }),
});

/** Start the `practice.persona` workflow for a role (Req 30.5). Takes a role and a seniority only. */
export const POST = withApi({
  permission: "practice.run",
  params: workspaceParams,
  body: CreatePersonaBody,
  handler: async ({ scope, workspace, user, body }) => {
    const allowed = await practiceRoleIds(scope, workspace.role);
    if (allowed !== null && !allowed.includes(body.roleId)) throw errors.notFound("Role");
    if (!(await getRole(scope, body.roleId))) throw errors.notFound("Role");
    if (!practiceAvailable()) throw errors.aiNotConfigured();
    const { run } = await getWorkflowStarter()
      .start(
        { workspaceId: workspace.id, userId: user.id },
        "practice.persona",
        { roleId: body.roleId, seniority: body.seniority },
        { idempotencyKey: `persona:${body.roleId}:${body.seniority}:${Date.now()}` },
      )
      .catch(mapAiStartError);
    return created({ runId: run.id });
  },
});

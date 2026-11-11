import { AuditQuery } from "@ii/validation";
import { withApi, workspaceParams } from "@/server/api/with-api";
import { listAudit } from "@/server/services/audit";

export const dynamic = "force-dynamic";

/** Owners only (audit.read). Newest first, cursor-paginated (Req 9.5). */
export const GET = withApi({
  permission: "audit.read",
  params: workspaceParams,
  query: AuditQuery,
  handler: async ({ scope, query }) => listAudit(scope, query),
});

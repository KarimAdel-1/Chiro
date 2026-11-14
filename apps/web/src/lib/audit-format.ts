/** Plain-language descriptions of audit events, shared by the server page and "load more". */

type EventLike = { action: string; metadata: Record<string, unknown> };

const ROLE: Record<string, string> = {
  owner: "Owner",
  recruiter: "Recruiter",
  hiring_manager: "Hiring manager",
  interviewer: "Interviewer",
};
const role = (v: unknown) => (typeof v === "string" ? (ROLE[v] ?? v) : "a role");
const text = (v: unknown) => (typeof v === "string" ? v : "");

export function describeAuditEvent(e: EventLike): string {
  const m = e.metadata;
  switch (e.action) {
    case "workspace.created":
      return "created the workspace";
    case "workspace.renamed":
      return `renamed the workspace from “${text(m.from)}” to “${text(m.to)}”`;
    case "invitation.created":
      return `invited ${text(m.invitedEmail)} as ${role(m.role)}`;
    case "invitation.revoked":
      return `revoked the invitation for ${text(m.invitedEmail)}`;
    case "invitation.accepted":
      return `joined as ${role(m.role)} by accepting an invitation`;
    case "member.role_changed":
      return `changed a member's role from ${role(m.from)} to ${role(m.to)}`;
    case "member.removed":
      return `removed a member (${role(m.role)})`;
    // Spec 04: metadata holds IDs, counts and field names only, so these stay generic.
    case "pipeline.stages_updated":
      return "updated the pipeline stages";
    case "role.created":
      return "created a role";
    case "role.updated":
      return "edited a role";
    case "role.requirements_updated":
      return "updated a role's requirements";
    case "rubric.version_created":
      return `started rubric version ${typeof m.version === "number" ? m.version : ""}`.trim();
    case "rubric.draft_saved":
      return "saved a rubric draft";
    case "rubric.published":
      return "published a rubric version";
    case "candidate.created":
      return "added a candidate";
    case "candidate.updated":
      return "edited a candidate";
    case "candidate.deleted":
      return "deleted a candidate and their files";
    case "application.created":
      return "applied a candidate to a role";
    case "application.stage_changed":
      return "moved a candidate to another stage";
    case "application.note_added":
      return "added a note to an application";
    case "document.uploaded":
      return "uploaded a CV";
    case "document.viewed":
      return "viewed an original CV";
    default:
      return e.action;
  }
}

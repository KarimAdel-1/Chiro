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
    default:
      return e.action;
  }
}

import { ROLES } from "@ii/shared";
import { z } from "zod";

/** API contracts for members, invitations and the audit log (Phase 0, Req 6 and 9). */

export const roleSchema = z.enum(ROLES);

export const InviteMemberInput = z.object({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email("Enter a valid email address")),
  role: roleSchema,
});
export type InviteMemberInput = z.infer<typeof InviteMemberInput>;

export const ChangeRoleInput = z.object({ role: roleSchema });
export type ChangeRoleInput = z.infer<typeof ChangeRoleInput>;

/** Raw invitation tokens are 32 random bytes, base64url (43 chars). */
export const AcceptInvitationInput = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/, "Invalid invitation link"),
});
export type AcceptInvitationInput = z.infer<typeof AcceptInvitationInput>;

export const AuditQuery = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type AuditQuery = z.infer<typeof AuditQuery>;

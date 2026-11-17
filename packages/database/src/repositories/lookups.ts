import { sql } from "drizzle-orm";
import type { Role } from "@ii/shared";
import type { Database } from "../client";

/**
 * Unscoped lookups. Each wraps one SECURITY DEFINER function from migration 0001 and is the
 * only sanctioned way to read across workspaces. Callers pass the AUTHENTICATED user's ID only.
 */

export async function upsertUser(
  db: Database,
  input: { authProviderId: string; email: string; displayName?: string | null },
): Promise<string> {
  const res = await db.execute<{ id: string }>(
    sql`SELECT app.upsert_user(${input.authProviderId}, ${input.email}, ${input.displayName ?? null}) AS id`,
  );
  const id = res.rows[0]?.id;
  if (!id) throw new Error("upsert_user returned no id");
  return id;
}

export type MyWorkspace = { workspaceId: string; name: string; slug: string; role: Role };

export async function listMyWorkspaces(db: Database, userId: string): Promise<MyWorkspace[]> {
  const res = await db.execute<{ workspace_id: string; name: string; slug: string; role: Role }>(
    sql`SELECT * FROM app.list_my_workspaces(${userId}::uuid)`,
  );
  return res.rows.map((r) => ({
    workspaceId: r.workspace_id,
    name: r.name,
    slug: r.slug,
    role: r.role,
  }));
}

export type Membership = { membershipId: string; role: Role };

export async function getMembership(
  db: Database,
  userId: string,
  workspaceId: string,
): Promise<Membership | null> {
  const res = await db.execute<{ membership_id: string; role: Role }>(
    sql`SELECT * FROM app.get_membership(${userId}::uuid, ${workspaceId}::uuid)`,
  );
  const row = res.rows[0];
  return row ? { membershipId: row.membership_id, role: row.role } : null;
}

export type InvitationLookup = {
  id: string;
  workspaceId: string;
  email: string;
  role: Role;
  expiresAt: Date;
  acceptedAt: Date | null;
  revokedAt: Date | null;
};

export async function findInvitationByTokenHash(
  db: Database,
  tokenHash: string,
): Promise<InvitationLookup | null> {
  const res = await db.execute<{
    id: string;
    workspace_id: string;
    email: string;
    role: Role;
    expires_at: Date;
    accepted_at: Date | null;
    revoked_at: Date | null;
  }>(sql`SELECT * FROM app.find_invitation_by_token_hash(${tokenHash})`);
  const r = res.rows[0];
  if (!r) return null;
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    email: r.email,
    role: r.role,
    expiresAt: new Date(r.expires_at),
    acceptedAt: r.accepted_at ? new Date(r.accepted_at) : null,
    revokedAt: r.revoked_at ? new Date(r.revoked_at) : null,
  };
}

/**
 * Every workspace's ID, for scheduled sweeps (spec 06). IDs only, through the narrow definer
 * function of migration 0014; the sweep then enters each workspace with withWorkspace().
 */
export async function listWorkspaceIds(db: Database): Promise<string[]> {
  const res = await db.execute<{ id: string }>(sql`SELECT app.list_workspace_ids() AS id`);
  return res.rows.map((r) => r.id);
}

import { randomUUID } from "node:crypto";
import {
  insertMembership,
  listMembers,
  upsertUser,
  withWorkspace,
  type Database,
} from "@ii/database";
import { ROLES, type Role } from "@ii/shared";
import * as workspacesRoute from "@/app/api/v1/workspaces/route";
import type { RouteHandler } from "@/server/api/with-api";
import { testAuthHeaders } from "@/server/auth/test-auth-service";

export type TestUser = { authProviderId: string; email: string; name: string; verified?: boolean };

export function newUser(label = "user"): TestUser {
  const id = randomUUID().slice(0, 8);
  return { authProviderId: `test|${label}-${id}`, email: `${label}-${id}@test.dev`, name: label };
}

type CallOptions = {
  as?: TestUser;
  method?: string;
  path?: string;
  params?: Record<string, string>;
  body?: unknown;
  headers?: Record<string, string>;
};

/** Call a route handler the way Next.js does, without a server. */
export async function call(handler: RouteHandler, opts: CallOptions = {}) {
  const headers: Record<string, string> = { ...opts.headers };
  if (opts.as) {
    const { verified, ...who } = opts.as;
    Object.assign(headers, testAuthHeaders({ ...who, emailVerified: verified ?? true }));
  }
  if (opts.body !== undefined) headers["content-type"] ??= "application/json";
  const req = new Request(`http://localhost:3000${opts.path ?? "/api/v1/test"}`, {
    method: opts.method ?? "GET",
    headers,
    body:
      opts.body === undefined
        ? undefined
        : typeof opts.body === "string" || opts.body instanceof Uint8Array
          ? (opts.body as BodyInit)
          : JSON.stringify(opts.body),
  });
  const res = await handler(req, { params: Promise.resolve(opts.params ?? {}) });
  const text = await res.text();
  return {
    status: res.status,
    headers: res.headers,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test responses are inspected loosely
    body: (text ? parseBody(text, res.headers.get("content-type")) : null) as any,
  };
}

/** JSON bodies parsed; anything else (a PDF download) kept as text. */
const parseBody = (text: string, type: string | null): unknown =>
  type && !type.includes("json") ? text : JSON.parse(text);

// ---------------------------------------------------------------------------------------------
// Fixtures

export type Member = TestUser & { userId: string; membershipId: string; role: Role };
export type WorkspaceFixture = { id: string; slug: string; members: Record<Role, Member> };

/**
 * A workspace created through the API by its owner, plus one member of every other role added
 * directly (invitations are tested separately).
 */
export async function makeWorkspace(db: Database, label: string): Promise<WorkspaceFixture> {
  const owner = newUser(`${label}-owner`);
  const res = await call(workspacesRoute.POST, {
    as: owner,
    method: "POST",
    body: { name: `${label} Workspace` },
  });
  if (res.status !== 201) throw new Error(`fixture: create workspace failed (${res.status})`);
  const id: string = res.body.workspace.id;
  const members = {} as Record<Role, Member>;
  for (const role of ROLES) {
    const user = role === "owner" ? owner : newUser(`${label}-${role}`);
    const userId = await upsertUser(db, { ...user, displayName: user.name });
    const membershipId = await withWorkspace(db, { workspaceId: id, userId: null }, async (s) => {
      if (role === "owner") {
        return (await listMembers(s)).find((m) => m.userId === userId)!.membershipId;
      }
      return (await insertMembership(s, { userId, role })).id;
    });
    members[role] = { ...user, userId, membershipId, role };
  }
  return { id, slug: res.body.workspace.slug, members };
}

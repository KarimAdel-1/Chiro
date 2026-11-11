import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createDatabase,
  getWorkspace,
  listAuditEvents,
  listMembers,
  listPendingInvitations,
  withWorkspace,
} from "@ii/database";
import { can, type Permission } from "@ii/shared";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import * as audit from "@/app/api/v1/workspaces/[workspaceId]/audit-events/route";
import * as invitation from "@/app/api/v1/workspaces/[workspaceId]/invitations/[invitationId]/route";
import * as invitations from "@/app/api/v1/workspaces/[workspaceId]/invitations/route";
import * as member from "@/app/api/v1/workspaces/[workspaceId]/members/[membershipId]/route";
import * as members from "@/app/api/v1/workspaces/[workspaceId]/members/route";
import * as workspace from "@/app/api/v1/workspaces/[workspaceId]/route";
import type { RouteHandler } from "@/server/api/with-api";
import { setMailerForTests } from "@/server/email";
import { MemoryMailer } from "@/server/email/mailer";
import { call, makeWorkspace, newUser, type TestUser, type WorkspaceFixture } from "./helpers";

/**
 * Task 7 / Req 8.5: tenant isolation for EVERY workspace-scoped endpoint.
 *  - a member of A using B's IDs gets 404 and B is unchanged;
 *  - a member of A using A's workspace with B's resource IDs gets 404 and B is unchanged;
 *  - a non-member gets 404;
 *  - a member of B without the permission gets 403.
 */

const urls = inject("db");
const app = createDatabase(urls.appUrl, { max: 4 });

let A: WorkspaceFixture;
let B: WorkspaceFixture;
let bInvitationId: string;

type Ids = { workspaceId: string; membershipId: string; invitationId: string };

type Endpoint = {
  /** Route file (relative to app/api/v1) and method: used to prove the table is complete. */
  route: string;
  method: "GET" | "POST" | "PATCH" | "DELETE";
  handler: RouteHandler;
  permission: Permission;
  params: (ids: Ids) => Record<string, string>;
  body?: () => unknown;
  /** Uses resource IDs beyond the workspace (so "A's workspace + B's resource" applies). */
  hasResource?: boolean;
};

const endpoints: Endpoint[] = [
  {
    route: "workspaces/[workspaceId]/route.ts",
    method: "GET",
    handler: workspace.GET,
    permission: "workspace.read",
    params: (i) => ({ workspaceId: i.workspaceId }),
  },
  {
    route: "workspaces/[workspaceId]/route.ts",
    method: "PATCH",
    handler: workspace.PATCH,
    permission: "workspace.update",
    params: (i) => ({ workspaceId: i.workspaceId }),
    body: () => ({ name: "Taken Over" }),
  },
  {
    route: "workspaces/[workspaceId]/members/route.ts",
    method: "GET",
    handler: members.GET,
    permission: "members.read",
    params: (i) => ({ workspaceId: i.workspaceId }),
  },
  {
    route: "workspaces/[workspaceId]/members/[membershipId]/route.ts",
    method: "PATCH",
    handler: member.PATCH,
    permission: "members.update_role",
    params: (i) => ({ workspaceId: i.workspaceId, membershipId: i.membershipId }),
    body: () => ({ role: "owner" }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/members/[membershipId]/route.ts",
    method: "DELETE",
    handler: member.DELETE,
    permission: "members.remove",
    params: (i) => ({ workspaceId: i.workspaceId, membershipId: i.membershipId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/invitations/route.ts",
    method: "GET",
    handler: invitations.GET,
    permission: "members.invite",
    params: (i) => ({ workspaceId: i.workspaceId }),
  },
  {
    route: "workspaces/[workspaceId]/invitations/route.ts",
    method: "POST",
    handler: invitations.POST,
    permission: "members.invite",
    params: (i) => ({ workspaceId: i.workspaceId }),
    body: () => ({ email: newUser("intruder-invite").email, role: "owner" }),
  },
  {
    route: "workspaces/[workspaceId]/invitations/[invitationId]/route.ts",
    method: "DELETE",
    handler: invitation.DELETE,
    permission: "invitations.revoke",
    params: (i) => ({ workspaceId: i.workspaceId, invitationId: i.invitationId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/audit-events/route.ts",
    method: "GET",
    handler: audit.GET,
    permission: "audit.read",
    params: (i) => ({ workspaceId: i.workspaceId }),
  },
];

/** Everything about B that an attack could change. */
async function snapshotB() {
  return withWorkspace(app.db, { workspaceId: B.id, userId: null }, async (s) => ({
    name: (await getWorkspace(s))?.name,
    members: (await listMembers(s)).map((m) => `${m.membershipId}:${m.role}`).sort(),
    invitations: (await listPendingInvitations(s)).map((i) => i.id).sort(),
    audit: (await listAuditEvents(s, { limit: 200 })).events.length,
  }));
}

function run(ep: Endpoint, as: TestUser, ids: Ids) {
  return call(ep.handler, {
    as,
    method: ep.method,
    params: ep.params(ids),
    body: ep.body?.(),
  });
}

beforeAll(async () => {
  setMailerForTests(new MemoryMailer());
  A = await makeWorkspace(app.db, "tenant-a");
  B = await makeWorkspace(app.db, "tenant-b");
  const inv = await call(invitations.POST, {
    as: B.members.owner,
    method: "POST",
    params: { workspaceId: B.id },
    body: { email: newUser("b-invitee").email, role: "interviewer" },
  });
  bInvitationId = inv.body.invitation.id;
});

afterAll(async () => {
  await app.close();
});

const bIds = (): Ids => ({
  workspaceId: B.id,
  membershipId: B.members.recruiter.membershipId,
  invitationId: bInvitationId,
});

describe("tenant isolation", () => {
  it("covers every workspace-scoped route and method", async () => {
    const root = fileURLToPath(new URL("../src/app/api/v1", import.meta.url));
    const found: string[] = [];
    async function walk(dir: string) {
      for (const e of await readdir(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) await walk(p);
        else if (e.name === "route.ts") {
          const src = await readFile(p, "utf8");
          if (!/permission:/.test(src)) continue; // authenticated-only routes have no workspace
          for (const m of src.matchAll(/export const (GET|POST|PATCH|PUT|DELETE)\b/g)) {
            found.push(`${m[1]} ${relative(root, p).replaceAll("\\", "/")}`);
          }
        }
      }
    }
    await walk(root);
    const tested = endpoints.map((e) => `${e.method} ${e.route}`);
    expect(found.sort()).toEqual([...new Set(tested)].sort());
  });

  for (const ep of endpoints) {
    describe(`${ep.method} ${ep.route}`, () => {
      it("member of A using B's IDs → 404, B unchanged", async () => {
        const before = await snapshotB();
        const res = await run(ep, A.members.owner, bIds());
        expect(res.status).toBe(404);
        expect(await snapshotB()).toEqual(before);
      });

      if (ep.hasResource) {
        it("member of A using A's workspace with B's resource ID → 404, B unchanged", async () => {
          const before = await snapshotB();
          const res = await run(ep, A.members.owner, { ...bIds(), workspaceId: A.id });
          expect(res.status).toBe(404);
          expect(await snapshotB()).toEqual(before);
        });
      }

      it("non-member → 404, B unchanged", async () => {
        const before = await snapshotB();
        const res = await run(ep, newUser("stranger"), bIds());
        expect(res.status).toBe(404);
        expect(await snapshotB()).toEqual(before);
      });

      if (!can("interviewer", ep.permission)) {
        it("member of B without permission → 403, B unchanged", async () => {
          const before = await snapshotB();
          const res = await run(ep, B.members.interviewer, bIds());
          expect(res.status).toBe(403);
          expect(await snapshotB()).toEqual(before);
        });
      }
    });
  }
});

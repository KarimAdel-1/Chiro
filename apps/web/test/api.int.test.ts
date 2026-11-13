import {
  createDatabase,
  listAuditEvents,
  upsertUser,
  withWorkspace,
  insertMembership,
} from "@ii/database";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import * as me from "@/app/api/v1/me/route";
import * as workspaceRoute from "@/app/api/v1/workspaces/[workspaceId]/route";
import * as workspaces from "@/app/api/v1/workspaces/route";
import { sql } from "drizzle-orm";
import { withApi, workspaceParams } from "@/server/api/with-api";
import { call, newUser, type TestUser } from "./helpers";

/**
 * withApi + Phase 0 auth and workspace endpoints against real PostgreSQL with RLS
 * (tasks 4, 5.3 and 6.1). Users authenticate through the test-only AuthService.
 */

const dbUrls = inject("db");
const direct = createDatabase(dbUrls.appUrl, { max: 2 });

let owner: TestUser;
let outsider: TestUser;
let interviewer: TestUser;
let workspaceId: string;

beforeAll(async () => {
  owner = newUser("owner");
  outsider = newUser("outsider");
  interviewer = newUser("interviewer");
  const res = await call(workspaces.POST, {
    as: owner,
    method: "POST",
    body: { name: "Acme Hiring" },
  });
  expect(res.status).toBe(201);
  workspaceId = res.body.workspace.id;

  // Add an interviewer directly (invitation endpoints come in task 6.3).
  const interviewerId = await upsertUser(direct.db, {
    ...interviewer,
    displayName: interviewer.name,
  });
  await withWorkspace(direct.db, { workspaceId, userId: null }, (s) =>
    insertMembership(s, { userId: interviewerId, role: "interviewer" }),
  );
});

afterAll(async () => {
  await direct.close();
});

describe("GET /api/v1/me", () => {
  it("returns 401 when signed out, with the standard error body", async () => {
    const res = await call(me.GET);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: { code: "UNAUTHENTICATED", message: expect.any(String) } });
  });

  it("returns the user (created on first sign-in) and their workspaces", async () => {
    const fresh = newUser("fresh");
    const first = await call(me.GET, { as: fresh });
    expect(first.status).toBe(200);
    expect(first.body.user).toMatchObject({
      email: fresh.email,
      name: "fresh",
      emailVerified: true,
    });
    expect(first.body.workspaces).toEqual([]);
    const second = await call(me.GET, { as: fresh });
    expect(second.body.user.id).toBe(first.body.user.id);
  });

  it("sets a request ID and no-store on every response", async () => {
    const res = await call(me.GET, { headers: { "x-request-id": "req-abcdef12" } });
    expect(res.headers.get("x-request-id")).toBe("req-abcdef12");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const generated = await call(me.GET, { headers: { "x-request-id": "bad id!" } });
    expect(generated.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("workspaces", () => {
  it("created the workspace with the creator as owner and an audit event", async () => {
    const list = await call(workspaces.GET, { as: owner });
    expect(list.body.workspaces).toEqual([
      expect.objectContaining({
        workspaceId,
        name: "Acme Hiring",
        slug: "acme-hiring",
        role: "owner",
      }),
    ]);
    const events = await withWorkspace(direct.db, { workspaceId, userId: null }, (s) =>
      listAuditEvents(s, { limit: 10 }),
    );
    expect(events.events.map((e) => e.action)).toContain("workspace.created");
  });

  it("gives a second workspace with the same name a different slug", async () => {
    const res = await call(workspaces.POST, {
      as: newUser(),
      method: "POST",
      body: { name: "Acme Hiring" },
    });
    expect(res.status).toBe(201);
    expect(res.body.workspace.slug).toMatch(/^acme-hiring-[0-9a-f]{6}$/);
  });

  it("lists only the caller's own workspaces", async () => {
    const res = await call(workspaces.GET, { as: outsider });
    expect(res.body.workspaces).toEqual([]);
  });

  it("lets members read the workspace", async () => {
    const res = await call(workspaceRoute.GET, { as: interviewer, params: { workspaceId } });
    expect(res.status).toBe(200);
    expect(res.body.workspace).toMatchObject({ id: workspaceId, role: "interviewer" });
  });

  it("returns 404 to non-members, exactly as for a workspace that doesn't exist", async () => {
    const foreign = await call(workspaceRoute.GET, { as: outsider, params: { workspaceId } });
    const missing = await call(workspaceRoute.GET, {
      as: outsider,
      params: { workspaceId: "00000000-0000-4000-8000-000000000000" },
    });
    expect(foreign.status).toBe(404);
    expect(foreign.body).toEqual(missing.body);
  });

  it("returns 400 for a malformed workspace ID", async () => {
    const res = await call(workspaceRoute.GET, { as: owner, params: { workspaceId: "nope" } });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION");
  });

  it("returns 403 to members without permission, and changes nothing", async () => {
    const res = await call(workspaceRoute.PATCH, {
      as: interviewer,
      method: "PATCH",
      params: { workspaceId },
      body: { name: "Hijacked" },
    });
    expect(res.status).toBe(403);
    const after = await call(workspaceRoute.GET, { as: owner, params: { workspaceId } });
    expect(after.body.workspace.name).toBe("Acme Hiring");
  });

  it("lets the owner rename, keeping the slug and auditing the change", async () => {
    const res = await call(workspaceRoute.PATCH, {
      as: owner,
      method: "PATCH",
      params: { workspaceId },
      body: { name: "Acme Talent" },
    });
    expect(res.status).toBe(200);
    expect(res.body.workspace).toMatchObject({ name: "Acme Talent", slug: "acme-hiring" });
    const events = await withWorkspace(direct.db, { workspaceId, userId: null }, (s) =>
      listAuditEvents(s, { limit: 10 }),
    );
    expect(events.events[0]).toMatchObject({
      action: "workspace.renamed",
      metadata: { from: "Acme Hiring", to: "Acme Talent" },
    });
  });
});

describe("request validation and CSRF defences", () => {
  it("rejects invalid bodies with field paths but no echoed values", async () => {
    const res = await call(workspaces.POST, { as: owner, method: "POST", body: { name: "x" } });
    expect(res.status).toBe(400);
    expect(res.body.error.details.issues[0].path).toBe("name");
    expect(JSON.stringify(res.body)).not.toContain('"x"');
  });

  it("rejects malformed JSON", async () => {
    const res = await call(workspaces.POST, { as: owner, method: "POST", body: "{not json" });
    expect(res.status).toBe(400);
  });

  it("requires application/json for bodies (blocks simple cross-site form posts)", async () => {
    const res = await call(workspaces.POST, {
      as: owner,
      method: "POST",
      body: "name=Evil",
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    expect(res.status).toBe(415);
  });

  it("rejects bodies over the size limit", async () => {
    const res = await call(workspaces.POST, {
      as: owner,
      method: "POST",
      body: { name: "y".repeat(1_100_000) },
    });
    expect(res.status).toBe(413);
  });

  it("rejects mutations from another origin or a cross-site fetch", async () => {
    const otherOrigin = await call(workspaces.POST, {
      as: owner,
      method: "POST",
      body: { name: "Evil Corp" },
      headers: { origin: "https://evil.test" },
    });
    const crossSite = await call(workspaces.POST, {
      as: owner,
      method: "POST",
      body: { name: "Evil Corp" },
      headers: { "sec-fetch-site": "cross-site" },
    });
    expect(otherOrigin.status).toBe(403);
    expect(crossSite.status).toBe(403);
    const list = await call(workspaces.GET, { as: owner });
    expect(list.body.workspaces.map((w: { name: string }) => w.name)).not.toContain("Evil Corp");
  });

  it("accepts same-origin mutations", async () => {
    const res = await call(workspaces.POST, {
      as: newUser(),
      method: "POST",
      body: { name: "Same Origin Ltd" },
      headers: { origin: "http://localhost:3000", "sec-fetch-site": "same-origin" },
    });
    expect(res.status).toBe(201);
  });
});

describe("afterCommit and onRollback", () => {
  /** A throwaway workspace route that records which callbacks ran. */
  function probe(mode: "commit" | "throw" | "commit-fails") {
    const ran: string[] = [];
    const handler = withApi({
      permission: "workspace.read",
      params: workspaceParams,
      handler: async ({ scope, afterCommit, onRollback }) => {
        afterCommit(() => void ran.push("afterCommit"));
        onRollback(() => void ran.push("onRollback"));
        if (mode === "throw") throw new Error("handler failed");
        if (mode === "commit-fails") {
          // A deferred unique constraint is only checked at COMMIT, so the handler finishes
          // normally and the COMMIT itself fails.
          await scope.tx.execute(
            sql`CREATE TEMP TABLE commit_probe (x int UNIQUE DEFERRABLE INITIALLY DEFERRED) ON COMMIT DROP`,
          );
          await scope.tx.execute(sql`INSERT INTO commit_probe VALUES (1), (1)`);
        }
        ran.push("handler returned");
        return { ok: true };
      },
    });
    return { ran, run: () => call(handler, { as: owner, params: { workspaceId } }) };
  }

  it("runs afterCommit, not onRollback, when the transaction commits", async () => {
    const p = probe("commit");
    expect((await p.run()).status).toBe(200);
    expect(p.ran).toEqual(["handler returned", "afterCommit"]);
  });

  it("runs onRollback, not afterCommit, when the handler throws", async () => {
    const p = probe("throw");
    expect((await p.run()).status).toBe(500);
    expect(p.ran).toEqual(["onRollback"]);
  });

  it("runs onRollback, not afterCommit, when the COMMIT itself fails", async () => {
    const p = probe("commit-fails");
    expect((await p.run()).status).toBe(500);
    expect(p.ran).toEqual(["handler returned", "onRollback"]);
  });
});

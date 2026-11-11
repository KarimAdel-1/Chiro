import { createDatabase, listAuditEvents, withWorkspace } from "@ii/database";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import * as accept from "@/app/api/v1/invitations/accept/route";
import * as audit from "@/app/api/v1/workspaces/[workspaceId]/audit-events/route";
import * as invitation from "@/app/api/v1/workspaces/[workspaceId]/invitations/[invitationId]/route";
import * as invitations from "@/app/api/v1/workspaces/[workspaceId]/invitations/route";
import * as member from "@/app/api/v1/workspaces/[workspaceId]/members/[membershipId]/route";
import * as members from "@/app/api/v1/workspaces/[workspaceId]/members/route";
import * as workspaces from "@/app/api/v1/workspaces/route";
import { setMailerForTests } from "@/server/email";
import { MemoryMailer } from "@/server/email/mailer";
import { call, makeWorkspace, newUser, type TestUser, type WorkspaceFixture } from "./helpers";

/** Task 6.5: invitations, last-owner rule and audit behaviour, through the real handlers. */

const urls = inject("db");
const app = createDatabase(urls.appUrl, { max: 4 });
const owner = createDatabase(urls.migrationUrl, { max: 1 }); // to simulate expiry only
const mailer = new MemoryMailer();
let ws: WorkspaceFixture;

beforeAll(async () => {
  setMailerForTests(mailer);
  ws = await makeWorkspace(app.db, "inv");
});

afterAll(async () => {
  await app.close();
  await owner.close();
});

beforeEach(() => {
  mailer.sent.length = 0;
});

const flush = () => new Promise((r) => setTimeout(r, 20));

async function invite(email: string, role = "interviewer") {
  const res = await call(invitations.POST, {
    as: ws.members.owner,
    method: "POST",
    params: { workspaceId: ws.id },
    body: { email, role },
  });
  return { res, token: res.body?.inviteUrl?.split("/invite/")[1] as string };
}

async function actions(workspaceId: string): Promise<string[]> {
  const page = await withWorkspace(app.db, { workspaceId, userId: null }, (s) =>
    listAuditEvents(s, { limit: 200 }),
  );
  return page.events.map((e) => e.action);
}

const acceptAs = (user: TestUser, token: string) =>
  call(accept.POST, { as: user, method: "POST", body: { token } });

describe("invitations", () => {
  it("creates a one-time link, stores only a hash, and emails the invitee after commit", async () => {
    const invitee = newUser("invitee");
    const { res, token } = await invite(invitee.email.toUpperCase());
    expect(res.status).toBe(201);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(res.body.invitation.email).toBe(invitee.email);
    const stored = await owner.db.execute<{ token_hash: string }>(
      sql`SELECT token_hash FROM invitations WHERE id = ${res.body.invitation.id}`,
    );
    expect(stored.rows[0]!.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.rows[0]!.token_hash).not.toContain(token);
    await flush();
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]).toMatchObject({ to: invitee.email, template: "invitation" });
    expect(mailer.sent[0]!.text).toContain(token);
    const list = await call(invitations.GET, {
      as: ws.members.owner,
      params: { workspaceId: ws.id },
    });
    expect(JSON.stringify(list.body)).not.toMatch(/token/i);
  });

  it("lets the invitee join with the invited role (valid case)", async () => {
    const invitee = newUser("joiner");
    const { token } = await invite(invitee.email, "recruiter");
    const res = await acceptAs(invitee, token);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ workspace: { id: ws.id }, alreadyMember: false });
    const mine = await call(workspaces.GET, { as: invitee });
    expect(mine.body.workspaces).toEqual([
      expect.objectContaining({ workspaceId: ws.id, role: "recruiter" }),
    ]);
    expect(await actions(ws.id)).toContain("invitation.accepted");
  });

  it("rejects reuse of an accepted link", async () => {
    const invitee = newUser("reuse");
    const { token } = await invite(invitee.email);
    expect((await acceptAs(invitee, token)).status).toBe(200);
    const again = await acceptAs(invitee, token);
    expect(again.status).toBe(410);
    expect(again.body.error.code).toBe("INVITATION_INVALID");
  });

  it("rejects an expired invitation", async () => {
    const invitee = newUser("late");
    const { res, token } = await invite(invitee.email);
    await owner.db.execute(
      sql`UPDATE invitations SET expires_at = now() - interval '1 minute' WHERE id = ${res.body.invitation.id}`,
    );
    const r = await acceptAs(invitee, token);
    expect(r.status).toBe(410);
    expect(r.body.error.message).toMatch(/expired/);
  });

  it("rejects a revoked invitation and audits the revocation", async () => {
    const invitee = newUser("revoked");
    const { res, token } = await invite(invitee.email);
    const del = await call(invitation.DELETE, {
      as: ws.members.owner,
      method: "DELETE",
      params: { workspaceId: ws.id, invitationId: res.body.invitation.id },
    });
    expect(del.status).toBe(204);
    expect((await acceptAs(invitee, token)).status).toBe(410);
    expect(await actions(ws.id)).toContain("invitation.revoked");
  });

  it("rejects a different signed-in email, and an unverified email", async () => {
    const invitee = newUser("target");
    const { token } = await invite(invitee.email);
    const wrong = await acceptAs(newUser("someone-else"), token);
    expect(wrong.status).toBe(410);
    expect(wrong.body.error.message).toMatch(/different email/);
    const unverified = await acceptAs({ ...invitee, verified: false }, token);
    expect(unverified.status).toBe(403);
    expect(unverified.body.error.code).toBe("EMAIL_NOT_VERIFIED");
    // The invitation is still usable by the right, verified person.
    expect((await acceptAs(invitee, token)).status).toBe(200);
  });

  it("rejects malformed and unknown tokens the same way", async () => {
    expect((await acceptAs(newUser(), "short")).status).toBe(400);
    const unknown = await acceptAs(newUser(), "A".repeat(43));
    expect(unknown.status).toBe(410);
  });

  it("re-inviting the same email replaces the previous link", async () => {
    const invitee = newUser("twice");
    const first = await invite(invitee.email);
    const second = await invite(invitee.email);
    expect((await acceptAs(invitee, first.token)).status).toBe(410);
    expect((await acceptAs(invitee, second.token)).status).toBe(200);
  });

  it("refuses to invite an existing member", async () => {
    const { res } = await invite(ws.members.interviewer.email);
    expect(res.status).toBe(409);
  });

  it("lets only one of two concurrent accepts of the same link succeed", async () => {
    const invitee = newUser("race");
    const { token } = await invite(invitee.email);
    const results = await Promise.all([acceptAs(invitee, token), acceptAs(invitee, token)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 410]);
  });
});

describe("members and the last-owner rule", () => {
  let team: WorkspaceFixture;
  beforeAll(async () => {
    team = await makeWorkspace(app.db, "team");
  });

  const patch = (as: TestUser, membershipId: string, role: string, workspaceId = team.id) =>
    call(member.PATCH, {
      as,
      method: "PATCH",
      params: { workspaceId, membershipId },
      body: { role },
    });

  it("lists members for roles with members.read, and 403s interviewers", async () => {
    const ok = await call(members.GET, {
      as: team.members.recruiter,
      params: { workspaceId: team.id },
    });
    expect(ok.status).toBe(200);
    expect(ok.body.members).toHaveLength(4);
    const denied = await call(members.GET, {
      as: team.members.interviewer,
      params: { workspaceId: team.id },
    });
    expect(denied.status).toBe(403);
  });

  it("changes a role and audits from/to", async () => {
    const res = await patch(team.members.owner, team.members.interviewer.membershipId, "recruiter");
    expect(res.status).toBe(200);
    const events = await withWorkspace(app.db, { workspaceId: team.id, userId: null }, (s) =>
      listAuditEvents(s, { limit: 1 }),
    );
    expect(events.events[0]).toMatchObject({
      action: "member.role_changed",
      metadata: { from: "interviewer", to: "recruiter" },
    });
  });

  it("won't demote or remove the last owner, and writes no audit event when it refuses", async () => {
    const before = (await actions(team.id)).length;
    const demote = await patch(team.members.owner, team.members.owner.membershipId, "recruiter");
    expect(demote.status).toBe(409);
    expect(demote.body.error.code).toBe("LAST_OWNER");
    const remove = await call(member.DELETE, {
      as: team.members.owner,
      method: "DELETE",
      params: { workspaceId: team.id, membershipId: team.members.owner.membershipId },
    });
    expect(remove.status).toBe(409);
    expect((await actions(team.id)).length).toBe(before);
  });

  it("with two owners, two concurrent demotions leave exactly one owner", async () => {
    const second = await patch(
      team.members.owner,
      team.members.hiring_manager.membershipId,
      "owner",
    );
    expect(second.status).toBe(200);
    const [a, b] = await Promise.all([
      patch(team.members.owner, team.members.owner.membershipId, "recruiter"),
      patch(team.members.hiring_manager, team.members.hiring_manager.membershipId, "recruiter"),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const list = await call(members.GET, {
      as: a.status === 200 ? team.members.hiring_manager : team.members.owner,
      params: { workspaceId: team.id },
    });
    expect(list.body.members.filter((m: { role: string }) => m.role === "owner")).toHaveLength(1);
  });

  it("removes a member, who then gets 404 for the workspace", async () => {
    const wsOwner = (
      await call(members.GET, { as: team.members.recruiter, params: { workspaceId: team.id } })
    ).body.members.find((m: { role: string }) => m.role === "owner");
    const ownerUser = [team.members.owner, team.members.hiring_manager].find(
      (u) => u.userId === wsOwner.userId,
    )!;
    const res = await call(member.DELETE, {
      as: ownerUser,
      method: "DELETE",
      params: { workspaceId: team.id, membershipId: team.members.recruiter.membershipId },
    });
    expect(res.status).toBe(204);
    const after = await call(members.GET, {
      as: team.members.recruiter,
      params: { workspaceId: team.id },
    });
    expect(after.status).toBe(404);
  });
});

describe("audit events endpoint", () => {
  it("is owner-only and paginates with an opaque cursor", async () => {
    const denied = await call(audit.GET, {
      as: ws.members.recruiter,
      params: { workspaceId: ws.id },
    });
    expect(denied.status).toBe(403);

    const seen = new Set<string>();
    let cursor: string | null = null;
    let pages = 0;
    do {
      const qs: string = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
      const res = await call(audit.GET, {
        as: ws.members.owner,
        params: { workspaceId: ws.id },
        path: `/api/v1/workspaces/${ws.id}/audit-events?limit=2${qs}`,
      });
      expect(res.status).toBe(200);
      for (const e of res.body.events) {
        expect(seen.has(e.id)).toBe(false);
        seen.add(e.id);
      }
      cursor = res.body.nextCursor;
      pages++;
    } while (cursor && pages < 100);
    expect(pages).toBeGreaterThan(1);
    expect(seen.size).toBe((await actions(ws.id)).length);
  });

  it("rejects a tampered cursor", async () => {
    const res = await call(audit.GET, {
      as: ws.members.owner,
      params: { workspaceId: ws.id },
      path: `/api/v1/workspaces/${ws.id}/audit-events?cursor=not-a-cursor`,
    });
    expect(res.status).toBe(400);
  });
});

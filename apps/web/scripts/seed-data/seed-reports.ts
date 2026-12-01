import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Scope } from "@ii/database";
import type { Role } from "@ii/shared";
import { sql } from "drizzle-orm";

/**
 * Two finished interviews with their AI reports (one approved, one waiting for review), copied
 * into a demo workspace so judges see real analysis without spending AI credit. The rows were
 * exported from scripted test dialogue (no real people) into finished-reports.json. Every row
 * gets a fresh id derived from the workspace, and every outside reference (role, rubric,
 * candidate, people) is resolved by name to this workspace's own seeded rows. Idempotent.
 */

type Ref =
  | { kind: "workspace" }
  | { kind: "user"; role: Role }
  | { kind: "application"; candidate: string; role: string }
  | { kind: "rubric_version"; role: string; version: number }
  | { kind: "competency"; role: string; version: number; name: string }
  | { kind: "requirement"; role: string; text: string }
  | { kind: "notice"; version: number }
  | { kind: "profile"; candidate: string; version: number };

type Fixture = { rows: Record<string, Record<string, unknown>[]>; refs: Record<string, Ref> };

/**
 * Insert order: parents before children. As in the app, a consent is recorded first, the
 * session starts with it, and the consent is bound to the session afterwards.
 */
const ORDER = [
  "interviews",
  "interview_participants",
  "interview_plans",
  "interview_plan_items",
  "interview_consents",
  "interview_sessions",
  "transcript_segments",
  "session_events",
  "session_claims",
  "session_notes",
  "suggested_questions",
  "coverage_events",
  "assessments",
  "answer_evaluations",
  "assessment_reports",
  "candidate_scores",
  "competency_ratings",
  "cv_consistency_checks",
  "policy_checks",
];

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/** A stable id per (workspace, original id), so re-running the seed finds what it made. */
function derive(workspaceId: string, id: string): string {
  const h = createHash("sha256").update(`${workspaceId}:${id}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

async function one(scope: Scope, query: ReturnType<typeof sql>): Promise<string | null> {
  const res = await scope.tx.execute(query);
  const row = res.rows[0] as { id?: string } | undefined;
  return row?.id ?? null;
}

async function resolve(
  scope: Scope,
  workspaceId: string,
  ref: Ref,
  users: Partial<Record<Role, string>>,
): Promise<string | null> {
  switch (ref.kind) {
    case "workspace":
      return workspaceId;
    case "user":
      return users[ref.role] ?? null;
    case "application":
      return one(
        scope,
        sql`select a.id from applications a join candidates c on c.id = a.candidate_id
            join job_roles j on j.id = a.job_role_id
            where c.full_name = ${ref.candidate} and j.title = ${ref.role} limit 1`,
      );
    case "rubric_version":
      return one(
        scope,
        sql`select v.id from rubric_versions v join job_roles j on j.id = v.job_role_id
            where j.title = ${ref.role} and v.version = ${ref.version} limit 1`,
      );
    case "competency":
      return one(
        scope,
        sql`select c.id from rubric_competencies c
            join rubric_versions v on v.id = c.rubric_version_id
            join job_roles j on j.id = v.job_role_id
            where j.title = ${ref.role} and v.version = ${ref.version} and c.name = ${ref.name}
            limit 1`,
      );
    case "requirement":
      return one(
        scope,
        sql`select q.id from job_requirements q join job_roles j on j.id = q.job_role_id
            where j.title = ${ref.role} and q.text = ${ref.text} limit 1`,
      );
    case "notice":
      return one(scope, sql`select id from notice_versions where version = ${ref.version} limit 1`);
    case "profile":
      // The latest profile of the candidate: a fresh seed may be at a lower version.
      return one(
        scope,
        sql`select p.id from candidate_profiles p join candidates c on c.id = p.candidate_id
            where c.full_name = ${ref.candidate} order by p.version desc limit 1`,
      );
  }
}

export async function seedFinishedReports(
  scope: Scope,
  opts: { workspaceId: string; users: Partial<Record<Role, string>>; viewers: string[] },
): Promise<number> {
  const fixture = JSON.parse(
    readFileSync(join(import.meta.dirname, "finished-reports.json"), "utf8"),
  ) as Fixture;
  const firstAssessment = fixture.rows.assessments![0]!.id as string;
  if (
    await one(
      scope,
      sql`select id from assessments where id = ${derive(opts.workspaceId, firstAssessment)}`,
    )
  )
    return 0;
  // A workspace that already has finished reports (the original demo database) keeps them.
  if (await one(scope, sql`select id from assessments where practice = false limit 1`)) return 0;

  // Outside references → this workspace's rows; everything else → a derived fresh id.
  const map = new Map<string, string | null>();
  for (const [id, ref] of Object.entries(fixture.refs)) {
    const target = await resolve(scope, opts.workspaceId, ref, opts.users);
    if (!target && ref.kind !== "profile")
      throw new Error(`seed-reports: no ${ref.kind} for ${JSON.stringify(ref)}`);
    map.set(id, target);
  }
  const text = JSON.stringify(fixture.rows).replace(UUID, (id) => {
    if (map.has(id)) return map.get(id) ?? "00000000-0000-0000-0000-000000000000";
    return derive(opts.workspaceId, id);
  });
  const rows = JSON.parse(text) as Fixture["rows"];
  // An unmatched optional profile becomes null rather than a dangling id.
  for (const p of rows.interview_plans ?? [])
    if (p.profile_id === "00000000-0000-0000-0000-000000000000") p.profile_id = null;

  // The database only accepts new interviews as "scheduled" and new sessions as "in progress";
  // insert them so, then walk them to their real states the way the app does.
  const interviewStatus = new Map<string, unknown>();
  for (const i of rows.interviews ?? []) {
    interviewStatus.set(i.id as string, i.status);
    i.status = "scheduled";
  }
  const bindings = new Map<string, unknown>();
  for (const c of rows.interview_consents ?? []) {
    bindings.set(c.id as string, c.session_id);
    c.session_id = null;
  }
  const sessionStatus = new Map<string, unknown>();
  for (const s of rows.interview_sessions ?? []) {
    sessionStatus.set(s.id as string, s.status);
    s.status = "in_progress";
  }
  for (const table of ORDER) {
    for (const row of rows[table] ?? []) {
      await scope.tx.execute(sql`
        insert into ${sql.identifier(table)}
        select * from jsonb_populate_record(null::${sql.identifier(table)}, ${JSON.stringify(row)}::jsonb)
        on conflict do nothing`);
    }
  }
  for (const [consentId, sessionId] of bindings)
    if (sessionId)
      await scope.tx.execute(
        sql`update interview_consents set session_id = ${sessionId as string} where id = ${consentId}`,
      );
  for (const [sessionId, status] of sessionStatus) {
    if (status === "in_progress") continue;
    await scope.tx.execute(
      sql`update interview_sessions set status = 'syncing' where id = ${sessionId}`,
    );
    if (status !== "syncing")
      await scope.tx.execute(
        sql`update interview_sessions set status = ${status as string} where id = ${sessionId}`,
      );
  }
  for (const [interviewId, status] of interviewStatus)
    if (status !== "scheduled")
      await scope.tx.execute(
        sql`update interviews set status = ${status as string} where id = ${interviewId}`,
      );
  // The judge (and anyone else listed) can open the copied interviews.
  for (const interview of rows.interviews ?? [])
    for (const userId of opts.viewers)
      await scope.tx.execute(sql`
        insert into interview_participants (workspace_id, interview_id, user_id)
        values (${opts.workspaceId}, ${interview.id as string}, ${userId})
        on conflict (interview_id, user_id) do nothing`);
  return rows.assessments?.length ?? 0;
}

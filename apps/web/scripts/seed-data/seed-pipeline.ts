import { randomUUID } from "node:crypto";
import {
  insertApplicationWithHistory,
  insertCandidate,
  insertProfile,
  insertRole,
  insertRubricVersion,
  listStages,
  replaceCompetencies,
  replaceRequirements,
  schema,
  setHiringManagers,
  updateRubricVersion,
  type Scope,
} from "@ii/database";
import { CandidateProfileData } from "@ii/validation";
import { and, eq } from "drizzle-orm";
import { anchorsFor, SEED_CANDIDATES, SEED_ROLES } from "./roles-candidates";

const DAY = 24 * 60 * 60 * 1000;

/**
 * Seed the demo workspace's roles, requirements, rubrics, candidates, applications with stage
 * history and seeded profiles (spec 04 Req 13). Idempotent: roles are matched by title and
 * candidates by email; existing ones are left as they are.
 */
export async function seedRolesAndCandidates(
  scope: Scope,
  people: { ownerId: string; recruiterId: string; hiringManagerId: string },
  now = new Date(),
): Promise<{ roles: number; candidates: number }> {
  const ws = scope.ctx.workspaceId;
  const stages = await listStages(scope);
  const byKey = new Map(stages.map((s) => [s.key, s]));
  const active = stages.filter((s) => s.kind === "active");

  const roleIds = new Map<string, string>();
  let newRoles = 0;
  for (const r of SEED_ROLES) {
    const [existing] = await scope.tx
      .select({ id: schema.jobRoles.id })
      .from(schema.jobRoles)
      .where(and(eq(schema.jobRoles.workspaceId, ws), eq(schema.jobRoles.title, r.title)));
    if (existing) {
      roleIds.set(r.key, existing.id);
      continue;
    }
    const role = await insertRole(scope, {
      title: r.title,
      team: r.team,
      seniority: r.seniority,
      employmentType: r.employmentType,
      locationType: r.locationType,
      salaryRange: r.salaryRange,
      description: r.description,
      status: r.status,
      createdBy: people.recruiterId,
    });
    roleIds.set(r.key, role.id);
    newRoles++;
    await replaceRequirements(
      scope,
      role.id,
      r.requirements.map((text, i) => ({ text, priority: i < r.must ? "must" : "nice" })),
    );
    if (r.hiringManager) await setHiringManagers(scope, role.id, [people.hiringManagerId]);
    const version = await insertRubricVersion(scope, {
      roleId: role.id,
      createdBy: people.recruiterId,
      origin: "manual",
    });
    await replaceCompetencies(
      scope,
      version.id,
      r.competencies.map(([name, weight]) => ({
        name,
        description: `How the candidate shows ${name.toLowerCase()} in this role.`,
        indicators: [],
        anchors: anchorsFor(name),
        defaultWeight: weight,
      })),
    );
    if (r.status !== "draft") {
      await updateRubricVersion(scope, version.id, { status: "published", publishedAt: now });
    }
  }

  let newCandidates = 0;
  for (const c of SEED_CANDIDATES) {
    const [existing] = await scope.tx
      .select({ id: schema.candidates.id })
      .from(schema.candidates)
      .where(and(eq(schema.candidates.workspaceId, ws), eq(schema.candidates.email, c.email)));
    if (existing) continue;
    const roleId = roleIds.get(c.roleKey);
    const target = byKey.get(c.stage);
    if (!roleId || !target) throw new Error(`seed: unknown role or stage for ${c.email}`);

    const appliedAt = new Date(now.getTime() - c.appliedDaysAgo * DAY);
    const candidate = await insertCandidate(scope, {
      fullName: c.fullName,
      email: c.email,
      phone: c.phone,
      location: c.location,
      source: c.source,
      availability: c.availability,
      createdBy: people.recruiterId,
    });
    await scope.tx
      .update(schema.candidates)
      .set({ createdAt: appliedAt, updatedAt: appliedAt })
      .where(and(eq(schema.candidates.workspaceId, ws), eq(schema.candidates.id, candidate.id)));

    // The path through the pipeline: active stages up to the target; closed outcomes leave
    // from the interview stage; hired comes after every active stage.
    const path =
      target.kind === "active"
        ? active.slice(0, active.findIndex((s) => s.id === target.id) + 1)
        : target.kind === "hired"
          ? [...active, target]
          : [...active.slice(0, Math.min(3, active.length)), target];
    const lastAt = now.getTime() - c.daysInStage * DAY;
    const span = Math.max(0, lastAt - appliedAt.getTime());
    await insertApplicationWithHistory(scope, {
      candidateId: candidate.id,
      roleId,
      createdBy: people.recruiterId,
      history: path.map((s, i) => ({
        stageId: s.id,
        at: new Date(
          path.length === 1
            ? appliedAt.getTime()
            : appliedAt.getTime() + (span * i) / (path.length - 1),
        ),
        by: people.recruiterId,
      })),
    });

    const fact = (text: string) => ({
      id: `f_${randomUUID().replace(/-/g, "")}`,
      text,
      source: { kind: "added" as const, by: people.recruiterId },
    });
    const data = CandidateProfileData.parse({
      headline: fact(c.headline),
      summary: fact(c.summary),
      skills: c.skills.map(fact),
      experience: c.experience.map((e) => ({
        id: `e_${randomUUID().slice(0, 8)}`,
        company: fact(e.company),
        title: fact(e.title),
        start: e.start,
        end: e.end,
        points: e.points.map(fact),
      })),
      education: [],
      claims: [],
    });
    await insertProfile(scope, {
      candidateId: candidate.id,
      documentId: null,
      origin: "seed",
      data,
    });
    newCandidates++;
  }
  return { roles: newRoles, candidates: newCandidates };
}

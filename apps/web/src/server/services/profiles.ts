import "server-only";
import { insertProfile, latestProfile, recordAudit, type Scope } from "@ii/database";
import { errors, type Role } from "@ii/shared";
import { CandidateProfileData, type ProfileFact, type ReviewProfileInput } from "@ii/validation";
import type { CandidateDetailView } from "@/lib/views/candidates";
import { getCandidateDetail, requireVisibleCandidate } from "./candidates";

/**
 * Profile review (spec 04 Req 8.8): the recruiter's edited profile becomes a **new version** with
 * `reviewed_by`/`reviewed_at`; the parsed version stays. Provenance is enforced here, not trusted
 * from the browser:
 *  - a fact with a CV source must be one the profile already had, with the same span and quote
 *    (its text may be reworded); nobody can attach a new CV citation by hand;
 *  - a fact "added by" a person keeps its original author, and a new one is credited to the
 *    reviewer, whatever the request says.
 */

function facts(data: CandidateProfileData): ProfileFact[] {
  const out: ProfileFact[] = [];
  if (data.headline) out.push(data.headline);
  if (data.summary) out.push(data.summary);
  out.push(...data.skills, ...data.claims);
  for (const e of data.experience) out.push(e.company, e.title, ...e.points);
  for (const e of data.education)
    out.push(e.institution, ...(e.qualification ? [e.qualification] : []));
  return out;
}

export async function reviewProfile(
  scope: Scope,
  role: Role,
  candidateId: string,
  input: ReviewProfileInput,
): Promise<CandidateDetailView> {
  const userId = scope.ctx.userId;
  if (!userId) throw errors.unauthenticated();
  await requireVisibleCandidate(scope, role, candidateId);
  const latest = await latestProfile(scope, candidateId);
  if (!latest) throw errors.notFound("Profile");
  if (latest.version !== input.basedOnVersion) {
    throw errors.conflict(
      "The profile changed since you opened it. Reload to see the latest version.",
    );
  }
  const before = CandidateProfileData.safeParse(latest.data);
  const existing = new Map((before.success ? facts(before.data) : []).map((f) => [f.id, f]));

  let edited = 0;
  let added = 0;
  const fix = (f: ProfileFact): ProfileFact => {
    const prev = existing.get(f.id);
    if (f.source.kind === "cv") {
      const same =
        prev?.source.kind === "cv" &&
        prev.source.charStart === f.source.charStart &&
        prev.source.charEnd === f.source.charEnd &&
        prev.source.quote === f.source.quote;
      if (!same) {
        throw errors.validation({
          in: "body",
          issues: [{ path: "profile", message: "A CV source can't be added or changed by hand" }],
        });
      }
      if (prev.text !== f.text) edited++;
      return f;
    }
    if (prev?.source.kind === "added") {
      if (prev.text !== f.text) edited++;
      return { ...f, source: prev.source };
    }
    if (prev) edited++;
    else added++;
    return { ...f, source: { kind: "added", by: userId } };
  };
  const p = input.profile;
  const data: CandidateProfileData = {
    headline: p.headline ? fix(p.headline) : undefined,
    summary: p.summary ? fix(p.summary) : undefined,
    skills: p.skills.map(fix),
    experience: p.experience.map((e) => ({
      ...e,
      company: fix(e.company),
      title: fix(e.title),
      points: e.points.map(fix),
    })),
    education: p.education.map((e) => ({
      ...e,
      institution: fix(e.institution),
      qualification: e.qualification ? fix(e.qualification) : undefined,
    })),
    claims: p.claims.map(fix),
  };
  const kept = new Set(facts(data).map((f) => f.id));
  const removed = [...existing.keys()].filter((id) => !kept.has(id)).length;

  const version = await insertProfile(scope, {
    candidateId,
    documentId: latest.documentId,
    origin: "reviewed",
    data: CandidateProfileData.parse(data) as Record<string, unknown>,
    parser: latest.parser,
    reviewedBy: userId,
    reviewedAt: new Date(),
  });
  await recordAudit(scope, {
    action: "candidate.profile_reviewed",
    resourceType: "candidate_profile",
    resourceId: version.id,
    // Counts only: never the facts themselves.
    metadata: {
      candidateId,
      version: version.version,
      basedOnVersion: latest.version,
      edited,
      added,
      removed,
    },
  });
  return getCandidateDetail(scope, role, candidateId);
}

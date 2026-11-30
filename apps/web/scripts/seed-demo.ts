/**
 * Local demo data with REAL sign-in accounts: two workspaces, one member per role, all emails
 * verified. Safe to re-run. Refuses to run in production.
 *
 *   pnpm db:seed                       # password: demo-password-2026
 *   DEMO_PASSWORD=… pnpm db:seed       # choose your own (≥ 12 characters)
 */
import { randomUUID } from "node:crypto";
import {
  authSchema,
  createDatabase,
  insertDefaultRoundTypes,
  insertDefaultCaptureSettings,
  insertDefaultStages,
  insertMembership,
  insertWorkspace,
  isMember,
  listMyWorkspaces,
  recordAudit,
  schema,
  upsertUser,
  withWorkspace,
} from "@ii/database";
import { ROLE_LABELS, ROLES, type Role } from "@ii/shared";
import { createStorage, type Storage } from "@ii/storage";
import { authEnv, databaseEnv, loadEnv, migrationEnv, storageEnv } from "@ii/validation";
import { and, eq, like, sql } from "drizzle-orm";
import { z } from "zod";
import { createAuth } from "../src/server/auth/config";
import { seedPracticePersonas } from "./seed-data/seed-practice";
import { seedInterviews } from "./seed-data/seed-interviews";
import { seedFinishedSession } from "./seed-data/seed-sessions";
import { seedRolesAndCandidates } from "./seed-data/seed-pipeline";
import { seedFinishedReports } from "./seed-data/seed-reports";

const env = loadEnv(
  databaseEnv
    .extend(migrationEnv.shape)
    .extend(authEnv.shape)
    .extend({ APP_URL: z.url(), NODE_ENV: z.string().default("development") }),
);
// The hackathon demo server runs NODE_ENV=production and opts in explicitly (ALLOW_DEMO_SEED=1).
if (env.NODE_ENV === "production" && process.env.ALLOW_DEMO_SEED !== "1") {
  console.error(
    "Refusing to seed demo accounts in production (set ALLOW_DEMO_SEED=1 for a demo server).",
  );
  process.exit(1);
}

// The fallback is for local development only: it's public in this repository, so production
// must set its own DEMO_PASSWORD (the judges' logins depend on it staying private).
if (process.env.NODE_ENV === "production" && !process.env.DEMO_PASSWORD) {
  console.error("DEMO_PASSWORD is required in production; the local default is public.");
  process.exit(1);
}
const PASSWORD = process.env.DEMO_PASSWORD || "demo-password-2026";
/** A general judge login on the main demo workspace (also used for local testing). */
const JUDGE_EMAIL = "judge@chiro.demo";
/**
 * Extra evaluator logins, each the owner of their own copy of the demo workspace, so one
 * person's clicks (approving a report, moving a candidate) never change what another sees, and
 * each has its own daily AI budget. The names come from the server's environment
 * (DEMO_EVALUATORS="First Last,First Last"), never from the repository; each signs in as
 * <first name>@chiro.demo.
 */
const JUDGES = (process.env.DEMO_EVALUATORS ?? "")
  .split(",")
  .map((name) => name.trim())
  .filter(Boolean)
  .map((name) => {
    const first = name.split(" ")[0]!.toLowerCase();
    return { name, first, email: `${first}@chiro.demo` };
  });
if (PASSWORD.length < 12) {
  console.error("DEMO_PASSWORD must be at least 12 characters.");
  process.exit(1);
}

type SeedWorkspace = {
  name: string;
  slug: string;
  domain: string;
  /** Gets the synthetic roles, candidates, interviews and personas. */
  demo: boolean;
  judge?: { email: string; name: string };
};
const WORKSPACES: SeedWorkspace[] = [
  {
    name: "Northwind Recruiting",
    slug: "northwind",
    domain: "northwind.example.com",
    demo: true,
    judge: { email: JUDGE_EMAIL, name: "Judge" },
  },
  { name: "Contoso Talent", slug: "contoso", domain: "contoso.example.com", demo: false },
  ...JUDGES.map((j) => ({
    name: "Northwind Recruiting",
    slug: `northwind-${j.first}`,
    domain: `${j.first}.northwind.example.com`,
    demo: true,
    judge: { email: j.email, name: j.name },
  })),
];
// Only for filming the explanation video (SEED_VIDEO=1): a clean demo workspace with a fictional hiring manager.
if (process.env.SEED_VIDEO === "1")
  WORKSPACES.push({
    name: "Northwind Recruiting",
    slug: "northwind-studio",
    domain: "studio.northwind.example.com",
    demo: true,
    judge: { email: "studio@chiro.demo", name: "Alex Rivera" },
  });

// Object storage is optional here: with it, the seeded CV's PDF is stored like an upload;
// without it, only its extracted text is seeded (the plan and the CV drawer still work).
const storageVars = storageEnv.safeParse(process.env);
const storage: Storage | null = storageVars.success
  ? createStorage({
      endpoint: storageVars.data.OBJECT_STORAGE_ENDPOINT,
      region: storageVars.data.OBJECT_STORAGE_REGION,
      bucket: storageVars.data.OBJECT_STORAGE_BUCKET,
      accessKeyId: storageVars.data.OBJECT_STORAGE_ACCESS_KEY_ID,
      secretAccessKey: storageVars.data.OBJECT_STORAGE_SECRET_ACCESS_KEY,
    })
  : null;

const app = createDatabase(env.DATABASE_URL, { max: 2 });
const owner = createDatabase(env.DATABASE_MIGRATION_URL, { max: 1 });
const auth = createAuth({
  db: app.db,
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.BETTER_AUTH_URL,
  appUrl: env.APP_URL,
  production: false,
  sendEmail: () => {}, // demo accounts are pre-verified; no emails
});

async function ensureAccount(email: string, name: string): Promise<string> {
  const [existing] = await app.db
    .select({ id: authSchema.authUser.id })
    .from(authSchema.authUser)
    .where(eq(authSchema.authUser.email, email));
  let authId = existing?.id;
  if (!authId) {
    const res = await auth.api.signUpEmail({ body: { email, password: PASSWORD, name } });
    authId = res.user.id;
  }
  await app.db
    .update(authSchema.authUser)
    .set({ emailVerified: true, name })
    .where(eq(authSchema.authUser.id, authId));

  // Older seeds created users without a sign-in ("seed|…" placeholder IDs). Link them to the
  // real account. Runs as the schema owner because app_user can't change auth_provider_id.
  await owner.db
    .update(schema.users)
    .set({ authProviderId: authId })
    .where(and(eq(schema.users.email, email), like(schema.users.authProviderId, "seed|%")));

  return upsertUser(app.db, { authProviderId: authId, email, displayName: name });
}

const rows: { workspace: string; role: string; email: string }[] = [];
const pipeline: string[] = [];

try {
  for (const ws of WORKSPACES) {
    const ids = {} as Record<Role, string>;
    for (const role of ROLES) {
      const email = `${role.replace("_", "-")}@${ws.domain}`;
      ids[role] = await ensureAccount(email, `${ws.name.split(" ")[0]} ${ROLE_LABELS[role]}`);
      rows.push({ workspace: ws.name, role: ROLE_LABELS[role], email });
    }

    const existing = (await listMyWorkspaces(app.db, ids.owner)).find((w) => w.slug === ws.slug);
    const workspaceId = existing?.workspaceId ?? randomUUID();
    await withWorkspace(app.db, { workspaceId, userId: ids.owner }, async (scope) => {
      if (!existing) {
        await insertWorkspace(scope, { name: ws.name, slug: ws.slug });
        await insertDefaultStages(scope);
        await recordAudit(scope, {
          action: "workspace.created",
          resourceType: "workspace",
          resourceId: workspaceId,
        });
      }
      // Idempotent per key, so workspaces seeded before spec 05 get them too (spec 05 D1).
      await insertDefaultRoundTypes(scope);
      await insertDefaultCaptureSettings(scope); // spec 06: notice v1 and capture settings
      for (const role of ROLES) {
        if (!(await isMember(scope, ids[role]))) {
          await insertMembership(scope, { userId: ids[role], role });
        }
      }
      // Synthetic roles and candidates for the demo workspace only (spec 04 Req 13).
      if (ws.demo) {
        const seeded = await seedRolesAndCandidates(scope, {
          ownerId: ids.owner,
          recruiterId: ids.recruiter,
          hiringManagerId: ids.hiring_manager,
        });
        pipeline.push(`${ws.name}: +${seeded.roles} roles, +${seeded.candidates} candidates`);
        // Synthetic interviews and one seeded plan (spec 05 task 12.1).
        const interviews = await seedInterviews(
          scope,
          { ownerId: ids.owner, recruiterId: ids.recruiter, interviewerId: ids.interviewer },
          { storage },
        );
        const cv = {
          stored: ", seeded CV stored",
          text_only: ", seeded CV text only (no object storage configured)",
          existing: "",
          none: "",
        }[interviews.cv];
        pipeline.push(
          `${ws.name}: +${interviews.interviews} interviews (${interviews.cancelled} cancelled), +${interviews.plans} seeded plans${cv}`,
        );
        // Fictional practice personas for the demo roles (spec 06 task 13.1, D17).
        const personas = await seedPracticePersonas(scope);
        pipeline.push(`${ws.name}: +${personas} practice personas`);
        // One finished, transcript-only session for the dashboard and playback (spec 06 task 27).
        const sessions = await seedFinishedSession(scope, {
          interviewerId: ids.interviewer,
          recruiterId: ids.recruiter,
        });
        pipeline.push(`${ws.name}: +${sessions} finished session`);

        // One account for judges that can see and do everything: an owner of the demo
        // workspace, also on every interview the owner runs (so it can open briefings, run
        // the desktop copilot and review). Idempotent.
        if (!ws.judge) return;
        const judgeId = await ensureAccount(ws.judge.email, ws.judge.name);
        if (!(await isMember(scope, judgeId)))
          await insertMembership(scope, { userId: judgeId, role: "owner" });
        const added = await scope.tx.execute(sql`
          insert into interview_participants (workspace_id, interview_id, user_id)
          select p.workspace_id, p.interview_id, ${judgeId}
          from interview_participants p
          where p.workspace_id = ${workspaceId} and p.user_id = ${ids.owner}
          on conflict (interview_id, user_id) do nothing`);
        pipeline.push(`${ws.slug}: ${ws.judge.email} on ${added.rowCount ?? 0} more interviews`);
        // Judges' copies get two finished interviews with AI reports (the main workspace
        // already has the originals they were exported from).
        if (ws.slug !== "northwind") {
          const reports = await seedFinishedReports(scope, {
            workspaceId,
            users: ids,
            viewers: [judgeId],
          });
          pipeline.push(`${ws.slug}: +${reports} finished AI reports`);
        }
      }
    });
  }

  console.warn("\nDemo accounts (local only). Password for all: " + PASSWORD + "\n");
  console.warn(
    `  Judges: ${JUDGE_EMAIL} (northwind), and one account per judge with its own copy:\n`,
  );
  for (const j of JUDGES)
    console.warn(`    ${j.name.padEnd(28)} ${j.email}  /app/northwind-${j.first}`);
  for (const r of rows) console.warn(`  ${r.workspace.padEnd(22)} ${r.role.padEnd(16)} ${r.email}`);
  for (const line of pipeline) console.warn(`  ${line}`);
  console.warn(`Sign in at ${env.APP_URL}/sign-in\n`);
} finally {
  await app.close();
  await owner.close();
  storage?.destroy();
}

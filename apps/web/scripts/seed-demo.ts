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
import { authEnv, databaseEnv, loadEnv, migrationEnv } from "@ii/validation";
import { and, eq, like } from "drizzle-orm";
import { z } from "zod";
import { createAuth } from "../src/server/auth/config";
import { seedRolesAndCandidates } from "./seed-data/seed-pipeline";

const env = loadEnv(
  databaseEnv
    .extend(migrationEnv.shape)
    .extend(authEnv.shape)
    .extend({ APP_URL: z.url(), NODE_ENV: z.string().default("development") }),
);
if (env.NODE_ENV === "production") {
  console.error("Refusing to seed demo accounts in production.");
  process.exit(1);
}

const PASSWORD = process.env.DEMO_PASSWORD || "demo-password-2026";
if (PASSWORD.length < 12) {
  console.error("DEMO_PASSWORD must be at least 12 characters.");
  process.exit(1);
}

const WORKSPACES = [
  { name: "Northwind Recruiting", slug: "northwind", domain: "northwind.example.com" },
  { name: "Contoso Talent", slug: "contoso", domain: "contoso.example.com" },
];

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
    .set({ emailVerified: true })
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
      for (const role of ROLES) {
        if (!(await isMember(scope, ids[role]))) {
          await insertMembership(scope, { userId: ids[role], role });
        }
      }
      // Synthetic roles and candidates for the demo workspace only (spec 04 Req 13).
      if (ws.slug === "northwind") {
        const seeded = await seedRolesAndCandidates(scope, {
          ownerId: ids.owner,
          recruiterId: ids.recruiter,
          hiringManagerId: ids.hiring_manager,
        });
        pipeline.push(`${ws.name}: +${seeded.roles} roles, +${seeded.candidates} candidates`);
      }
    });
  }

  console.warn("\nDemo accounts (local only). Password for all: " + PASSWORD + "\n");
  for (const r of rows) console.warn(`  ${r.workspace.padEnd(22)} ${r.role.padEnd(16)} ${r.email}`);
  for (const line of pipeline) console.warn(`  ${line}`);
  console.warn(`Sign in at ${env.APP_URL}/sign-in\n`);
} finally {
  await app.close();
  await owner.close();
}

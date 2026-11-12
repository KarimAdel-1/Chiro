import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "./client";
import { upsertUser } from "./repositories/lookups";

/**
 * Regression: right after sign-up, several requests (navigation, refresh, proxy) resolve the
 * same brand-new user at the same moment. `INSERT … ON CONFLICT (auth_provider_id)` only
 * arbitrates that one constraint; a concurrent loser can hit the `email` unique index first and
 * raise unique_violation, which the app reports as "email linked to a different account".
 */
const urls = inject("db");
let handle: ReturnType<typeof createDatabase>;

beforeAll(() => {
  handle = createDatabase(urls.appUrl, { max: 25 });
});
afterAll(async () => {
  await handle.close();
});

describe("upsert_user under concurrency", () => {
  it("resolves concurrent first sign-ins of one new user to a single row", async () => {
    for (let round = 0; round < 5; round++) {
      const providerId = `race-${randomUUID()}`;
      const input = {
        authProviderId: providerId,
        email: `${providerId}@race.example.com`,
        displayName: "Race",
      };
      const ids = await Promise.all(Array.from({ length: 20 }, () => upsertUser(handle.db, input)));
      expect(new Set(ids).size).toBe(1);
    }
  });

  it("still refuses a different identity claiming an existing email", async () => {
    const email = `taken-${randomUUID()}@race.example.com`;
    await upsertUser(handle.db, { authProviderId: `a-${randomUUID()}`, email, displayName: null });
    await expect(
      upsertUser(handle.db, { authProviderId: `b-${randomUUID()}`, email, displayName: null }),
    ).rejects.toMatchObject({ cause: { code: "23505", constraint: "users_email_unique" } });
  });
});

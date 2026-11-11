import { boolean, index, pgSchema, text, timestamp } from "drizzle-orm/pg-core";

/**
 * Better Auth tables (ADR-005), in their own `auth` PostgreSQL schema. They are NOT
 * tenant-owned: a person signs in once and may belong to many workspaces. Our own
 * `public.users` row links to `auth.user.id` through `users.auth_provider_id`.
 *
 * Field names match Better Auth's core model (checked against better-auth 1.7 `getAuthTables`);
 * columns are snake_case. Only the auth library reads or writes these tables.
 */

export const auth = pgSchema("auth");

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};

export const authUser = auth.table("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  ...timestamps,
});

export const authSession = auth.table(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: text("token").notNull().unique(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => authUser.id, { onDelete: "cascade" }),
    ...timestamps,
  },
  (t) => [index("auth_session_user_id_idx").on(t.userId)],
);

export const authAccount = auth.table(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => authUser.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    ...timestamps,
  },
  (t) => [index("auth_account_user_id_idx").on(t.userId)],
);

export const authVerification = auth.table(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ...timestamps,
  },
  (t) => [index("auth_verification_identifier_idx").on(t.identifier)],
);

/** The shape Better Auth's Drizzle adapter expects (model name → table). */
export const betterAuthTables = {
  user: authUser,
  session: authSession,
  account: authAccount,
  verification: authVerification,
};

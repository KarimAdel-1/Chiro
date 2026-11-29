/**
 * Production database roles, before migrations (run by the `init` service in
 * infra/docker/compose.prod.yml, as the Postgres
 * superuser). Creates app_migrator and app_user with the passwords from the environment, or
 * changes them to those passwords if the roles already exist. The repository's
 * infra/postgres/init/01-roles.sql then skips creating them, so the public development
 * passwords never apply on the server. Idempotent.
 */
import pg from "pg";

const { DATABASE_SUPERUSER_URL, APP_MIGRATOR_PASSWORD, APP_USER_PASSWORD } = process.env;
for (const [name, value] of Object.entries({
  DATABASE_SUPERUSER_URL,
  APP_MIGRATOR_PASSWORD,
  APP_USER_PASSWORD,
})) {
  if (!value) throw new Error(`${name} is not set`);
}

const client = new pg.Client({ connectionString: DATABASE_SUPERUSER_URL });
await client.connect();
for (const [role, password] of [
  ["app_migrator", APP_MIGRATOR_PASSWORD],
  ["app_user", APP_USER_PASSWORD],
]) {
  const { rowCount } = await client.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [role]);
  // Role names are fixed above; the password goes in as an escaped literal.
  const literal = client.escapeLiteral(password);
  await client.query(
    rowCount
      ? `ALTER ROLE ${role} PASSWORD ${literal}`
      : `CREATE ROLE ${role} LOGIN PASSWORD ${literal}`,
  );
}
await client.end();
console.warn("Database roles ready.");

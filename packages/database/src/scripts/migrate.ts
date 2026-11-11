import { loadEnv, migrationEnv } from "@ii/validation";
import { runMigrations } from "../migrate";

const env = loadEnv(migrationEnv);
await runMigrations(env.DATABASE_MIGRATION_URL);
console.warn("Migrations applied.");

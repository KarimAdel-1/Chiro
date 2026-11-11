import { defineConfig } from "drizzle-kit";

// `drizzle-kit generate` only reads the schema; it never needs a database connection.
export default defineConfig({
  dialect: "postgresql",
  schema: ["./src/schema.ts", "./src/auth-schema.ts"],
  out: "./drizzle",
});

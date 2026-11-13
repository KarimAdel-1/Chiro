// Add the project's MCP servers to .kiro/settings/mcp.json. Run it yourself:
//   node infra/dev/setup-mcp.mjs
// Kiro's agent isn't allowed to write MCP configs (they grant it new tools), so a person runs this.
// Existing servers (e.g. "github" from setup-github-mcp.ps1) are kept; servers defined here are
// added or updated. No secrets: the only credential is the local development database password,
// which is already public in .env.example and infra/postgres/init/01-roles.sql.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const configPath = resolve(root, ".kiro/settings/mcp.json");

// Local development database ONLY: port 5433 (`pnpm db:local` or `docker compose up -d`).
// Never point this at port 5432 (another local PostgreSQL) or any shared database.
const DATABASE_URI = "postgresql://app_migrator:app_migrator@localhost:5433/interview_intelligence";
if (!/^postgresql:\/\/[^@]+@localhost:5433\//.test(DATABASE_URI)) {
  throw new Error("The Postgres MCP server must point at localhost:5433 only.");
}

const servers = {
  // Browser automation for visual and end-to-end checks (Microsoft, Apache-2.0).
  playwright: {
    command: "npx",
    args: ["-y", "@playwright/mcp@0.0.85", "--browser=msedge", "--isolated"],
    disabled: false,
    autoApprove: [],
  },
  // Schema and RLS inspection on the local database. Restricted mode = read-only transactions
  // with a time limit. Pinned: 0.3.0 is the latest release (May 2025), MIT.
  postgres: {
    command: "uvx",
    args: ["postgres-mcp==0.3.0", "--access-mode=restricted"],
    env: { DATABASE_URI },
    disabled: false,
    autoApprove: [],
  },
  // Current library documentation (OpenAI, LangGraph.js, Next.js, Electron, …). Hosted, no key.
  context7: {
    url: "https://mcp.context7.com/mcp",
    disabled: false,
    autoApprove: [],
  },
};

let config = { mcpServers: {} };
if (existsSync(configPath)) {
  config = JSON.parse(readFileSync(configPath, "utf8"));
  config.mcpServers ??= {};
}
const kept = Object.keys(config.mcpServers).filter((name) => !(name in servers));
Object.assign(config.mcpServers, servers);

mkdirSync(dirname(configPath), { recursive: true });
writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n");

console.log(`Updated ${configPath}`);
console.log(`  added/updated: ${Object.keys(servers).join(", ")}`);
console.log(`  kept as they were: ${kept.join(", ") || "(none)"}`);
console.log(
  "Kiro reconnects MCP servers when this file changes. Check the MCP panel for green status.",
);
console.log(
  "The Postgres server needs the local database running: `docker compose up -d` or `pnpm db:local`.",
);

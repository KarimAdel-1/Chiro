import { pingDb } from "@/server/db";

// Readiness: dependencies reachable. Reports check names and pass/fail only, never errors,
// hostnames or connection strings. Storage joins this check with packages/storage (task 8).
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const checks = { database: await pingDb() };
  const ready = Object.values(checks).every(Boolean);
  return Response.json(
    { status: ready ? "ready" : "not_ready", checks },
    { status: ready ? 200 : 503, headers: { "cache-control": "no-store" } },
  );
}

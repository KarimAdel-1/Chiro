import { pingDb } from "@/server/db";
import { pingStorage } from "@/server/storage";

// Readiness: dependencies reachable. Reports check names and pass/fail only, never errors,
// hostnames or connection strings.
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const [database, storage] = await Promise.all([pingDb(), pingStorage()]);
  const checks = { database, storage };
  const ready = Object.values(checks).every(Boolean);
  return Response.json(
    { status: ready ? "ready" : "not_ready", checks },
    { status: ready ? 200 : 503, headers: { "cache-control": "no-store" } },
  );
}

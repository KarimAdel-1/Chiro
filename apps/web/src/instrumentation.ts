/**
 * Runs once when the server starts. Validates configuration early (fail fast, names only) and
 * enforces the auth startup assertion (Req 4.6).
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { getEnv } = await import("./server/env");
  const { assertAuthConfiguration, getAuthService } = await import("./server/auth/service");
  const env = getEnv();
  assertAuthConfiguration(env.NODE_ENV, getAuthService());
}

/**
 * Playwright globalSetup. `next dev` compiles each route on its first request, which can take
 * tens of seconds on a busy machine. Compile every page and API route the specs use BEFORE they
 * run, as a signed-in throwaway user (signed-out requests to /app are redirected by the proxy
 * before the page compiles, so a signed-out warm-up isn't enough). Then test timeouts measure
 * the app, not the compiler.
 */
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const LONG = 600_000; // per request: generous, only the compiler is slow here

async function call(path: string, init: RequestInit & { cookie?: string } = {}): Promise<Response> {
  const { cookie, headers, ...rest } = init;
  return fetch(new URL(path, BASE), {
    redirect: "manual",
    signal: AbortSignal.timeout(LONG),
    ...rest,
    headers: {
      origin: BASE,
      ...(rest.body ? { "content-type": "application/json" } : {}),
      ...(cookie ? { cookie } : {}),
      ...(headers as Record<string, string> | undefined),
    },
  });
}

async function waitForServer(): Promise<void> {
  const deadline = Date.now() + LONG;
  while (Date.now() < deadline) {
    try {
      if ((await call("/api/health")).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`The web app at ${BASE} did not become healthy. Start it with \`pnpm dev\`.`);
}

export default async function warmUp(): Promise<void> {
  await waitForServer();

  // Signed-out pages.
  for (const p of [
    "/sign-up",
    "/sign-in",
    "/verified",
    "/dev/outbox",
    "/invite/" + "A".repeat(43),
  ]) {
    await call(p);
  }

  // One fixed throwaway account, reused across runs: sign in, and sign up only the first time.
  // Sign-up is rate-limited per IP (5/min), and the specs need those for their own users.
  const run = `warm-${Date.now().toString(36)}`;
  const account = { email: "warm-up@smoke.example.com", password: "warm-up-password-2026" };
  let auth = await call("/api/auth/sign-in/email", {
    method: "POST",
    body: JSON.stringify(account),
  });
  if (auth.status === 401) {
    auth = await call("/api/auth/sign-up/email", {
      method: "POST",
      body: JSON.stringify({ ...account, name: "Warm Up" }),
    });
  }
  if (!auth.ok) throw new Error(`Warm-up sign-in failed (HTTP ${auth.status}).`);
  const cookie = auth.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");

  const created = await call("/api/v1/workspaces", {
    method: "POST",
    cookie,
    body: JSON.stringify({ name: `Warm ${run}` }),
  });
  if (!created.ok) throw new Error(`Warm-up workspace creation failed (HTTP ${created.status}).`);
  const { workspace } = (await created.json()) as { workspace: { id: string; slug: string } };

  // Signed-in pages and the API routes the specs call.
  const ws = `/app/${workspace.slug}`;
  for (const p of [
    "/app",
    "/app/new",
    ws,
    `${ws}/reports`,
    `${ws}/settings/members`,
    `${ws}/settings/audit`,
    "/api/v1/me",
  ]) {
    await call(p, { cookie });
  }
  // Roles and candidates journey (spec 04 task 13): a throwaway role and candidate, so the
  // detail pages compile; the mutation routes compile on any request, so empty bodies will do.
  const api = `/api/v1/workspaces/${workspace.id}`;
  const roleRes = await call(`${api}/roles`, {
    method: "POST",
    cookie,
    body: JSON.stringify({ title: "Warm-up role" }),
  });
  const candRes = await call(`${api}/candidates`, {
    method: "POST",
    cookie,
    body: JSON.stringify({ fullName: "Warm Up Candidate" }),
  });
  const roleId = roleRes.ok ? ((await roleRes.json()) as { role: { id: string } }).role.id : null;
  const candId = candRes.ok
    ? ((await candRes.json()) as { candidate: { id: string } }).candidate.id
    : null;
  const none = "00000000-0000-4000-8000-000000000000";
  for (const p of [
    `${ws}/roles`,
    `${ws}/candidates`,
    ...(roleId ? [`${ws}/roles/${roleId}`, `${ws}/roles/${roleId}?tab=rubric`] : []),
    ...(candId ? [`${ws}/candidates/${candId}`] : []),
  ]) {
    await call(p, { cookie });
  }
  // Interview prep journey (spec 05 task 13): the Interviews board and the prep page (an unknown
  // ID still compiles the page before it answers 404), and every interview and plan route.
  for (const p of [`${ws}/interviews`, `${ws}/interviews/${none}`]) {
    await call(p, { cookie });
  }
  const iv = `${api}/interviews/${none}`;
  for (const p of [
    `${api}/interviews`,
    iv,
    `${iv}/cancel`,
    `${iv}/cv`,
    `${iv}/plan`,
    `${iv}/plan/generate`,
    `${iv}/plan/items`,
    `${iv}/plan/items/${none}`,
    `${iv}/plan/order`,
    `${iv}/plan/templates`,
    `${api}/applications/${none}/cv-analysis`,
  ]) {
    await call(p, { method: "POST", cookie, body: "{}" });
  }
  await call(`${api}/interviews`, { cookie });
  await call(`${iv}/plan`, { cookie });

  // Practice interview (spec 06, the @fake spec): the setup and session pages and their API.
  for (const p of [`${ws}/interviews/practice`, `${ws}/interviews/practice/${none}`]) {
    await call(p, { cookie });
  }
  for (const p of [
    `${api}/practice/personas`,
    `${api}/practice-sessions`,
    `${api}/practice-sessions/${none}/end`,
    `${api}/practice-sessions/${none}/stt-token`,
  ]) {
    await call(p, { method: "POST", cookie, body: "{}" });
  }
  await call(`${api}/practice/personas?roleId=${none}`, { cookie });
  await call(`${api}/practice-sessions/${none}`, { cookie });

  for (const p of [
    `${api}/roles/${roleId ?? none}/requirements`,
    `${api}/roles/${roleId ?? none}/rubric/versions`,
    `${api}/roles/${roleId ?? none}/rubric/versions/${none}`,
    `${api}/roles/${roleId ?? none}/rubric/versions/${none}/publish`,
    `${api}/candidates/${candId ?? none}/documents`,
    `${api}/candidates/${candId ?? none}/timeline`,
    `${api}/applications/${none}/stage`,
  ]) {
    await call(p, { method: "POST", cookie, body: "{}" });
  }

  await call(`/api/v1/workspaces/${workspace.id}/invitations`, {
    method: "POST",
    cookie,
    body: JSON.stringify({ email: `${run}-invitee@smoke.example.com`, role: "interviewer" }),
  });
  await call("/api/v1/invitations/accept", {
    method: "POST",
    cookie,
    body: JSON.stringify({ token: "A".repeat(43) }),
  });
  await call("/api/auth/sign-out", { method: "POST", cookie, body: "{}" });
}

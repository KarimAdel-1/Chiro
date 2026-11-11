import "server-only";
import { listMyWorkspaces, withWorkspace, type MyWorkspace, type Scope } from "@ii/database";
import type { CurrentUser } from "@ii/shared";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { getDb } from "../db";
import { getEnv } from "../env";
import { getCurrentUser } from "./service";

/**
 * Server-component helpers for /app pages. These are the real access checks for pages
 * (proxy.ts only redirects when no cookie exists). Cached per request.
 */

export const getPageUser = cache(async (): Promise<CurrentUser | null> => {
  const req = new Request(new URL("/", getEnv().APP_URL), { headers: await headers() });
  return getCurrentUser(req);
});

export async function requireUser(nextPath = "/app"): Promise<CurrentUser> {
  const user = await getPageUser();
  if (!user) redirect(`/sign-in?next=${encodeURIComponent(nextPath)}`);
  return user;
}

export const getMyWorkspaces = cache(async (userId: string): Promise<MyWorkspace[]> =>
  listMyWorkspaces(getDb(), userId),
);

/**
 * The caller's membership in the workspace with this slug. Unknown slugs and workspaces the
 * user doesn't belong to both give 404, so pages never reveal that a workspace exists.
 */
export async function requireWorkspace(
  slug: string,
): Promise<{ user: CurrentUser; workspace: MyWorkspace; workspaces: MyWorkspace[] }> {
  const user = await requireUser(`/app/${encodeURIComponent(slug)}`);
  const workspaces = await getMyWorkspaces(user.id);
  const workspace = workspaces.find((w) => w.slug === slug);
  if (!workspace) notFound();
  return { user, workspace, workspaces };
}

/**
 * Run `fn` inside the workspace's RLS-scoped transaction for a page, as the signed-in member.
 * Pages must still check `can(role, …)` before calling this for permission-gated data.
 */
export async function withPageWorkspace<T>(
  workspace: MyWorkspace,
  user: CurrentUser,
  fn: (scope: Scope) => Promise<T>,
): Promise<T> {
  return withWorkspace(getDb(), { workspaceId: workspace.workspaceId, userId: user.id }, fn);
}

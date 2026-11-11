import { z } from "zod";

/** API contracts for workspaces (Phase 0, Req 5). Shared by route handlers and the web UI. */

export const workspaceName = z
  .string()
  .trim()
  .min(2, "Use at least 2 characters")
  .max(80, "Use at most 80 characters");

export const CreateWorkspaceInput = z.object({ name: workspaceName });
export type CreateWorkspaceInput = z.infer<typeof CreateWorkspaceInput>;

export const RenameWorkspaceInput = z.object({ name: workspaceName });
export type RenameWorkspaceInput = z.infer<typeof RenameWorkspaceInput>;

/** Slugs that would collide with routes under /app. */
export const RESERVED_SLUGS = new Set(["new", "settings", "api", "invite", "admin", "account"]);

/** URL-safe slug from a workspace name: lowercase ASCII, digits and single hyphens, ≤ 40 chars. */
export function slugify(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  if (slug.length < 2 || RESERVED_SLUGS.has(slug)) return `workspace${slug ? `-${slug}` : ""}`;
  return slug;
}

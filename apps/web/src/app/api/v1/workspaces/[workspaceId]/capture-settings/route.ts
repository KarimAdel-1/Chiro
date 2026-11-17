import { CaptureSettingsBody } from "@ii/validation";
import { withApi, workspaceParams } from "@/server/api/with-api";
import { getCaptureSettingsView, updateCaptureSettingsAs } from "@/server/services/live-sessions";

export const dynamic = "force-dynamic";

/** Capture settings and the current notice version (spec 06 Req 4): read by any member. */
export const GET = withApi({
  permission: "workspace.read",
  params: workspaceParams,
  handler: async ({ scope }) => getCaptureSettingsView(scope),
});

/** Owner update: a change of notice text, consent mode or recording creates a new version. */
export const PUT = withApi({
  permission: "capture_settings.manage",
  params: workspaceParams,
  body: CaptureSettingsBody,
  handler: async ({ scope, body }) => updateCaptureSettingsAs(scope, body),
});

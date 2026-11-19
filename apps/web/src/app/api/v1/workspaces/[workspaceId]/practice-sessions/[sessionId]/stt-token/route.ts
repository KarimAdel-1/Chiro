import { loadSttTokenMinter } from "@ii/ai/stt";
import { recordAudit } from "@ii/database";
import { errors } from "@ii/shared";
import { EmptyBody } from "@ii/validation";
import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { getEnv } from "@/server/env";
import { rateLimit } from "@/server/rate-limit";
import { sessionLanguage } from "@/server/services/live-sessions";
import { requireOwnPractice } from "@/server/services/practice";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), sessionId: z.uuid() });

/**
 * A short-lived transcription secret for the browser microphone (spec 06 Req 31.1): the same
 * minter and checks as the desktop token, for the owner of a running practice session. The
 * provider key never leaves the server; the token is never logged or audited.
 */
export const POST = withApi({
  permission: "practice.run",
  params,
  body: EmptyBody,
  handler: async ({ scope, params }) => {
    const session = await requireOwnPractice(scope, params.sessionId);
    if (session.status !== "in_progress") throw errors.sessionNotActive();
    const minter = loadSttTokenMinter(getEnv());
    if (!minter) throw errors.aiNotConfigured();
    rateLimit(`stt:${session.id}`, 6, 60_000);
    const language = await sessionLanguage(scope, session);
    const token = await minter.mint({ channel: "browser", language }).catch(() => {
      throw errors.sttUnavailable();
    });
    await recordAudit(scope, {
      action: "stt_token.minted",
      resourceType: "session",
      resourceId: session.id,
      metadata: { channel: "browser", mode: token.mode },
    });
    return {
      token: token.token,
      expiresAt: token.expiresAt.toISOString(),
      model: token.model,
      mode: token.mode,
    };
  },
});

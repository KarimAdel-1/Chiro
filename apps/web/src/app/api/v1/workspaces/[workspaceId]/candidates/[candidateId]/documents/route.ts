import { CV_MAX_BYTES, CV_MIME_TYPES } from "@ii/shared";
import { z } from "zod";
import { created, withApi } from "@/server/api/with-api";
import { uploadCv } from "@/server/services/documents";
import { getStorage } from "@/server/storage";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), candidateId: z.uuid() });

/**
 * Upload a CV as the raw request body (design.md "Raw-body uploads"): PDF or DOCX, ≤ 10 MB.
 * The file name comes URL-encoded in `x-file-name` and is only used for display.
 */
export const POST = withApi({
  permission: "candidates.manage",
  params,
  rawBody: { maxBytes: CV_MAX_BYTES, types: CV_MIME_TYPES },
  handler: async ({ scope, workspace, params, raw, req, onRollback }) => {
    let fileName: string | null;
    try {
      fileName = decodeURIComponent(req.headers.get("x-file-name") ?? "");
    } catch {
      fileName = null; // malformed encoding: fall back to the default name
    }
    const document = await uploadCv(
      scope,
      workspace.role,
      getStorage(),
      {
        candidateId: params.candidateId,
        bytes: raw!.bytes,
        contentType: raw!.contentType,
        fileName,
      },
      onRollback,
    );
    return created({ document });
  },
});

import { buildKey, type Storage } from "@ii/storage";
import { CandidateJobPayload } from "@ii/validation";
import type { Job } from "pg-boss";
import type { Logger } from "pino";

/**
 * `candidate.files.delete` (Req 6.4): remove every stored file of a deleted candidate.
 *
 * Enqueued in the same transaction as the candidate's deletion, so it runs only if the rows are
 * really gone. It deletes the whole candidate folder (not a list of keys read earlier), so a CV
 * uploaded just before the deletion is removed too. Storage errors throw, and pg-boss retries
 * until storage answers. Idempotent: deleting an empty folder succeeds.
 */
export async function processCandidateFilesDelete(
  deps: { storage: Storage; logger: Logger },
  job: Pick<Job<unknown>, "id" | "data">,
): Promise<{ outcome: "deleted" | "invalid_payload"; files?: number }> {
  const parsed = CandidateJobPayload.safeParse(job.data);
  if (!parsed.success) {
    deps.logger.warn({ jobId: job.id }, "candidate.files.delete: invalid payload");
    return { outcome: "invalid_payload" };
  }
  const { workspaceId, candidateId } = parsed.data;
  const prefix = `${buildKey(workspaceId, "candidates", candidateId)}/`;
  const files = await deps.storage.deletePrefix({ workspaceId }, prefix);
  deps.logger.info({ jobId: job.id, candidateId, files }, "candidate files deleted");
  return { outcome: "deleted", files };
}

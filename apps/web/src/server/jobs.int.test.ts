import { randomUUID } from "node:crypto";
import { withWorkspace } from "@ii/database";
import { JOBS } from "@ii/validation";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeWorkspace, type WorkspaceFixture } from "../../test/helpers";
import { getDb } from "./db";
import { enqueue, getJobQueue, stopJobQueue } from "./jobs";

describe("transactional job enqueue (spec 04 task 4.3)", () => {
  let ws: WorkspaceFixture;
  let other: WorkspaceFixture;

  beforeAll(async () => {
    ws = await makeWorkspace(getDb(), "jobs");
    other = await makeWorkspace(getDb(), "jobs-other");
  });

  afterAll(async () => {
    await stopJobQueue();
  });

  const ctx = () => ({ workspaceId: ws.id, userId: ws.members.owner.userId });

  it("creates the job when the transaction commits", async () => {
    const documentId = randomUUID();
    const id = await withWorkspace(getDb(), ctx(), (scope) =>
      enqueue(scope, JOBS.cvExtract, { workspaceId: ws.id, documentId }),
    );
    const job = await (await getJobQueue()).getJobById(JOBS.cvExtract, id);
    expect(job?.state).toBe("created");
    expect(job?.data).toEqual({ workspaceId: ws.id, documentId });
  });

  it("leaves no job when the transaction rolls back", async () => {
    let id: string | undefined;
    await expect(
      withWorkspace(getDb(), ctx(), async (scope) => {
        id = await enqueue(scope, JOBS.cvExtract, { workspaceId: ws.id, documentId: randomUUID() });
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");
    expect(id).toBeTruthy();
    expect(await (await getJobQueue()).getJobById(JOBS.cvExtract, id!)).toBeNull();
  });

  it("refuses a payload for another workspace", async () => {
    await expect(
      withWorkspace(getDb(), ctx(), (scope) =>
        enqueue(scope, JOBS.cvExtract, { workspaceId: other.id, documentId: randomUUID() }),
      ),
    ).rejects.toThrow(/does not match/);
  });

  it("refuses payloads with extra fields (IDs only, no content)", async () => {
    await expect(
      withWorkspace(getDb(), ctx(), (scope) =>
        enqueue(scope, JOBS.cvExtract, {
          workspaceId: ws.id,
          documentId: randomUUID(),
          text: "CV content",
        } as never),
      ),
    ).rejects.toThrow();
  });

  it("starting the producer again is harmless (queues are idempotent)", async () => {
    await stopJobQueue();
    await expect(getJobQueue()).resolves.toBeTruthy();
  });
});

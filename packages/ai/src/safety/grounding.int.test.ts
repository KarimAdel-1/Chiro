import { randomUUID } from "node:crypto";
import {
  createDatabase,
  insertKbDocument,
  insertMembership,
  insertWorkspace,
  replaceKbChunks,
  upsertUser,
  withWorkspace,
  type Scope,
  type WorkspaceContext,
} from "@ii/database";
import type {} from "@ii/database/testing/global-setup";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { checkGrounding, kbChunkLookup } from "./grounding";

/** Spec 02 task 7.3: chunk citations resolve only inside the workspace (Req 8.4, RLS). */

const urls = inject("db");
const app = createDatabase(urls.appUrl, { max: 2 });
const db = app.db;

async function workspace(tag: string): Promise<WorkspaceContext> {
  const userId = await upsertUser(db, { authProviderId: `test|${tag}`, email: `${tag}@test.dev` });
  const workspaceId = randomUUID();
  await withWorkspace(db, { workspaceId, userId }, async (s) => {
    await insertWorkspace(s, { name: tag, slug: tag });
    await insertMembership(s, { userId, role: "owner" });
  });
  return { workspaceId, userId };
}

const scoped =
  (ws: WorkspaceContext) =>
  <T>(fn: (s: Scope) => Promise<T>) =>
    withWorkspace(db, ws, fn);

let A: WorkspaceContext;
let B: WorkspaceContext;
let chunkId = "";

beforeAll(async () => {
  const t = Date.now();
  A = await workspace(`gr-a${t}`);
  B = await workspace(`gr-b${t}`);
  await withWorkspace(db, A, async (s) => {
    const doc = await insertKbDocument(s, {
      kind: "guideline",
      title: "Interview guide",
      sourceRef: "upload",
      contentHash: randomUUID(),
    });
    const [c] = await replaceKbChunks(s, doc.id, [
      {
        ordinal: 0,
        text: "Always ask for a concrete example of an incident the candidate handled.",
        sourceLocation: { charStart: 0, charEnd: 72 },
        contentHash: randomUUID(),
      },
    ]);
    chunkId = c!.id;
  });
});

afterAll(async () => {
  await app.close();
});

describe("chunk grounding", () => {
  it("accepts a real chunk and quote in its own workspace", async () => {
    expect(
      await checkGrounding(
        [{ kind: "chunk", id: chunkId, quote: "a concrete example of an incident" }],
        { chunk: kbChunkLookup(scoped(A)) },
      ),
    ).toEqual([]);
  });

  it("treats another workspace's chunk, a made-up ID and a wrong quote as problems", async () => {
    expect(
      await checkGrounding([{ kind: "chunk", id: chunkId }], { chunk: kbChunkLookup(scoped(B)) }),
    ).toEqual([{ index: 0, kind: "chunk", problem: "unknown_id" }]);
    expect(
      await checkGrounding(
        [
          { kind: "chunk", id: randomUUID() },
          { kind: "chunk", id: "not-a-uuid" },
          { kind: "chunk", id: chunkId, quote: "never ask for examples" },
        ],
        { chunk: kbChunkLookup(scoped(A)) },
      ),
    ).toEqual([
      { index: 0, kind: "chunk", problem: "unknown_id" },
      { index: 1, kind: "chunk", problem: "unknown_id" },
      { index: 2, kind: "chunk", problem: "quote_mismatch" },
    ]);
  });
});

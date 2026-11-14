import { randomUUID } from "node:crypto";
import {
  createDatabase,
  deleteKbDocument,
  hasVectorColumns,
  insertKbDocument,
  insertMembership,
  insertWorkspace,
  listKbChunks,
  upsertUser,
  withWorkspace,
  type WorkspaceContext,
} from "@ii/database";
import type {} from "@ii/database/testing/global-setup";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { ModelConfig } from "../config/models";
import { unlimitedBudget } from "../gateway/budget";
import { AiGateway } from "../gateway/gateway";
import { MemoryUsageLedger } from "../gateway/ledger";
import { ModelRouter } from "../gateway/router";
import { FakeLlmProvider } from "../providers/fake";
import { ingestDocument } from "./ingest";
import { retrieveChunks } from "./retrieve";

/** Spec 02 task 9 verify: ingest + hybrid retrieval with the fake embedder (Req 9.1–9.6). */

const urls = inject("db");
const app = createDatabase(urls.appUrl, { max: 4 });
const db = app.db;
const PRICES = { "m-emb": { input: 0.02, cachedInput: 0.02, output: 0 } };
const CONFIG: ModelConfig = {
  fast: { model: "m-emb", fallback: null },
  balanced: { model: "m-emb", fallback: null },
  advanced: { model: "m-emb", fallback: null },
  small: { model: "m-emb", fallback: null },
  embedding: { model: "m-emb", fallback: null },
};

const provider = new FakeLlmProvider();
const gateway = new AiGateway({
  provider,
  router: new ModelRouter(CONFIG, PRICES),
  ledger: new MemoryUsageLedger(),
});
const call = {
  workflowRunId: null,
  agent: { id: "rag.ingest", version: 1 },
  budget: unlimitedBudget(),
  signal: new AbortController().signal,
};

const GUIDE = `# Backend interview guide

## Databases

Ask how they chose indexes for a slow query, and what they measured before and after.

## Incidents

Ask for a concrete incident: what broke, how they found the cause, and what they changed afterwards.

## Testing

Ask how they decide what to cover with integration tests versus unit tests.`;

async function workspace(tag: string): Promise<WorkspaceContext> {
  const userId = await upsertUser(db, { authProviderId: `test|${tag}`, email: `${tag}@test.dev` });
  const workspaceId = randomUUID();
  await withWorkspace(db, { workspaceId, userId }, async (s) => {
    await insertWorkspace(s, { name: tag, slug: tag });
    await insertMembership(s, { userId, role: "owner" });
  });
  return { workspaceId, userId };
}
const newDoc = (ws: WorkspaceContext, title: string) =>
  withWorkspace(db, ws, (s) =>
    insertKbDocument(s, {
      kind: "guideline",
      title,
      sourceRef: "upload",
      contentHash: randomUUID(),
    }),
  );

let vector = false;
let A: WorkspaceContext;
let B: WorkspaceContext;

beforeAll(async () => {
  vector = await db.transaction((tx) => hasVectorColumns(tx));
  const t = Date.now();
  A = await workspace(`rag-a${t}`);
  B = await workspace(`rag-b${t}`);
});

afterAll(async () => {
  await app.close();
});

describe("RAG ingest and retrieval", () => {
  it("ingests with the cache, retrieves by meaning and words, and stays in the workspace", async (ctx) => {
    if (!vector) ctx.skip();
    const doc = await newDoc(A, "Guide");
    const first = await ingestDocument({ db, gateway }, A, doc.id, GUIDE, call, {
      maxChars: 160,
      overlapChars: 20,
    });
    expect(first.chunks).toBeGreaterThan(2);
    expect(first.fromCache).toBe(0);
    const embeddedTexts = provider.embedCalls.flatMap((c) => c.input).length;

    // Re-ingesting the same text pays for nothing (Req 9.6) and replaces the chunks.
    const again = await ingestDocument({ db, gateway }, A, doc.id, GUIDE, call, {
      maxChars: 160,
      overlapChars: 20,
    });
    expect(again).toEqual({ chunks: first.chunks, embedded: 0, fromCache: first.chunks });
    expect(provider.embedCalls.flatMap((c) => c.input).length).toBe(embeddedTexts);

    const chunks = await withWorkspace(db, A, (s) => listKbChunks(s, doc.id));
    expect(
      chunks.every(
        (c) =>
          GUIDE.slice(Number(c.sourceLocation.charStart), Number(c.sourceLocation.charEnd)) ===
          c.text,
      ),
    ).toBe(true);

    const hits = await retrieveChunks({ db, gateway }, A, "concrete incident what broke", call, {
      k: 3,
    });
    expect(hits[0]?.text).toMatch(/concrete incident/);
    expect(hits[0]).toMatchObject({ documentId: doc.id, sourceLocation: { heading: "Incidents" } });
    expect(hits.length).toBeLessThanOrEqual(3);

    // Another workspace finds nothing (Req 9.4), and filters apply.
    expect(await retrieveChunks({ db, gateway }, B, "concrete incident what broke", call)).toEqual(
      [],
    );
    expect(
      await retrieveChunks({ db, gateway }, A, "incident", call, { kinds: ["question_bank"] }),
    ).toEqual([]);
  });

  it("deleting a document removes its chunks, embeddings and unused cache entries (Req 9.5)", async (ctx) => {
    if (!vector) ctx.skip();
    const doc = await newDoc(A, "Temp");
    await ingestDocument(
      { db, gateway },
      A,
      doc.id,
      "Ask about flaky test quarantine policies.",
      call,
    );
    expect(
      (await retrieveChunks({ db, gateway }, A, "flaky test quarantine", call)).some(
        (h) => h.documentId === doc.id,
      ),
    ).toBe(true);
    await withWorkspace(db, A, (s) => deleteKbDocument(s, doc.id));
    expect(
      (await retrieveChunks({ db, gateway }, A, "flaky test quarantine", call)).some(
        (h) => h.documentId === doc.id,
      ),
    ).toBe(false);
    const before = provider.embedCalls.length;
    const redo = await newDoc(A, "Temp again");
    const res = await ingestDocument(
      { db, gateway },
      A,
      redo.id,
      "Ask about flaky test quarantine policies.",
      call,
    );
    expect(res.fromCache).toBe(0); // the cache entry went with the deleted document
    expect(provider.embedCalls.length).toBe(before + 1); // paid again: one embedding call
  });

  it("refuses a document from another workspace", async (ctx) => {
    if (!vector) ctx.skip();
    const doc = await newDoc(B, "B's guide");
    await expect(ingestDocument({ db, gateway }, A, doc.id, "text", call)).rejects.toThrow(
      /not found/,
    );
  });
});

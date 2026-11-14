import { createHash, randomUUID } from "node:crypto";
import { Writable } from "node:stream";
import { TIERS, type ModelConfig } from "@ii/ai";
import { FakeLlmProvider } from "@ii/ai/testing";
import type {} from "@ii/database/testing/global-setup";
import {
  createDatabase,
  insertCandidate,
  insertDocument,
  insertMembership,
  insertWorkspace,
  latestProfile,
  listLlmUsageForRun,
  upsertUser,
  withWorkspace,
  schema,
} from "@ii/database";
import { CV_MIME } from "@ii/shared";
import { makePdf, SAMPLE_CV_LINES } from "@ii/shared/testing/cv-fixtures";
import { buildKey, createStorage, type Storage } from "@ii/storage";
import type {} from "@ii/storage/testing/global-setup";
import { CandidateProfileData, JOBS } from "@ii/validation";
import { sql } from "drizzle-orm";
import { fromDrizzle } from "pg-boss";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { startWorker, type RunningWorker } from "../src/worker";

/**
 * Spec 04 task 12.1: upload → `cv.extract` → `cv.parse` → `ai.workflow.run` → AI profile, through
 * the running worker on real PostgreSQL and SeaweedFS, with the fake provider (no network).
 */

const urls = inject("db");
const storageConfig = inject("storage");
const MODELS = Object.fromEntries(
  TIERS.map((t) => [t, { model: "m-test", fallback: null }]),
) as ModelConfig;

const q = (text: string) => ({ text, quote: text });
const PARSED = {
  headline: q("Senior Backend Engineer"),
  summary: null,
  skills: [q("TypeScript"), q("PostgreSQL")],
  experience: [
    {
      company: q("Northwind Logistics"),
      title: q("Backend Engineer"),
      start: "2021",
      end: "present",
      points: [q("Led the migration of the order service to PostgreSQL 16 & Kubernetes (2023).")],
    },
  ],
  education: [],
  claims: [q("Led the migration of the order service to PostgreSQL 16")],
};

describe.skipIf(!storageConfig)("cv.parse through the worker", () => {
  const app = createDatabase(urls.appUrl, { max: 4 });
  const provider = new FakeLlmProvider().on((r) => r.output?.name === "candidates_cv_parser", {
    kind: "json",
    value: PARSED,
  });
  const logLines: string[] = [];
  const logger = pino(
    { level: "debug" },
    new Writable({ write: (c, _e, cb) => (logLines.push(String(c)), cb()) }),
  );
  let storage: Storage;
  let worker: RunningWorker;
  let workspaceId: string;
  let userId: string;

  beforeAll(async () => {
    storage = createStorage(storageConfig!);
    worker = await startWorker({
      databaseUrl: urls.appUrl,
      storage: storageConfig!,
      healthPort: 0,
      logger,
      ai: {
        provider,
        models: MODELS,
        prices: { "m-test": { input: 1, cachedInput: 0.1, output: 4 } },
        cancelPollMs: 50,
      },
    });
    userId = await upsertUser(app.db, {
      authProviderId: `test|parse-${randomUUID()}`,
      email: `parse-${randomUUID().slice(0, 8)}@test.dev`,
    });
    workspaceId = randomUUID();
    await withWorkspace(app.db, { workspaceId, userId }, async (s) => {
      await insertWorkspace(s, { name: "Parse WS", slug: `parse-${workspaceId.slice(0, 8)}` });
      await insertMembership(s, { userId, role: "owner" });
    });
  });

  afterAll(async () => {
    await worker.stop();
    storage.destroy();
    await app.close();
  });

  async function upload(bytes: Uint8Array) {
    const scope = { workspaceId, userId };
    const candidateId = await withWorkspace(
      app.db,
      scope,
      async (s) => (await insertCandidate(s, { fullName: "Jordan Sample", createdBy: userId })).id,
    );
    const documentId = randomUUID();
    const key = buildKey(workspaceId, "candidates", candidateId, "documents", documentId);
    await storage.putObject({ workspaceId }, { key, body: bytes, contentType: CV_MIME.pdf });
    await withWorkspace(app.db, scope, async (s) => {
      await insertDocument(s, {
        id: documentId,
        candidateId,
        storageKey: key,
        mime: CV_MIME.pdf,
        sizeBytes: bytes.byteLength,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        originalName: "cv.pdf",
        uploadedBy: userId,
      });
      await worker.boss.send(
        JOBS.cvExtract,
        { workspaceId, documentId },
        { db: fromDrizzle(s.tx, sql) },
      );
    });
    return { candidateId, documentId };
  }

  async function profileOf(candidateId: string) {
    for (let i = 0; i < 120; i++) {
      const p = await withWorkspace(app.db, { workspaceId, userId: null }, (s) =>
        latestProfile(s, candidateId),
      );
      if (p) return p;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error("no profile");
  }

  it("parses an uploaded CV into a sourced AI profile, and records the run and its cost", async () => {
    const pdf = makePdf([...SAMPLE_CV_LINES]);
    const { candidateId, documentId } = await upload(pdf);
    const profile = await profileOf(candidateId);
    expect(profile).toMatchObject({ origin: "ai", documentId, reviewedBy: null });
    const data = CandidateProfileData.parse(profile.data);
    expect(data.skills.map((f) => f.text)).toEqual(["TypeScript", "PostgreSQL"]);
    expect(data.experience[0]?.points[0]?.source).toMatchObject({ kind: "cv" });

    const runs = await withWorkspace(app.db, { workspaceId, userId: null }, (s) =>
      s.tx.select().from(schema.workflowRuns),
    );
    expect(runs).toHaveLength(1);
    const run = runs[0]!;
    expect(run).toMatchObject({
      type: "cv.parse",
      idempotencyKey: `cv.parse:${documentId}`,
      createdBy: null,
    });
    // The run finishes just after the profile commits.
    for (
      let i = 0;
      i < 40 &&
      (
        await withWorkspace(app.db, { workspaceId, userId: null }, (s) =>
          s.tx.select().from(schema.workflowRuns),
        )
      )[0]!.status !== "succeeded";
      i++
    ) {
      await new Promise((r) => setTimeout(r, 100));
    }
    const ledger = await withWorkspace(app.db, { workspaceId, userId: null }, (s) =>
      listLlmUsageForRun(s, run.id),
    );
    expect(ledger.map((l) => [l.agentId, l.status])).toEqual([["candidates.cv_parser", "ok"]]);
    const cps = await withWorkspace(app.db, { workspaceId, userId: null }, (s) =>
      s.tx.select().from(schema.graphCheckpoints),
    );
    expect(cps.filter((c) => c.threadId === run.id)).toEqual([]);
    // No CV content in the logs.
    expect(logLines.join("")).not.toMatch(/Northwind|TypeScript|Jordan/);
  });

  it("copies the profile for the same file uploaded again, without a model call", async () => {
    const before = provider.calls.length;
    const { candidateId } = await upload(makePdf([...SAMPLE_CV_LINES]));
    const profile = await profileOf(candidateId);
    expect(profile.parser).toMatchObject({ cachedFromProfileId: expect.any(String) });
    expect(provider.calls.length).toBe(before);
  });
});

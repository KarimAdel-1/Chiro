import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Spec 06 task 29.1 (Req 29.1): every audit event the requirement lists is written somewhere,
 * under exactly that name, and no other spec 06 audit name appears unless it's on the short
 * list below (a distinct event, not a duplicate). Reads the `action:` of `recordAudit` calls and
 * the action argument of `auditEverywhere` across the apps and packages.
 */

const REQUIRED = [
  "desktop.signed_in",
  "desktop.signed_out",
  "desktop.token_revoked",
  "interview.briefing_opened",
  "capture_settings.updated",
  "notice.version_created",
  "interview.consent_confirmed",
  "interview.consent_declined",
  "session.started",
  "session.ended",
  "session.retried",
  "session.record_synced",
  "stt_token.minted",
  "transcript.edited",
  "transcript.speaker_changed",
  "session.note_added",
  "recording.uploaded",
  "recording.upload_failed",
  "recording.accessed",
  "recording.deleted",
  "transcript.purged",
  "practice.session_started",
  "practice.session_ended",
  "practice.purged",
];

/** Spec 06 events that aren't in the list but aren't duplicates of one either. */
const ALSO_ALLOWED = new Set([
  "session.completed", // the worker completes a synced session (no person acted)
  "practice.persona_created", // a simulated candidate was written for a role
  "transcript.finalized", // ADR-032: the worker stored the final transcript from the recording
  "transcript.final_failed", // ADR-032: it could not; the live transcript is used
]);

const SPEC06 =
  /^(desktop|session|recording|transcript|stt_token|notice|capture_settings|practice)\.|^interview\.(consent|briefing)/;

const repo = fileURLToPath(new URL("../../../", import.meta.url));

async function sources(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (e.name === "node_modules" || e.name === "dist" || e.name === ".next") continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await sources(p)));
    else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

async function emittedActions(): Promise<Set<string>> {
  const files = [
    ...(await sources(join(repo, "apps"))),
    ...(await sources(join(repo, "packages"))),
  ].filter((f) => /[\\/]src[\\/]/.test(f));
  const found = new Set<string>();
  for (const f of files) {
    const text = await readFile(f, "utf8");
    if (!/recordAudit|auditEverywhere/.test(text)) continue;
    // `action: "x.y"`, including a conditional over two lines.
    for (const m of text.matchAll(/action:\s*([^\n]*\n?[^\n]*)/g))
      for (const s of m[1]!.matchAll(/"([a-z_]+\.[a-z_]+)"/g)) found.add(s[1]!);
    for (const m of text.matchAll(/auditEverywhere\([^)]*?"([a-z_]+\.[a-z_]+)"/g)) found.add(m[1]!);
  }
  return found;
}

describe("spec 06 audit events (Req 29.1)", () => {
  it("writes every listed event, and no other spec 06 names", async () => {
    const found = await emittedActions();
    expect(REQUIRED.filter((a) => !found.has(a))).toEqual([]);
    const extra = [...found].filter(
      (a) => SPEC06.test(a) && !REQUIRED.includes(a) && !ALSO_ALLOWED.has(a),
    );
    expect(extra).toEqual([]);
  }, 30_000);
});

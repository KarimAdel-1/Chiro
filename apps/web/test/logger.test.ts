import { DrizzleQueryError } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { safeError } from "@/server/logger";

/** Engineering review 05.2: a failed query's bound values never reach the logs. */
describe("safeError", () => {
  it("logs a failed query by type, code and constraint only", () => {
    const pgError = Object.assign(new Error("duplicate key value violates unique constraint"), {
      code: "23505",
      constraint: "transcript_segments_pkey",
      detail: "Key (text)=(MARKER-candidate-said) already exists.",
    });
    const err = new DrizzleQueryError(
      'insert into "transcript_segments" ("text") values ($1)',
      ["MARKER-candidate-said"],
      pgError,
    );
    const out = safeError(err);
    expect(JSON.stringify(out)).not.toContain("MARKER");
    expect(out).toMatchObject({ code: "23505", constraint: "transcript_segments_pkey" });
  });

  it("keeps the message and stack of an ordinary error", () => {
    const out = safeError(new TypeError("x is not a function"));
    expect(out).toMatchObject({ type: "TypeError", message: "x is not a function" });
    expect(typeof out.stack).toBe("string");
  });
});

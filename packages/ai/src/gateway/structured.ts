import type { ZodType } from "zod";

/**
 * Structured-output parsing (spec 02 Req 1.3). The provider is asked for JSON matching the
 * schema; this is our own boundary check. Error summaries list paths and Zod messages only, never
 * the model's output, so they're safe to send back in the repair prompt.
 */

export type ParseResult<T> = { ok: true; value: T } | { ok: false; summary: string };

export function parseStructured<T>(text: string, schema: ZodType<T>): ParseResult<T> {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, summary: "The response was not valid JSON." };
  }
  const res = schema.safeParse(json);
  if (res.success) return { ok: true, value: res.data };
  const issues = res.error.issues.slice(0, 10).map((i) => {
    const path = i.path.length ? i.path.map(String).join(".") : "(root)";
    return `- ${path}: ${i.message}`;
  });
  const more = res.error.issues.length > 10 ? `\n- …and ${res.error.issues.length - 10} more` : "";
  return { ok: false, summary: `The JSON did not match the schema:\n${issues.join("\n")}${more}` };
}

/** The one constrained repair instruction (design.md "Gateway call sequence" 5). */
export function repairInstruction(summary: string): string {
  return [
    "Your previous response could not be used.",
    summary,
    "Return only valid JSON for the required schema: no prose, no code fences, no extra keys.",
  ].join("\n");
}

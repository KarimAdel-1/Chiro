import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Spec 06 task 5.6 (design "AI modes"): the web app imports only the light `@ii/ai` entries,
 * so the gateway, prompts and graphs never load in it, and the OpenAI SDK loads only lazily in
 * the token routes (`@ii/ai/stt`) in live mode.
 */

const ALLOWED = new Set([
  "@ii/ai/start",
  "@ii/ai/stt",
  "@ii/ai/safety",
  "@ii/ai/prep",
  "@ii/ai/assessment",
]);

/**
 * ADR-034: Ask Copilot's route is the one place the gateway loads in the web app, and only
 * lazily (`await import`), so no other page or route pays for it.
 */
const LAZY_ONLY: Record<string, RegExp> = {
  "@ii/ai/assistant":
    /[\\/]api[\\/]v1[\\/]workspaces[\\/]\[workspaceId\][\\/]assistant[\\/]route\.ts$/,
};

async function files(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await files(p)));
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

describe("@ii/ai imports in the web app", () => {
  it("uses only the light entries, and never the OpenAI SDK", async () => {
    const root = new URL("../src", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
    const bad: string[] = [];
    for (const f of await files(root)) {
      const text = await readFile(f, "utf8");
      for (const m of text.matchAll(/(from|import\()\s*["']((?:@ii\/ai|openai)[^"']*)["']/g)) {
        const lazy = LAZY_ONLY[m[2]!];
        if (lazy && m[1] === "import(" && lazy.test(f)) continue;
        if (!ALLOWED.has(m[2]!)) bad.push(`${f}: ${m[2]}`);
      }
    }
    expect(bad).toEqual([]);
    // Walking every source file is slow when the whole monorepo's tests run in parallel.
  }, 30_000);
});

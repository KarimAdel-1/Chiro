import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Task 5.4 / Req 7.2: every /api/v1 route handler must be built with withApi, so no endpoint can
 * skip authentication, membership, permission or validation checks.
 */

const API_V1 = fileURLToPath(new URL("../src/app/api/v1", import.meta.url));
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
const ALLOWED_OTHER_EXPORTS = new Set(["dynamic", "runtime", "maxDuration"]);

async function findRouteFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((e) => {
      const p = join(dir, e.name);
      if (e.isDirectory()) return findRouteFiles(p);
      return Promise.resolve(/^route\.(ts|tsx|js)$/.test(e.name) ? [p] : []);
    }),
  );
  return nested.flat();
}

describe("route coverage", () => {
  it("finds the v1 routes", async () => {
    expect((await findRouteFiles(API_V1)).length).toBeGreaterThan(0);
  });

  it("builds every exported HTTP handler with withApi", async () => {
    const problems: string[] = [];
    for (const file of await findRouteFiles(API_V1)) {
      const name = relative(API_V1, file);
      const src = await readFile(file, "utf8");

      // Any `export function|class|default` or re-export could bypass the wrapper.
      if (
        /export\s+(async\s+)?function\b|export\s+default\b|export\s+class\b|export\s*\{|export\s*\*/.test(
          src,
        )
      ) {
        problems.push(`${name}: only \`export const X = withApi(...)\` is allowed`);
      }
      for (const m of src.matchAll(/export\s+(?:const|let|var)\s+(\w+)\s*=\s*([^;\n]*)/g)) {
        const [, exported, init] = m;
        if (METHODS.includes(exported!)) {
          if (!/^withApi\(/.test(init!.trim()))
            problems.push(`${name}: ${exported} is not withApi(...)`);
        } else if (!ALLOWED_OTHER_EXPORTS.has(exported!)) {
          problems.push(`${name}: unexpected export ${exported}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });
});

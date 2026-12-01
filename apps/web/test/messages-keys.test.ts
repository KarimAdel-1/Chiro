import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Every translation key the code uses exists in English, and every language has every English
 * key. A missing key shows on screen as its raw name ("board.tabs.upcoming").
 */
describe("translation keys", () => {
  it("are all defined, in every language", () => {
    const script = fileURLToPath(new URL("../scripts/check-messages.mjs", import.meta.url));
    let out: string;
    let ok = true;
    try {
      out = execFileSync(process.execPath, [script], { encoding: "utf8" });
    } catch (e) {
      ok = false;
      out = String((e as { stdout?: string }).stdout ?? e);
    }
    expect(ok, out).toBe(true);
  }, 30_000);
});

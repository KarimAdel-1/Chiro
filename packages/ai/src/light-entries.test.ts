import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";

/**
 * Spec 05 Req 13.4: the web app imports `@ii/ai/safety` and `@ii/ai/prep`, which must load
 * neither the OpenAI SDK nor LangGraph. Both are mocked to throw on import, so any import of
 * them anywhere under these entries fails this test.
 */
vi.mock("openai", () => {
  throw new Error("openai must not load from a light entry");
});
vi.mock("@langchain/langgraph", () => {
  throw new Error("@langchain/langgraph must not load from a light entry");
});
vi.mock("@langchain/core", () => {
  throw new Error("@langchain/core must not load from a light entry");
});

describe("light entries", () => {
  it("are exported from package.json as ./safety and ./prep", async () => {
    const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")) as {
      exports: Record<string, string>;
    };
    expect(pkg.exports["./safety"]).toBe("./src/safety/light.ts");
    expect(pkg.exports["./prep"]).toBe("./src/prep.ts");
  });

  it("@ii/ai/safety loads without the SDK or LangGraph", async () => {
    const safety = await import("./safety/light");
    expect(safety.checkBlocklist("How old are you?").blocked).toBe(true);
    expect(safety.normalise("  A\u2019B  ")).toBe("a'b");
    expect(safety.locateQuote("Led the team", "the team")).toEqual({
      start: 4,
      end: 12,
      quote: "the team",
    });
  });

  it("@ii/ai/prep loads without the SDK or LangGraph", async () => {
    const prep = await import("./prep");
    expect(typeof prep.mergePlanItems).toBe("function");
    expect(typeof prep.buildTemplateQuestions).toBe("function");
  });

  it("@ii/ai/assessment loads without the SDK or LangGraph", async () => {
    const a = await import("./assessment");
    expect(a.mmss(61_000)).toBe("01:01");
    expect(typeof a.clarifyCvText).toBe("function");
  });

  it("the mocks really throw (so the two tests above prove something)", async () => {
    await expect(import("openai")).rejects.toThrow();
    await expect(import("@langchain/langgraph")).rejects.toThrow();
  });
});

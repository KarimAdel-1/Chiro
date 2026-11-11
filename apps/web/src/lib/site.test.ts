import { describe, expect, it } from "vitest";
import { safeNextPath } from "./site";

describe("safeNextPath (no open redirects)", () => {
  it("keeps same-site relative paths", () => {
    expect(safeNextPath("/app/northwind")).toBe("/app/northwind");
    expect(safeNextPath("/invite/abc?x=1")).toBe("/invite/abc?x=1");
  });

  it("falls back for anything that could leave the site", () => {
    for (const bad of [
      null,
      undefined,
      "",
      "https://evil.test",
      "//evil.test",
      "/\\evil.test",
      "javascript:alert(1)",
      "app",
    ]) {
      expect(safeNextPath(bad)).toBe("/app");
    }
  });
});

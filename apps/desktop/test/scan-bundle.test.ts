import { describe, expect, it } from "vitest";
import { PROVIDER_KEY_NAME, scanBundleText } from "../scan-bundle.mjs";

/** Spec 06 task 22.4: what the desktop app ships never names or holds the provider key. */

describe("desktop bundle secret scan", () => {
  it("fails on the provider key's variable name or a key-shaped string", () => {
    expect(scanBundleText(`const k = process.env.${PROVIDER_KEY_NAME};`)).toEqual([
      "provider-key-name",
    ]);
    const fakeKey = ["sk", "proj", "a".repeat(40)].join("-");
    expect(scanBundleText(`const k = "${fakeKey}";`)).toContain("openai-key");
  });

  it("passes ordinary code", () => {
    expect(scanBundleText('fetch("/api/v1/me", { headers: { authorization: t } })')).toEqual([]);
  });
});

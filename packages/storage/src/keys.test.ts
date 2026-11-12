import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { assertKeyInScope, buildKey, StorageError } from "./keys";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

const segment = fc.stringMatching(/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,20}$/).filter((s) => s !== "..");

describe("buildKey", () => {
  it("prefixes the key with the workspace", () => {
    expect(buildKey(A, "interviews", "abc", "mic.webm")).toBe(
      `workspaces/${A}/interviews/abc/mic.webm`,
    );
  });

  it.each([[[".."]], [["a/b"]], [[""]], [["."]], [["a b"]], [["a\\b"]], [["%2e%2e"]], [[]]] as [
    string[],
  ][])("rejects unsafe parts %j", (parts) => {
    expect(() => buildKey(A, ...parts)).toThrow(StorageError);
  });

  it("rejects a non-UUID workspace ID", () => {
    expect(() => buildKey("../other", "x")).toThrow(StorageError);
  });
});

describe("assertKeyInScope", () => {
  it("accepts own keys and refuses another workspace's", () => {
    expect(() => assertKeyInScope(A, buildKey(A, "x"))).not.toThrow();
    expect(() => assertKeyInScope(A, buildKey(B, "x"))).toThrow(
      expect.objectContaining({ code: "KEY_OUT_OF_SCOPE" }),
    );
  });

  it.each([`workspaces/${A}/../${B}/x`, `workspaces/${A}//x`, `workspaces/${A}/`, `x/${A}/y`])(
    "refuses crafted key %s",
    (key) => {
      expect(() => assertKeyInScope(A, key)).toThrow(StorageError);
    },
  );

  it("never puts a key or secret in an error message", () => {
    try {
      assertKeyInScope(A, buildKey(B, "secret-file"));
    } catch (e) {
      expect(String((e as Error).message)).not.toContain("secret-file");
      expect(String((e as Error).message)).not.toContain(B);
    }
  });
});

describe("key scoping (property)", () => {
  it("a built key is in scope for its own workspace and never for another", () => {
    fc.assert(
      fc.property(
        fc.uuid(),
        fc.uuid(),
        fc.array(segment, { minLength: 1, maxLength: 5 }),
        (w1, w2, parts) => {
          fc.pre(w1.toLowerCase() !== w2.toLowerCase());
          const key = buildKey(w1, ...parts);
          expect(() => assertKeyInScope(w1, key)).not.toThrow();
          expect(() => assertKeyInScope(w2, key)).toThrow(StorageError);
        },
      ),
    );
  });
});

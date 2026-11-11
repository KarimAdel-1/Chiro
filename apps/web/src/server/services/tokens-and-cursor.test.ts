import { describe, expect, it, vi } from "vitest";
import { generateToken, hashToken } from "./tokens";

vi.mock("server-only", () => ({}));

describe("invitation tokens", () => {
  it("are 32 random bytes (base64url) and stored only as a SHA-256 hash", () => {
    const a = generateToken();
    const b = generateToken();
    expect(a.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a.token).not.toBe(b.token);
    expect(a.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(a.token)).toBe(a.tokenHash);
  });
});

describe("audit cursor", () => {
  it("round-trips and rejects tampering", async () => {
    const { decodeCursor, encodeCursor } = await import("./audit");
    const c = {
      createdAt: new Date("2026-11-10T10:00:00.000Z"),
      id: "8b1c4a9e-0000-4000-8000-000000000001",
    };
    expect(decodeCursor(encodeCursor(c))).toEqual(c);
    expect(() => decodeCursor("garbage")).toThrow();
    const bad = Buffer.from(
      JSON.stringify({ t: "2026-11-10", id: "'; drop table x; --" }),
    ).toString("base64url");
    expect(() => decodeCursor(bad)).toThrow();
  });
});

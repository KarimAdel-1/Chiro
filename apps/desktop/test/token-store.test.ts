import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TokenStore, type Cipher } from "../src/main/token-store";

// A stand-in for safeStorage: reversible, and never the plain text on disk.
const cipher = (available = true): Cipher => ({
  isAvailable: () => available,
  encrypt: (s) => Buffer.from([...Buffer.from(s)].map((b) => b ^ 0x5a)),
  decrypt: (b) => Buffer.from([...b].map((x) => x ^ 0x5a)).toString(),
});

describe("token store (Req 1.4)", () => {
  it("keeps the token encrypted on disk, survives a restart, and clears", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "kiviro-")), "session.bin");
    await new TokenStore(file, cipher()).set("tok_abcdef123456");
    expect((await readFile(file)).toString()).not.toContain("tok_abcdef123456");
    const again = new TokenStore(file, cipher());
    expect(await again.get()).toBe("tok_abcdef123456");
    await again.clear();
    expect(await new TokenStore(file, cipher()).get()).toBeNull();
  });

  it("refuses to store without the OS key store", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "kiviro-")), "session.bin");
    await expect(new TokenStore(file, cipher(false)).set("t")).rejects.toThrow();
  });
});

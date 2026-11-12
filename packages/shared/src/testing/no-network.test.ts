import net from "node:net";
import { describe, expect, it } from "vitest";
import { isLoopback, NetworkBlockedError } from "./no-network";

// This file runs with no-network.ts as a setup file (see vitest.config.ts).
describe("no-network test guard", () => {
  it("classifies loopback hosts", () => {
    for (const h of ["localhost", "127.0.0.1", "127.8.9.10", "::1", "[::1]", "api.localhost"]) {
      expect(isLoopback(h)).toBe(true);
    }
    for (const h of ["api.openai.com", "api.resend.com", "10.0.0.5", "example.com"]) {
      expect(isLoopback(h)).toBe(false);
    }
  });

  it("blocks a raw socket to a public host", () => {
    expect(() => net.connect({ host: "api.openai.com", port: 443 })).toThrow(NetworkBlockedError);
  });

  it("blocks fetch to a public host", async () => {
    const err = await fetch("https://api.openai.com/v1/models").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    const cause = (err as { cause?: unknown }).cause;
    expect(cause instanceof NetworkBlockedError || err instanceof NetworkBlockedError).toBe(true);
  });

  it("allows loopback", async () => {
    const server = net.createServer((s) => s.end());
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as net.AddressInfo;
    await new Promise<void>((resolve, reject) => {
      const s = net.connect({ host: "127.0.0.1", port }, () => {
        s.end();
        resolve();
      });
      s.on("error", reject);
    });
    await new Promise<void>((r) => server.close(() => r()));
  });
});

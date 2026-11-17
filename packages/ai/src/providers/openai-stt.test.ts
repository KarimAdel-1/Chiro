import { afterEach, describe, expect, it, vi } from "vitest";
import { mintTranscriptionSecret } from "./openai-stt";
import { ProviderError } from "./types";

/**
 * Spec 06 task 20.5: the provider key goes only to the provider, in the Authorization header,
 * and never into the minted result or an error. The provider is mocked; no paid call.
 */

const KEY = "sk-test-never-leaks-0123456789";

afterEach(() => vi.unstubAllGlobals());

describe("mintTranscriptionSecret", () => {
  it("returns only the short-lived secret and its expiry", async () => {
    const seen: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        seen.push(new Headers(init.headers).get("authorization") ?? "");
        return new Response(
          JSON.stringify({ value: "ek_short_lived", expires_at: 2_000_000_000 }),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        );
      }),
    );
    const out = await mintTranscriptionSecret({
      apiKey: KEY,
      model: "gpt-live-transcribe",
      seconds: 600,
    });
    expect(out).toEqual({ token: "ek_short_lived", expiresAt: new Date(2_000_000_000_000) });
    expect(JSON.stringify(out)).not.toContain(KEY);
    expect(seen).toEqual([`Bearer ${KEY}`]);
  });

  it("maps a provider failure to a ProviderError without the key", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { message: `bad key ${KEY}` } }), {
            status: 401,
            headers: { "content-type": "application/json" },
          }),
      ),
    );
    const err = await mintTranscriptionSecret({
      apiKey: KEY,
      model: "gpt-live-transcribe",
      seconds: 600,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(JSON.stringify(err)).not.toContain(KEY);
    expect(String((err as Error).message)).not.toContain(KEY);
  });
});

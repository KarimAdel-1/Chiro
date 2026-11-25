import { beforeEach, describe, expect, it, vi } from "vitest";

/** Spec 06 task 22.5: the preload checks channels, payloads and events before main or the page. */

const exposed: Record<string, unknown> = {};
const invoke = vi.fn(async () => ({ ok: true, data: { fine: true } }));
const listeners = new Map<string, (e: unknown, d: unknown) => void>();

vi.mock("electron", () => ({
  contextBridge: { exposeInMainWorld: (k: string, v: unknown) => (exposed[k] = v) },
  ipcRenderer: {
    invoke,
    on: (c: string, l: (e: unknown, d: unknown) => void) => listeners.set(c, l),
    removeListener: (c: string) => listeners.delete(c),
  },
}));

type Bridge = {
  invoke(c: unknown, p?: unknown): Promise<{ ok: boolean; error?: { code: string } }>;
  on(c: unknown, l: (d: unknown) => void): () => void;
};

describe("preload bridge", () => {
  let kiviro: Bridge;
  beforeEach(async () => {
    await import("../src/preload/preload");
    kiviro = exposed.kiviro as Bridge;
    invoke.mockClear();
  });

  it("exposes only invoke and on, and no token or Node API", () => {
    expect(Object.keys(exposed)).toEqual(["kiviro"]);
    expect(Object.keys(kiviro).sort()).toEqual(["invoke", "on"]);
  });

  it("never forwards unknown channels or malformed payloads", async () => {
    expect((await kiviro.invoke("shell:open", {})).error?.code).toBe("UNKNOWN_CHANNEL");
    expect((await kiviro.invoke("interviews:briefing", { interviewId: "x" })).error?.code).toBe(
      "INVALID_PAYLOAD",
    );
    expect(invoke).not.toHaveBeenCalled();
    expect((await kiviro.invoke("auth:state")).ok).toBe(true);
    expect(invoke).toHaveBeenCalledWith("auth:state", {});
  });

  it("drops events that don't match their schema and refuses unknown events", () => {
    const seen: unknown[] = [];
    kiviro.on("event:auth", (d) => seen.push(d));
    expect(kiviro.on("event:anything", () => {})).toBeTypeOf("function");
    expect(listeners.has("event:anything")).toBe(false);
    const fire = listeners.get("event:auth")!;
    fire({}, { signedIn: true, token: "secret" });
    fire({}, { signedIn: false, reason: "revoked" });
    expect(seen).toEqual([{ signedIn: false, reason: "revoked" }]);
  });
});

import { describe, expect, it, vi } from "vitest";
import type { IpcRefused } from "../src/main/ipc";
import { dispatch, isTrustedSender, type IpcHandlers } from "../src/main/ipc";

/** Spec 06 task 22.5: main refuses unknown channels, malformed payloads and other frames. */

const page = { url: "app://renderer/index.html", isMainFrame: true };
const handlers: IpcHandlers = {
  "interviews:list": vi.fn(async ({ range }) => ({ range })),
};

const code = (p: Promise<unknown>) =>
  p.then(
    () => "ok",
    (e: IpcRefused) => e.code,
  );

describe("IPC gate", () => {
  it("passes a valid message from the app's own page", async () => {
    expect(await dispatch(handlers, "interviews:list", { range: "week" }, page)).toEqual({
      range: "week",
    });
  });

  it("refuses unknown channels, including ones with no handler", async () => {
    expect(await code(dispatch(handlers, "fs:read", {}, page))).toBe("UNKNOWN_CHANNEL");
    expect(await code(dispatch(handlers, "__proto__", {}, page))).toBe("UNKNOWN_CHANNEL");
    expect(await code(dispatch(handlers, "auth:signIn", {}, page))).toBe("UNKNOWN_CHANNEL");
    expect(await code(dispatch(handlers, 42, {}, page))).toBe("UNKNOWN_CHANNEL");
  });

  it("refuses malformed payloads and extra keys", async () => {
    for (const p of [{ range: "year" }, { range: "week", token: "x" }, null, "today", []])
      expect(await code(dispatch(handlers, "interviews:list", p, page))).toBe("INVALID_PAYLOAD");
  });

  it("refuses subframes and any other origin", async () => {
    const cases = [
      { url: "app://renderer/index.html", isMainFrame: false },
      { url: "https://evil.example/", isMainFrame: true },
      { url: "app://other/index.html", isMainFrame: true },
      { url: "file:///C:/index.html", isMainFrame: true },
      { url: undefined, isMainFrame: true },
      { url: "not a url", isMainFrame: true },
    ];
    for (const s of cases)
      expect(await code(dispatch(handlers, "interviews:list", { range: "today" }, s))).toBe(
        "UNTRUSTED_SENDER",
      );
    expect(isTrustedSender("app://renderer/x", true)).toBe(true);
  });
});

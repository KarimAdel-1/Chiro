import { IPC_INVOKE, isIpcInvokeChannel, type IpcInvokeChannel } from "@ii/validation/desktop-ipc";
import type { z } from "zod";

/**
 * The IPC gate (spec 06 design "IPC surface"). Main accepts a message only when the channel is
 * known, the sender is the app's own top-level renderer page, and the payload matches the
 * channel's schema. Errors carry a code and a safe message, never a stack or a token.
 */

export const RENDERER_ORIGIN = "app://renderer";

export type IpcHandlers = {
  [C in IpcInvokeChannel]?: (payload: z.infer<(typeof IPC_INVOKE)[C]>) => Promise<unknown>;
};

export class IpcRefused extends Error {
  constructor(readonly code: "UNKNOWN_CHANNEL" | "UNTRUSTED_SENDER" | "INVALID_PAYLOAD") {
    super(code);
  }
}

/** `app://renderer/…`. Compared by scheme and host: `URL.origin` is "null" for custom schemes. */
export function isRendererUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    return u.protocol === "app:" && u.host === "renderer";
  } catch {
    return false;
  }
}

export function isTrustedSender(frameUrl: string | undefined, isMainFrame: boolean): boolean {
  return isMainFrame && isRendererUrl(frameUrl);
}

export async function dispatch(
  handlers: IpcHandlers,
  channel: unknown,
  payload: unknown,
  sender: { url: string | undefined; isMainFrame: boolean },
): Promise<unknown> {
  if (!isIpcInvokeChannel(channel) || !handlers[channel]) throw new IpcRefused("UNKNOWN_CHANNEL");
  if (!isTrustedSender(sender.url, sender.isMainFrame)) throw new IpcRefused("UNTRUSTED_SENDER");
  const parsed = IPC_INVOKE[channel].safeParse(payload);
  if (!parsed.success) throw new IpcRefused("INVALID_PAYLOAD");
  const handler = handlers[channel] as (p: unknown) => Promise<unknown>;
  return handler(parsed.data);
}

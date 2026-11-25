import type { IpcEventChannel, IpcInvokeChannel } from "@ii/validation/desktop-ipc";

/**
 * The renderer's view of the preload bridge. The page has no Node, no token and no network
 * access to the API: everything goes through `window.kiviro`, which main checks again.
 */

type Envelope =
  { ok: true; data: unknown } | { ok: false; error: { code: string; message: string } };

declare global {
  interface Window {
    kiviro: {
      invoke(channel: string, payload?: unknown): Promise<Envelope>;
      on(channel: string, listener: (data: unknown) => void): () => void;
    };
  }
}

export class BridgeError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function call<T>(channel: IpcInvokeChannel, payload: unknown = {}): Promise<T> {
  const r = await window.kiviro.invoke(channel, payload);
  if (!r.ok) throw new BridgeError(r.error.code, r.error.message);
  return r.data as T;
}

export function subscribe<T>(channel: IpcEventChannel, listener: (data: T) => void): () => void {
  return window.kiviro.on(channel, (d) => listener(d as T));
}

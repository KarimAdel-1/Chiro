import { IPC_EVENTS, IPC_INVOKE, isIpcInvokeChannel } from "@ii/validation/desktop-ipc";
import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";

/**
 * The only bridge between the renderer and main (spec 06 design "IPC surface"). It exposes two
 * functions: `invoke` for the listed channels, with the payload checked here and again in main,
 * and `on` for the listed events, with each event checked before the page sees it. No Node API,
 * token, secret or signed URL crosses it.
 */

type Envelope =
  { ok: true; data: unknown } | { ok: false; error: { code: string; message: string } };

const refused = (code: string): Envelope => ({
  ok: false,
  error: { code, message: "The app refused this request." },
});

contextBridge.exposeInMainWorld("kiviro", {
  invoke: async (channel: unknown, payload: unknown = {}): Promise<Envelope> => {
    if (!isIpcInvokeChannel(channel)) return refused("UNKNOWN_CHANNEL");
    const parsed = IPC_INVOKE[channel].safeParse(payload);
    if (!parsed.success) return refused("INVALID_PAYLOAD");
    return (await ipcRenderer.invoke(channel, parsed.data)) as Envelope;
  },
  on: (channel: unknown, listener: (data: unknown) => void): (() => void) => {
    if (typeof channel !== "string" || !Object.hasOwn(IPC_EVENTS, channel)) return () => {};
    const schema = IPC_EVENTS[channel as keyof typeof IPC_EVENTS];
    const wrapped = (_e: IpcRendererEvent, data: unknown) => {
      const r = schema.safeParse(data);
      if (r.success) listener(r.data);
    };
    ipcRenderer.on(channel, wrapped);
    return () => ipcRenderer.removeListener(channel, wrapped);
  },
});

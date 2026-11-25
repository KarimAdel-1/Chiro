import {
  CaptureChunk,
  CaptureCommand,
  CaptureFailure,
  CaptureLevel,
  CapturePcm,
} from "@ii/validation/desktop-ipc";
import { contextBridge, ipcRenderer } from "electron";

/**
 * Preload of the hidden capture window (spec 06 design "Capture path"). It receives commands
 * from main and sends levels, PCM frames and failures back, each checked here and again in main.
 * The window has no UI, no Node and no network access of its own.
 */

contextBridge.exposeInMainWorld("kiviroCapture", {
  onCommand: (listener: (cmd: CaptureCommand) => void) => {
    ipcRenderer.on("capture-cmd", (_e, data: unknown) => {
      const c = CaptureCommand.safeParse(data);
      if (c.success) listener(c.data);
    });
  },
  level: (channel: unknown, db: unknown, ms: unknown) => {
    const m = CaptureLevel.safeParse({ channel, db, ms });
    if (m.success) ipcRenderer.send("capture:level", m.data);
  },
  pcm: (channel: unknown, pcm: unknown) => {
    const m = CapturePcm.safeParse({ channel, pcm });
    if (m.success) ipcRenderer.send("capture:pcm", m.data);
  },
  chunk: (channel: unknown, data: unknown, durationMs: unknown) => {
    const m = CaptureChunk.safeParse({ channel, data, durationMs });
    if (m.success) ipcRenderer.send("capture:chunk", m.data);
  },
  stopped: () => ipcRenderer.send("capture:stopped"),
  failed: (code: unknown) => {
    const m = CaptureFailure.safeParse({ code });
    if (m.success) ipcRenderer.send("capture:failed", m.data);
  },
});

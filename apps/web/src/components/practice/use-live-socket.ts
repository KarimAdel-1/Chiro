"use client";

import { ServerMessage, type ClientMessage } from "@ii/validation";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * The realtime socket for one session (spec 06 design "Realtime protocol"): joins on open,
 * reconnects with backoff and resumes from the last `serverSeq` within the replay window, and
 * hands every validated server message to `onMessage`.
 */
export function useLiveSocket(opts: {
  url: string;
  workspaceId: string;
  sessionId: string;
  onMessage: (m: ServerMessage) => void;
  enabled: boolean;
}) {
  const [state, setState] = useState<"connecting" | "open" | "closed" | "refused">("connecting");
  const ws = useRef<WebSocket | null>(null);
  const lastSeq = useRef(0);
  const handler = useRef(opts.onMessage);
  handler.current = opts.onMessage;
  const queue = useRef<ClientMessage[]>([]);

  useEffect(() => {
    if (!opts.enabled) return;
    let stopped = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      setState("connecting");
      const socket = new WebSocket(opts.url);
      ws.current = socket;
      socket.onopen = () => {
        attempt = 0;
        socket.send(
          JSON.stringify({
            type: "session.join",
            workspaceId: opts.workspaceId,
            sessionId: opts.sessionId,
            lastServerSeq: lastSeq.current,
          }),
        );
        setState("open");
        for (const m of queue.current.splice(0)) socket.send(JSON.stringify(m));
      };
      socket.onmessage = (ev) => {
        let raw: unknown;
        try {
          raw = JSON.parse(String(ev.data));
        } catch {
          return;
        }
        const parsed = ServerMessage.safeParse(raw);
        if (!parsed.success) return;
        const m = parsed.data;
        if ("serverSeq" in m && typeof m.serverSeq === "number") {
          if (m.type !== "session.joined" && m.serverSeq <= lastSeq.current) return; // replayed twice
          // A restarted server counts from 0 again; its joined snapshot carries the full state.
          lastSeq.current =
            m.type === "session.joined" ? m.serverSeq : Math.max(lastSeq.current, m.serverSeq);
        }
        handler.current(m);
      };
      socket.onclose = (ev) => {
        if (stopped) return;
        if (ev.code === 4403 || ev.code === 4401 || ev.code === 4409) {
          setState("refused");
          return;
        }
        setState("closed");
        attempt++;
        timer = setTimeout(connect, Math.min(10_000, 500 * 2 ** attempt));
      };
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      ws.current?.close(1000, "page closed");
    };
  }, [opts.enabled, opts.url, opts.workspaceId, opts.sessionId]);

  const send = useCallback((m: ClientMessage) => {
    const s = ws.current;
    if (s && s.readyState === WebSocket.OPEN) s.send(JSON.stringify(m));
    else queue.current.push(m);
  }, []);

  return { state, send };
}

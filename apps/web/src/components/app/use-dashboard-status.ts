"use client";

import { useEffect, useRef } from "react";
import type { SessionState } from "@/lib/views/interviews";

/**
 * Live session status for the dashboard (spec 06 Req 26.1): subscribes to the workspace's
 * status feed on the realtime socket (status only, never text) and reports each change.
 * Reconnects with backoff; the page's own data stays correct without it.
 */
export function useDashboardStatus(
  url: string | null,
  workspaceId: string,
  onChange: (interviewId: string, s: SessionState) => void,
) {
  const cb = useRef(onChange);
  useEffect(() => {
    cb.current = onChange;
  }, [onChange]);

  useEffect(() => {
    if (!url) return;
    let ws: WebSocket | null = null;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let closed = false;
    const open = () => {
      ws = new WebSocket(url);
      ws.onopen = () => {
        retry = 0;
        ws?.send(JSON.stringify({ type: "dashboard.subscribe", workspaceId }));
      };
      ws.onmessage = (ev) => {
        let m: { type?: string; interviewId?: string; status?: string; failureCode?: string };
        try {
          m = JSON.parse(String(ev.data)) as typeof m;
        } catch {
          return;
        }
        if (m.type === "session.status" && m.interviewId && m.status)
          cb.current(m.interviewId, {
            status: m.status as SessionState["status"],
            failureCode: m.failureCode ?? null,
          });
      };
      ws.onclose = () => {
        if (closed) return;
        timer = setTimeout(open, Math.min(30_000, 1_000 * 2 ** retry++));
      };
    };
    open();
    return () => {
      closed = true;
      if (timer) clearTimeout(timer);
      ws?.close();
    };
  }, [url, workspaceId]);
}

import { Panel } from "@ii/ui/live";
import { useState } from "react";
import { call } from "../bridge";
import { Button, LogoMark, Notice } from "../kit";

/**
 * Sign in (spec.md §16.8 screen 1, Req 1): the system browser signs the user in; the app never
 * sees the password. A revoked session lands here with a reason.
 */
export function SignIn({ revoked }: { revoked: boolean }) {
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setError(null);
    try {
      await call("auth:signIn");
      setWaiting(true);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center p-6">
      <Panel className="w-full max-w-[420px] p-7" label="Sign in">
        <LogoMark className="h-9 w-9" />
        <h1 className="mt-5 text-[26px] leading-tight font-normal tracking-[-0.03em]">
          Sign in to Kiviro
        </h1>
        <p className="mt-2 text-[13.5px] leading-relaxed text-muted">
          Your browser opens to sign you in. Your password never goes through this app.
        </p>
        <div className="mt-6 grid gap-3">
          {revoked ? (
            <Notice tone="warning">You were signed out. Sign in again to continue.</Notice>
          ) : null}
          {error ? <Notice>{error}</Notice> : null}
          {waiting ? (
            <Notice tone="info">
              Finish signing in in your browser, then come back here. This page updates by itself.
            </Notice>
          ) : null}
          <Button onClick={start}>
            {waiting ? "Open the browser again" : "Sign in with your browser"}
          </Button>
        </div>
      </Panel>
    </main>
  );
}

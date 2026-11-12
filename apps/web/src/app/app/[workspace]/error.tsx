"use client";

import { Panel } from "@/components/app/kit";
import { Button } from "@/components/ui";

/**
 * Error boundary inside the app shell, so navigation stays usable. Shows the digest (a
 * reference for support), never error details.
 */
export default function WorkspaceError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <Panel className="max-w-xl p-8">
      <div role="alert">
        <h2 className="font-semibold">This page couldn&apos;t load</h2>
        <p className="mt-2 text-sm text-muted">
          Try again. If it keeps happening, contact support
          {error.digest ? (
            <>
              {" "}
              with reference <code className="font-mono text-ink">{error.digest}</code>
            </>
          ) : null}
          .
        </p>
      </div>
      <Button className="mt-6" onClick={reset}>
        Try again
      </Button>
    </Panel>
  );
}

"use client";

import { PixelGhost } from "@ii/ui";
import { useTranslations } from "next-intl";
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
  const t = useTranslations("error");
  return (
    <Panel className="max-w-xl p-8">
      <div role="alert">
        <PixelGhost className="mb-3 h-12 w-12" />
        <h2 className="font-semibold">{t("title")}</h2>
        <p className="mt-2 text-sm text-muted">
          {t("body")}
          {error.digest ? (
            <>
              {" "}
              {t.rich("reference", {
                ref: error.digest,
                code: (c) => <code className="font-mono text-ink">{c}</code>,
              })}
            </>
          ) : null}
          .
        </p>
      </div>
      <Button className="mt-6" onClick={reset}>
        {t("retry")}
      </Button>
    </Panel>
  );
}

"use client";

import { PixelGhost } from "@ii/ui";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui";

/** Route error boundary. Shows the digest (a reference for support), never error details. */
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations("rootError");
  return (
    <main
      id="main"
      className="flex min-h-dvh flex-col items-center justify-center px-4 text-center"
    >
      <PixelGhost className="h-20 w-20" />
      <h1 className="mt-4 text-2xl font-semibold tracking-tight">{t("title")}</h1>
      <p className="mt-2 max-w-sm text-sm text-muted">
        {t("body")}
        {error.digest ? (
          <>
            {" "}
            {t("ref")} <code className="font-mono text-ink">{error.digest}</code>
          </>
        ) : null}
        .
      </p>
      <Button className="mt-6" onClick={reset}>
        {t("retry")}
      </Button>
    </main>
  );
}

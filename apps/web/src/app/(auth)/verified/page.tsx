import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { ButtonLink } from "@/components/ui";
import { safeNextPath } from "@/lib/site";

export const metadata: Metadata = { title: "Email confirmed", robots: { index: false } };

/** Landing page for the "confirm your email" link. Better Auth adds ?error=… if it failed. */
export default async function VerifiedPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[]; error?: string | string[] }>;
}) {
  const { next, error } = await searchParams;
  const target = safeNextPath(typeof next === "string" ? next : null);
  const failed = Boolean(error);
  const t = await getTranslations("verified");
  return (
    <div className="rounded-[22px] border border-white/80 bg-surface-raised/90 p-6 text-center backdrop-blur-xl sm:p-8">
      <div
        aria-hidden="true"
        className={
          failed
            ? "mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-warning-soft text-xl text-warning"
            : "mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-success-soft text-xl text-success"
        }
      >
        {failed ? "!" : "✓"}
      </div>
      <h1 className="mt-4 text-xl font-semibold tracking-tight">
        {failed ? t("expired") : t("confirmed")}
      </h1>
      <p className="mt-2 text-sm text-muted">{failed ? t("expiredBody") : t("confirmedBody")}</p>
      <ButtonLink href={failed ? "/sign-in" : target} className="mt-6 w-full">
        {failed ? t("signIn") : t("continue")}
      </ButtonLink>
    </div>
  );
}

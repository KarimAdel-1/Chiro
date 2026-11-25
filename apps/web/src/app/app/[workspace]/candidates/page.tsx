import { can } from "@ii/shared";
import { CandidateListQuery } from "@ii/validation";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { AddCandidateButton } from "@/components/app/add-candidate";
import { AskCopilot } from "@/components/app/ask-copilot";
import { CandidatesTable } from "@/components/app/candidates-table";
import { BigStat, Columns, PageIntro } from "@/components/app/kit";
import { PermissionDenied } from "@/components/app/permission-denied";
import { RatioCard } from "@/components/app/widgets";
import { aiEnabled } from "@/server/ai";
import { requireWorkspace, withPageWorkspace } from "@/server/auth/session";
import { applicationWeeks, listCandidates } from "@/server/services/candidates";
import { getScheduleOptions } from "@/server/services/interviews";
import { listStagesView } from "@/server/services/pipeline";
import { listRoleCards } from "@/server/services/roles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("candidatesPage"))("title") };
}

export default async function CandidatesPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspace: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { workspace: slug } = await params;
  const { user, workspace } = await requireWorkspace(slug);
  if (!can(workspace.role, "candidates.read")) return <PermissionDenied what="candidates" />;
  const base = `/app/${slug}`;

  // Invalid filters (an old link, a typo) fall back to the unfiltered list.
  const parsed = CandidateListQuery.safeParse(await searchParams);
  const query = parsed.success ? parsed.data : CandidateListQuery.parse({});

  const { list, stages, roles, weeks, scheduleOptions } = await withPageWorkspace(
    workspace,
    user,
    async (scope) => ({
      list: await listCandidates(scope, workspace.role, query),
      stages: await listStagesView(scope),
      roles: await listRoleCards(scope, workspace.role),
      weeks: await applicationWeeks(scope, workspace.role),
      scheduleOptions: can(workspace.role, "interviews.manage")
        ? await getScheduleOptions(scope)
        : null,
    }),
  );

  // Header stats from real stage counts: the first active stage is "new", the last active one
  // is the offer stage, and the active stages in between are "in review".
  const active = stages.filter((s) => s.kind === "active");
  const t = await getTranslations("candidatesPage");
  const count = (key: string) => list.counts.byStage[key] ?? 0;
  const fresh = active[0] ? count(active[0].key) : 0;
  const offered = active.length > 1 ? count(active[active.length - 1]!.key) : 0;
  const inReview = active.slice(1, -1).reduce((n, s) => n + count(s.key), 0);
  const ratio = weeks.previous
    ? Math.round(((weeks.current - weeks.previous) / weeks.previous) * 100)
    : weeks.current
      ? 100
      : 0;
  const roleFilter = query.role ? (roles.find((r) => r.id === query.role) ?? null) : null;

  return (
    <Columns
      rail={
        <>
          <AskCopilot base={base} compact className="hidden lg:flex" />
          <RatioCard
            title={t("ratio")}
            subtitle={t("ratioSub")}
            value={ratio}
            current={weeks.current}
            previous={weeks.previous}
            href={`${base}/roles`}
          />
        </>
      }
    >
      <PageIntro
        title={t("welcome")}
        subtitle={t("subtitle")}
        stats={
          <>
            <BigStat value={fresh} label={t("newApplied")} icon="candidates" />
            <BigStat value={inReview} pad={2} label={t("inReview")} icon="eye" />
            <BigStat value={offered} pad={2} label={t("offered")} icon="check" />
          </>
        }
      />
      {can(workspace.role, "candidates.manage") ? (
        <div className="flex justify-end">
          <AddCandidateButton
            workspaceId={workspace.workspaceId}
            base={base}
            roles={roles.map((r) => ({ id: r.id, title: r.title }))}
            defaultRoleId={roleFilter?.id}
          />
        </div>
      ) : null}
      <CandidatesTable
        base={base}
        workspaceId={workspace.workspaceId}
        list={list}
        stages={stages}
        filters={{
          q: query.q,
          role: query.role,
          stage: query.stage,
          page: query.page,
          sort: query.sort,
        }}
        roleFilter={roleFilter ? { id: roleFilter.id, title: roleFilter.title } : null}
        canMove={can(workspace.role, "pipeline.move")}
        schedule={scheduleOptions ? { options: scheduleOptions, currentUserId: user.id } : null}
        aiEnabled={aiEnabled()}
      />
    </Columns>
  );
}

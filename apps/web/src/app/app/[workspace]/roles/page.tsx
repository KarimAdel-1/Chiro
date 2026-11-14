import { can } from "@ii/shared";
import { RoleListQuery } from "@ii/validation";
import type { Metadata } from "next";
import { AskCopilot } from "@/components/app/ask-copilot";
import { BigStat, Columns, PageIntro } from "@/components/app/kit";
import { PermissionDenied } from "@/components/app/permission-denied";
import { NewRoleButton } from "@/components/app/role-form";
import { RolesGrid } from "@/components/app/roles-grid";
import { GaugeCard } from "@/components/app/widgets";
import { requireWorkspace, withPageWorkspace } from "@/server/auth/session";
import { listHiringManagerOptions, listRoleCards } from "@/server/services/roles";

export const metadata: Metadata = { title: "Roles" };

const LEGEND_TONES = ["bg-accent", "bg-aurora-pink", "bg-ink/15"];

export default async function RolesPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspace: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { workspace: slug } = await params;
  const { user, workspace } = await requireWorkspace(slug);
  if (!can(workspace.role, "roles.read")) return <PermissionDenied what="roles" />;
  const base = `/app/${slug}`;
  const manage = can(workspace.role, "roles.manage");

  // Unknown or invalid filters are ignored rather than shown as an error.
  const parsed = RoleListQuery.safeParse(await searchParams);
  const filters = parsed.success ? parsed.data : {};

  const { all, roles, hiringManagers } = await withPageWorkspace(workspace, user, async (scope) => {
    const everything = await listRoleCards(scope, workspace.role);
    const shown =
      filters.status || filters.q
        ? await listRoleCards(scope, workspace.role, filters)
        : everything;
    return {
      all: everything,
      roles: shown,
      hiringManagers: manage ? await listHiringManagerOptions(scope) : [],
    };
  });

  const sum = (k: "applicants" | "interviewing" | "hired") =>
    all.reduce((a, r) => a + r.counts[k], 0);
  const applicants = sum("applicants");
  const interviewing = sum("interviewing");
  const top = [...all].sort((a, b) => b.counts.applicants - a.counts.applicants).slice(0, 3);
  const newRole = manage ? (
    <NewRoleButton
      workspaceId={workspace.workspaceId}
      base={base}
      hiringManagers={hiringManagers}
    />
  ) : null;

  return (
    <Columns
      rail={
        <>
          <AskCopilot base={base} compact className="hidden lg:flex" />
          <GaugeCard
            title="Hiring insights"
            subtitle="All roles"
            value={applicants ? Math.round((interviewing / applicants) * 100) : 0}
            label="% past the first stage"
            legend={top
              .filter((r) => r.counts.applicants > 0)
              .map((r, i) => ({
                label: r.title,
                value: `${Math.round((r.counts.applicants / applicants) * 100)}%`,
                tone: LEGEND_TONES[i]!,
              }))}
          />
        </>
      }
    >
      <PageIntro
        crumbs={[{ label: "Dashboard", href: base }, { label: "Roles" }]}
        title="Active roles"
        stats={
          <>
            <BigStat value={applicants} label="Total applied" icon="doc" />
            <BigStat value={interviewing} label="Interviewing" icon="candidates" />
            <BigStat value={sum("hired")} pad={2} label="Hired" icon="check" />
          </>
        }
      />
      {newRole && all.length > 0 ? <div className="flex justify-end">{newRole}</div> : null}
      <RolesGrid
        base={base}
        roles={roles}
        status={filters.status}
        q={filters.q}
        emptyAction={newRole}
      />
    </Columns>
  );
}

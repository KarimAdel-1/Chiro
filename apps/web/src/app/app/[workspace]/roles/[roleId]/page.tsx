import { can, isDomainError, LANGUAGE_NAMES } from "@ii/shared";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { Panel, PanelHeader, Pill, RoundButton, Tag } from "@/components/app/kit";
import { PermissionDenied } from "@/components/app/permission-denied";
import { RequirementsEditor } from "@/components/app/requirements-editor";
import { EditRoleButton } from "@/components/app/role-form";
import { RolePolicyForm } from "@/components/app/policy-editor";
import { RubricEditor } from "@/components/app/rubric-editor";
import { Icon } from "@/components/icons";
import { cx } from "@/components/ui";
import { STATUS_LABEL } from "@/lib/views/roles";
import { requireWorkspace, withPageWorkspace } from "@/server/auth/session";
import { getRoleDetail, listHiringManagerOptions } from "@/server/services/roles";
import { aiEnabled } from "@/server/ai";
import { getRolePolicy } from "@/server/services/policies";
import { getRubric } from "@/server/services/rubrics";

type Params = Promise<{ workspace: string; roleId: string }>;

/** Load once per request (metadata and page share it). Unknown or hidden roles → 404. */
const load = cache(async (slug: string, roleId: string) => {
  const { user, workspace } = await requireWorkspace(slug);
  if (!can(workspace.role, "roles.read")) return { denied: true as const };
  if (!/^[0-9a-f-]{36}$/i.test(roleId)) notFound();
  const manage = can(workspace.role, "roles.manage");
  try {
    return await withPageWorkspace(workspace, user, async (scope) => ({
      denied: false as const,
      workspace,
      manage,
      role: await getRoleDetail(scope, workspace.role, roleId),
      rubric: await getRubric(scope, workspace.role, roleId),
      policy: await getRolePolicy(scope, workspace.role, roleId),
      hiringManagers: manage ? await listHiringManagerOptions(scope) : [],
    }));
  } catch (err) {
    if (isDomainError(err) && err.code === "NOT_FOUND") notFound();
    throw err;
  }
});

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { workspace, roleId } = await params;
  const data = await load(workspace, roleId);
  return { title: data.denied ? (await getTranslations("role"))("title") : data.role.title };
}

export default async function RolePage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { workspace: slug, roleId } = await params;
  const data = await load(slug, roleId);
  const t = await getTranslations("role");
  const tr = await getTranslations("roles");
  if (data.denied) return <PermissionDenied what="roles" />;
  const { role, rubric, policy, manage, hiringManagers, workspace } = data;
  const asked = (await searchParams).tab;
  const tab = asked === "rubric" || asked === "policy" ? asked : "overview";
  const base = `/app/${slug}`;
  const here = `${base}/roles/${role.id}`;

  return (
    <div className="mx-auto grid max-w-[1180px] grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex items-center gap-2 text-[13px]">
        <RoundButton
          icon="arrowRight"
          label={t("back")}
          href={`${base}/roles`}
          className="rotate-180"
        />
        <span className="ms-2 min-w-0 truncate text-subtle">
          <Link href={`${base}/roles`} className="hover:text-ink">
            {t("roles")}
          </Link>{" "}
          / <span className="text-ink">{role.title}</span>
        </span>
      </div>

      <Panel className="p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[24px] leading-tight font-normal tracking-[-0.03em] sm:text-[30px]">
                {role.title}
              </h1>
              <Pill
                tone={
                  role.status === "open" ? "green" : role.status === "paused" ? "amber" : "grey"
                }
                dot={false}
              >
                {tr(`tab.${role.status}`)}
              </Pill>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {[
                role.team,
                role.employmentType,
                role.seniority,
                role.locationType,
                role.salaryRange,
                role.interviewLanguage === "en"
                  ? null
                  : t("interviewsIn", { language: LANGUAGE_NAMES[role.interviewLanguage].native }),
              ]
                .filter((t): t is string => Boolean(t))
                .map((t) => (
                  <Tag key={t}>{t}</Tag>
                ))}
            </div>
          </div>
          <div className="flex gap-2">
            <Link
              href={`${base}/candidates?role=${role.id}`}
              className="flex h-10 items-center gap-2 rounded-full border border-line bg-white px-4 text-[13px] font-medium hover:bg-surface"
            >
              <Icon name="candidates" className="h-4 w-4" /> {t("candidates")}
            </Link>
            {manage ? (
              <EditRoleButton
                workspaceId={workspace.workspaceId}
                base={base}
                hiringManagers={hiringManagers}
                role={role}
              />
            ) : null}
          </div>
        </div>
        <dl className="mt-6 grid grid-cols-3 gap-4 text-[13px] sm:max-w-md">
          {(
            [
              [t("applicants"), role.counts.applicants],
              [t("interviewing"), role.counts.interviewing],
              [t("hired"), role.counts.hired],
            ] as const
          ).map(([label, n]) => (
            <div key={label}>
              <dt className="text-[12px] text-subtle">{label}</dt>
              <dd className="mt-1 text-[22px] font-light tracking-[-0.03em] tabular-nums">{n}</dd>
            </div>
          ))}
        </dl>
        <nav
          className="mt-6 flex gap-6 border-b border-line text-[13px]"
          aria-label={t("sections")}
        >
          {(
            [
              ["overview", t("overview"), here],
              ["rubric", t("rubric"), `${here}?tab=rubric`],
              ["policy", t("policy"), `${here}?tab=policy`],
            ] as const
          ).map(([id, label, href]) => (
            <Link
              key={id}
              href={href}
              aria-current={tab === id ? "page" : undefined}
              className={cx(
                "relative -mb-px border-b-2 pb-3 transition-colors",
                tab === id
                  ? "border-accent text-ink"
                  : "border-transparent text-subtle hover:text-ink",
              )}
            >
              {label}
            </Link>
          ))}
        </nav>
      </Panel>

      {tab === "overview" ? (
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-2">
          <Panel className="p-5 sm:p-6">
            <PanelHeader title={t("description")} />
            {role.description ? (
              <p className="mt-3 text-[13.5px] leading-relaxed whitespace-pre-line text-muted">
                {role.description}
              </p>
            ) : (
              <p className="mt-3 text-[13px] text-subtle">{t("noDescription")}</p>
            )}
            <div className="mt-6">
              <p className="text-[13px] font-medium">{t("hiringManagers")}</p>
              {role.hiringManagers.length ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {role.hiringManagers.map((m) => (
                    <Tag key={m.userId}>{m.name}</Tag>
                  ))}
                </div>
              ) : (
                <p className="mt-1 text-[12.5px] text-subtle">{t("noneAssigned")}</p>
              )}
            </div>
          </Panel>
          <RequirementsEditor
            key={role.updatedAt}
            workspaceId={workspace.workspaceId}
            roleId={role.id}
            requirements={role.requirements}
            editable={manage}
          />
        </div>
      ) : tab === "policy" ? (
        <RolePolicyForm
          key={`${policy.policy.version}:${policy.rubric?.id ?? "none"}`}
          workspaceId={workspace.workspaceId}
          initial={policy}
        />
      ) : (
        <RubricEditor
          key={rubric.latest ? `${rubric.latest.id}:${rubric.latest.status}` : "none"}
          workspaceId={workspace.workspaceId}
          roleId={role.id}
          rubric={rubric}
          editable={manage}
          aiEnabled={aiEnabled()}
        />
      )}
    </div>
  );
}

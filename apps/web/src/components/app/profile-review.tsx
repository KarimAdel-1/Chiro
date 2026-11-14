"use client";

import type { CandidateProfileData, ProfileFact } from "@ii/validation";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/api-client";
import { Icon } from "../icons";
import { Dialog, FormError, PrimaryButton, SecondaryButton } from "./forms";
import { IconButton } from "./requirements-editor";

/**
 * Review the profile (spec 04 Req 8.8): reword, remove or add facts, then save as a new version
 * marked reviewed. CV citations can't be created here; facts typed in are "added by" the reviewer
 * (the server enforces both).
 */

const input =
  "w-full min-w-0 rounded-xl border border-line bg-white px-3 py-2 text-[16px] outline-none transition-colors placeholder:text-subtle focus:border-accent focus:ring-2 focus:ring-accent/25 sm:text-[13px]";

const newFact = (by: string): ProfileFact => ({
  id: `f_${Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, "0")).join("")}`,
  text: "",
  source: { kind: "added", by },
});

function sourceLabel(f: ProfileFact, people: Record<string, string>) {
  if (f.source.kind === "cv") return `From the CV: “${f.source.quote}”`;
  return `Added by ${people[f.source.by] ?? "you"}`;
}

function FactRow({
  fact,
  people,
  onChange,
  onRemove,
  multiline = false,
  label,
}: {
  fact: ProfileFact;
  people: Record<string, string>;
  onChange: (text: string) => void;
  onRemove?: () => void;
  multiline?: boolean;
  label: string;
}) {
  const Field = multiline ? "textarea" : "input";
  return (
    <div className="grid gap-1">
      <div className="flex items-start gap-2">
        <label className="min-w-0 flex-1">
          <span className="sr-only">{label}</span>
          <Field
            value={fact.text}
            maxLength={2000}
            {...(multiline ? { rows: 3 } : {})}
            onChange={(e: { target: { value: string } }) => onChange(e.target.value)}
            className={input}
          />
        </label>
        {onRemove ? (
          <IconButton icon="close" label={`Remove ${label.toLowerCase()}`} onClick={onRemove} />
        ) : null}
      </div>
      <p className="truncate text-[11.5px] text-subtle" title={sourceLabel(fact, people)}>
        {sourceLabel(fact, people)}
      </p>
    </div>
  );
}

function Section({
  title,
  children,
  onAdd,
}: {
  title: string;
  children: React.ReactNode;
  onAdd?: () => void;
}) {
  return (
    <section className="grid gap-3">
      <div className="flex items-center justify-between">
        <h3 className="text-[13px] font-medium">{title}</h3>
        {onAdd ? (
          <button
            type="button"
            onClick={onAdd}
            className="flex items-center gap-1 text-[12.5px] text-accent-strong hover:underline"
          >
            <Icon name="plus" className="h-3.5 w-3.5" /> Add
          </button>
        ) : null}
      </div>
      {children}
    </section>
  );
}

export function ProfileReview({
  workspaceId,
  candidateId,
  profile,
  version,
  people,
  currentUserId,
  reviewed,
}: {
  workspaceId: string;
  candidateId: string;
  profile: CandidateProfileData;
  version: number;
  people: Record<string, string>;
  currentUserId: string;
  reviewed: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<CandidateProfileData>(profile);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setOpen(false);
    setError(null);
    setData(profile);
  };
  const edit = (f: ProfileFact, text: string): ProfileFact => ({ ...f, text });

  async function save() {
    const clean = (f: ProfileFact) => ({ ...f, text: f.text.trim() });
    const keep = (list: ProfileFact[]) => list.map(clean).filter((f) => f.text);
    const exp = data.experience.map((e) => ({
      ...e,
      company: clean(e.company),
      title: clean(e.title),
      points: keep(e.points),
    }));
    if (exp.some((e) => !e.company.text || !e.title.text))
      return setError("Every job needs a company and a title.");
    const body: CandidateProfileData = {
      headline: data.headline && data.headline.text.trim() ? clean(data.headline) : undefined,
      summary: data.summary && data.summary.text.trim() ? clean(data.summary) : undefined,
      skills: keep(data.skills),
      experience: exp,
      education: data.education,
      claims: keep(data.claims),
    };
    setPending(true);
    setError(null);
    const res = await api(`/workspaces/${workspaceId}/candidates/${candidateId}/profile`, {
      method: "PUT",
      body: { basedOnVersion: version, profile: body },
    });
    setPending(false);
    if (!res.ok) return setError(res.error.message);
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <SecondaryButton onClick={() => setOpen(true)}>
        {reviewed ? "Edit profile" : "Review profile"}
      </SecondaryButton>
      <Dialog
        open={open}
        wide
        title="Review the profile"
        description="Reword or remove facts, or add your own. Saving keeps the parsed version and marks this one reviewed."
        onClose={close}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <SecondaryButton onClick={close} disabled={pending}>
              Cancel
            </SecondaryButton>
            <PrimaryButton onClick={save} disabled={pending}>
              {pending ? "Saving…" : "Save as reviewed"}
            </PrimaryButton>
          </div>
        }
      >
        <div className="grid gap-6">
          {error ? <FormError>{error}</FormError> : null}
          <Section title="Headline">
            {data.headline ? (
              <FactRow
                label="Headline"
                fact={data.headline}
                people={people}
                onChange={(t) => setData({ ...data, headline: edit(data.headline!, t) })}
                onRemove={() => setData({ ...data, headline: undefined })}
              />
            ) : (
              <button
                type="button"
                className="text-left text-[12.5px] text-accent-strong hover:underline"
                onClick={() => setData({ ...data, headline: newFact(currentUserId) })}
              >
                Add a headline
              </button>
            )}
          </Section>
          <Section title="Summary">
            {data.summary ? (
              <FactRow
                label="Summary"
                multiline
                fact={data.summary}
                people={people}
                onChange={(t) => setData({ ...data, summary: edit(data.summary!, t) })}
                onRemove={() => setData({ ...data, summary: undefined })}
              />
            ) : (
              <button
                type="button"
                className="text-left text-[12.5px] text-accent-strong hover:underline"
                onClick={() => setData({ ...data, summary: newFact(currentUserId) })}
              >
                Add a summary
              </button>
            )}
          </Section>
          <Section
            title="Skills"
            onAdd={() => setData({ ...data, skills: [...data.skills, newFact(currentUserId)] })}
          >
            {data.skills.map((s) => (
              <FactRow
                key={s.id}
                label="Skill"
                fact={s}
                people={people}
                onChange={(t) =>
                  setData({
                    ...data,
                    skills: data.skills.map((x) => (x.id === s.id ? edit(x, t) : x)),
                  })
                }
                onRemove={() =>
                  setData({ ...data, skills: data.skills.filter((x) => x.id !== s.id) })
                }
              />
            ))}
          </Section>
          {data.experience.map((e) => {
            const setExp = (patch: Partial<typeof e>) =>
              setData({
                ...data,
                experience: data.experience.map((x) => (x.id === e.id ? { ...x, ...patch } : x)),
              });
            return (
              <Section
                key={e.id}
                title="Work experience"
                onAdd={() => setExp({ points: [...e.points, newFact(currentUserId)] })}
              >
                <FactRow
                  label="Company"
                  fact={e.company}
                  people={people}
                  onChange={(t) => setExp({ company: edit(e.company, t) })}
                />
                <FactRow
                  label="Title"
                  fact={e.title}
                  people={people}
                  onChange={(t) => setExp({ title: edit(e.title, t) })}
                />
                {e.points.map((p) => (
                  <FactRow
                    key={p.id}
                    label="Point"
                    multiline
                    fact={p}
                    people={people}
                    onChange={(t) =>
                      setExp({ points: e.points.map((x) => (x.id === p.id ? edit(x, t) : x)) })
                    }
                    onRemove={() => setExp({ points: e.points.filter((x) => x.id !== p.id) })}
                  />
                ))}
              </Section>
            );
          })}
          <Section
            title="Claims to verify"
            onAdd={() => setData({ ...data, claims: [...data.claims, newFact(currentUserId)] })}
          >
            {data.claims.length === 0 ? <p className="text-[12.5px] text-subtle">None.</p> : null}
            {data.claims.map((c) => (
              <FactRow
                key={c.id}
                label="Claim"
                multiline
                fact={c}
                people={people}
                onChange={(t) =>
                  setData({
                    ...data,
                    claims: data.claims.map((x) => (x.id === c.id ? edit(x, t) : x)),
                  })
                }
                onRemove={() =>
                  setData({ ...data, claims: data.claims.filter((x) => x.id !== c.id) })
                }
              />
            ))}
          </Section>
        </div>
      </Dialog>
    </>
  );
}

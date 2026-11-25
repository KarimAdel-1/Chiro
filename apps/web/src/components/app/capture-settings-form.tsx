"use client";

import { DEFAULT_NOTICE, TRANSCRIBED_NOT_RECORDED } from "@ii/shared";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { api } from "@/lib/api-client";
import { Alert, Button, cx } from "../ui";

/** The values of `GET …/capture-settings` (spec 06 Req 4). */
export type CaptureSettingsView = {
  settings: {
    recordingRetentionDays: number;
    transcriptRetentionDays: number;
    practiceRetentionDays: number;
    practiceSessionCapUsd: number;
    practiceDailyCapUsd: number;
    liveMinutesQuotaMonth: number | null;
    sessionMaxMinutes: number;
  };
  notice: {
    versionId: string;
    version: number;
    consentMode: "notice_only" | "explicit_agreement";
    recordingEnabled: boolean;
    noticeText: string;
    readAloudScript: string;
    invitationLine: string;
  };
};

const inputClass =
  "block w-full rounded-xl border border-line bg-surface-raised px-3.5 text-sm text-ink transition-colors focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30";

function Row({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-ink">
        {label}
      </label>
      {children}
      {hint ? (
        <p id={`${id}-hint`} className="text-xs text-subtle">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Recording & consent (spec 06 task 18.2, Req 4): the notice kit and the capture limits. Saving a
 * changed notice text, consent mode or recording switch creates a new notice version; sessions
 * already started keep the version their consent was given on.
 */
export function CaptureSettingsForm({
  workspaceId,
  initial,
}: {
  workspaceId: string;
  initial: CaptureSettingsView;
}) {
  const router = useRouter();
  const t = useTranslations("capture");
  const c = useTranslations("common");
  const [view, setView] = useState(initial);
  const [n, setN] = useState(initial.notice);
  const [s, setS] = useState(initial.settings);
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  const noticeChanged =
    n.noticeText !== view.notice.noticeText ||
    n.readAloudScript !== view.notice.readAloudScript ||
    n.invitationLine !== view.notice.invitationLine ||
    n.consentMode !== view.notice.consentMode ||
    n.recordingEnabled !== view.notice.recordingEnabled;

  const num = (k: keyof typeof s) => (e: { target: { value: string } }) =>
    setS((p) => ({
      ...p,
      [k]: e.target.value === "" && k === "liveMinutesQuotaMonth" ? null : Number(e.target.value),
    }));

  function applyWording(kind: "default" | "transcribed") {
    if (kind === "default")
      setN((p) => ({
        ...p,
        recordingEnabled: true,
        noticeText: DEFAULT_NOTICE.noticeText,
        readAloudScript: DEFAULT_NOTICE.readAloudScript,
        invitationLine: DEFAULT_NOTICE.invitationLine,
      }));
    else
      setN((p) => ({
        ...p,
        recordingEnabled: false,
        noticeText: TRANSCRIBED_NOT_RECORDED,
        readAloudScript:
          "Before we start: this interview is transcribed, not recorded, and I use an AI assistant that suggests questions. It doesn't make any decisions; people do. Are you happy to continue?",
        invitationLine: TRANSCRIBED_NOT_RECORDED,
      }));
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPending(true);
    setStatus(null);
    const res = await api<CaptureSettingsView>(`/workspaces/${workspaceId}/capture-settings`, {
      method: "PUT",
      body: {
        noticeText: n.noticeText.trim(),
        readAloudScript: n.readAloudScript.trim(),
        invitationLine: n.invitationLine.trim(),
        consentMode: n.consentMode,
        recordingEnabled: n.recordingEnabled,
        ...s,
      },
    });
    setPending(false);
    if (!res.ok) {
      setStatus({ tone: "danger", text: res.error.message });
      return;
    }
    const versioned = res.data.notice.version !== view.notice.version;
    setView(res.data);
    setN(res.data.notice);
    setS(res.data.settings);
    setStatus({
      tone: "success",
      text: versioned ? t("savedVersion", { v: res.data.notice.version }) : t("saved"),
    });
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="space-y-6">
      <section className="rounded-[24px] border border-white/90 bg-white/70 p-6 backdrop-blur-xl">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold">{t("notice")}</h2>
            <p className="mt-1 text-sm text-muted">{t("noticeSub", { v: view.notice.version })}</p>
          </div>
          <span className="rounded-full bg-warning-soft px-3 py-1 text-xs font-medium text-warning">
            {t("notLegal")}
          </span>
        </div>

        <fieldset className="mt-5 space-y-3">
          <legend className="text-sm font-medium text-ink">{t("capture")}</legend>
          <label className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-[var(--color-ink)]"
              checked={n.recordingEnabled}
              onChange={(e) => setN((p) => ({ ...p, recordingEnabled: e.target.checked }))}
            />
            <span>
              {t("record")}
              <span className="block text-xs text-subtle">{t("recordHint")}</span>
            </span>
          </label>
        </fieldset>

        <fieldset className="mt-5 space-y-2">
          <legend className="text-sm font-medium text-ink">{t("consent")}</legend>
          {(
            [
              ["explicit_agreement", t("agreement"), t("agreementHint")],
              ["notice_only", t("noticeOnly"), t("noticeOnlyHint")],
            ] as const
          ).map(([value, label, hint]) => (
            <label key={value} className="flex items-start gap-3 text-sm">
              <input
                type="radio"
                name="consentMode"
                value={value}
                className="mt-0.5 h-4 w-4 accent-[var(--color-ink)]"
                checked={n.consentMode === value}
                onChange={() => setN((p) => ({ ...p, consentMode: value }))}
              />
              <span>
                {label}
                <span className="block text-xs text-subtle">{hint}</span>
              </span>
            </label>
          ))}
        </fieldset>

        <div className="mt-5 grid gap-4">
          <Row id="notice-text" label={t("noticeText")} hint={t("noticeTextHint")}>
            <textarea
              id="notice-text"
              rows={4}
              maxLength={4000}
              required
              className={cx(inputClass, "py-2.5")}
              value={n.noticeText}
              onChange={(e) => setN((p) => ({ ...p, noticeText: e.target.value }))}
            />
          </Row>
          <Row id="read-aloud" label={t("script")} hint={t("scriptHint")}>
            <textarea
              id="read-aloud"
              rows={3}
              maxLength={4000}
              required
              className={cx(inputClass, "py-2.5")}
              value={n.readAloudScript}
              onChange={(e) => setN((p) => ({ ...p, readAloudScript: e.target.value }))}
            />
          </Row>
          <Row id="invitation-line" label={t("invitation")} hint={t("invitationHint")}>
            <input
              id="invitation-line"
              maxLength={500}
              required
              className={cx(inputClass, "h-11")}
              value={n.invitationLine}
              onChange={(e) => setN((p) => ({ ...p, invitationLine: e.target.value }))}
            />
          </Row>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => applyWording("default")}
          >
            {t("useRecorded")}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => applyWording("transcribed")}
          >
            {t("useTranscribed")}
          </Button>
        </div>
        {noticeChanged ? (
          <p className="mt-4 text-xs text-muted" role="status">
            {t("willVersion", { next: view.notice.version + 1, v: view.notice.version })}
          </p>
        ) : null}
      </section>

      <section className="rounded-[24px] border border-white/90 bg-white/70 p-6 backdrop-blur-xl">
        <h2 className="font-semibold">{t("retention")}</h2>
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          {(
            [
              ["recordingRetentionDays", t("keepRecordings"), 1, 3650, 1],
              ["transcriptRetentionDays", t("keepTranscripts"), 1, 3650, 1],
              ["practiceRetentionDays", t("keepPractice"), 1, 90, 1],
              ["sessionMaxMinutes", t("longest"), 10, 600, 1],
              ["practiceSessionCapUsd", t("spendSession"), 0, 20, 0.05],
              ["practiceDailyCapUsd", t("spendDay"), 0, 500, 0.5],
            ] as const
          ).map(([k, label, min, max, step]) => (
            <Row key={k} id={`cs-${k}`} label={label}>
              <input
                id={`cs-${k}`}
                type="number"
                inputMode="decimal"
                required
                min={min}
                max={max}
                step={step}
                className={cx(inputClass, "h-11")}
                value={s[k]}
                onChange={num(k)}
              />
            </Row>
          ))}
          <Row id="cs-quota" label={t("quota")} hint={t("quotaHint")}>
            <input
              id="cs-quota"
              type="number"
              inputMode="numeric"
              min={0}
              max={1000000}
              step={1}
              aria-describedby="cs-quota-hint"
              className={cx(inputClass, "h-11")}
              value={s.liveMinutesQuotaMonth ?? ""}
              onChange={num("liveMinutesQuotaMonth")}
            />
          </Row>
        </div>
      </section>

      {status ? <Alert tone={status.tone}>{status.text}</Alert> : null}
      <Button type="submit" disabled={pending}>
        {pending ? c("saving") : c("save")}
      </Button>
    </form>
  );
}

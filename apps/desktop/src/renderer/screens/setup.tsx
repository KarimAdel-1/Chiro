import { NOT_LEGAL_ADVICE } from "@ii/shared/capture";
import { Panel, PanelHeader, Pill, cx } from "@ii/ui/live";
import type { BriefingView } from "@ii/validation/api/sessions";
import { useEffect, useState } from "react";
import { BridgeError, call, subscribe } from "../bridge";
import { Button, Notice } from "../kit";
import { canStart } from "../live-state";

/**
 * Setup → audio check → consent → Start (spec.md §16.8 screens 4–5; Req 5, 8, 9). The mode is
 * chosen before the check and fixed once capture starts. The check sends levels only. Consent
 * can't be skipped; Start stays disabled until every channel has passed and the candidate has
 * confirmed.
 */

type Mode = "video_call" | "in_person";
type CaptureEvent = {
  state: string;
  levels?: { mic: number; system: number };
  warning?: string;
  checks?: { mic: boolean; system?: boolean };
  failure?: "mic_denied" | "mic_missing" | "system_unavailable" | "audio_failed";
};

const FAILURES: Record<NonNullable<CaptureEvent["failure"]>, string> = {
  mic_denied:
    "Kiviro can't use the microphone. Allow microphone access in Windows Settings → Privacy → Microphone, then check again.",
  mic_missing: "No microphone found. Plug one in or pick another in the list, then check again.",
  system_unavailable:
    "Kiviro can't hear the call's audio. Make sure the call plays through this computer's default output, then check again.",
  audio_failed: "The audio check stopped. Check again.",
};

function Meter({ label, level, passed }: { label: string; level: number; passed: boolean }) {
  return (
    <div>
      <div className="flex items-center justify-between text-[13px]">
        <span className="font-medium">{label}</span>
        {passed ? <Pill tone="green">Passed</Pill> : <Pill tone="grey">Listening…</Pill>}
      </div>
      <div
        className="mt-2 h-2 overflow-hidden rounded-full bg-ink/[0.07]"
        role="meter"
        aria-label={`${label} level`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(level * 100)}
      >
        <div
          className="h-full rounded-full bg-ink transition-[width] duration-100"
          style={{ width: `${Math.round(level * 100)}%` }}
        />
      </div>
    </div>
  );
}

export function Setup({
  interviewId,
  onBack,
  onStarted,
}: {
  interviewId: string;
  onBack: () => void;
  onStarted: (s: { sessionId: string; mode: Mode; briefing: BriefingView }) => void;
}) {
  const [briefing, setBriefing] = useState<BriefingView | null>(null);
  const [mode, setMode] = useState<Mode>("video_call");
  const [checking, setChecking] = useState(false);
  const [cap, setCap] = useState<CaptureEvent | null>(null);
  const [consent, setConsent] = useState<{ id: string } | "declined" | null>(null);
  const [noticeChanged, setNoticeChanged] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Screen-share self-check (Req 10): null until it has run. */
  const [protectedOk, setProtectedOk] = useState<boolean | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);

  const load = () =>
    call<{ briefing: BriefingView }>("interviews:briefing", { interviewId })
      .then((r) => setBriefing(r.briefing))
      .catch((e: Error) => setError(e.message));

  useEffect(() => {
    void load();
    const off = subscribe<CaptureEvent>("event:capture", setCap);
    return () => {
      off();
      void call("capture:stopCheck").catch(() => undefined);
    };
    // Load once per interview.
  }, [interviewId]);

  async function startCheck() {
    setError(null);
    await call("capture:check", { mode }).catch((e: Error) => setError(e.message));
    setChecking(true);
    if (protectedOk === null)
      void call<{ protected: boolean }>("capture:protectionCheck")
        .then((r) => setProtectedOk(r.protected))
        .catch(() => setProtectedOk(false));
  }

  function changeMode(m: Mode) {
    if (m === mode) return;
    // Switch at once; a running check is stopped and must be done again for the new mode.
    setMode(m);
    setChecking(false);
    setCap(null);
    void call("capture:stopCheck");
  }

  async function answer(outcome: "confirmed" | "declined", agreement?: "agreed" | "declined") {
    if (!briefing) return;
    setBusy(true);
    setError(null);
    try {
      const r = await call<{ consent: { id: string; outcome: string } }>("consent:submit", {
        interviewId,
        consent: {
          noticeVersionId: briefing.notice.versionId,
          outcome,
          ...(agreement ? { candidateAgreement: agreement } : {}),
        },
      });
      setConsent(outcome === "confirmed" ? { id: r.consent.id } : "declined");
      setNoticeChanged(false);
      if (outcome === "declined") await call("capture:stopCheck");
    } catch (e) {
      if (e instanceof BridgeError && e.code === "NOTICE_CHANGED") {
        // Req 5.3: show the new text before asking again.
        setNoticeChanged(true);
        await load();
      } else setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function start() {
    if (!briefing || !consent || consent === "declined") return;
    setBusy(true);
    setError(null);
    try {
      const r = await call<{ sessionId: string }>("capture:start", {
        interviewId,
        consentId: consent.id,
        mode,
        screenShareWarningAcknowledged: protectedOk === false ? acknowledged : null,
      });
      onStarted({ sessionId: r.sessionId, mode, briefing });
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  if (!briefing)
    return error ? <Notice>{error}</Notice> : <p className="text-[13px] text-subtle">Loading…</p>;

  const checks = cap?.checks ?? null;
  const ready = canStart({
    mode,
    checks,
    consent: consent === "declined" ? "declined" : consent ? "confirmed" : null,
    screenShareWarning: protectedOk === false,
    warningAcknowledged: acknowledged,
  });
  const explicit = briefing.notice.consentMode === "explicit_agreement";

  if (consent === "declined")
    return (
      <Panel className="mx-auto max-w-xl p-6" label="No capture">
        <PanelHeader title="No capture for this interview" />
        <p className="mt-3 text-[13.5px] leading-relaxed text-muted">
          Nothing was recorded or transcribed, and no session was started. You can still hold the
          interview as a normal conversation.
        </p>
        <Button className="mt-5" variant="secondary" onClick={onBack}>
          Back to interviews
        </Button>
      </Panel>
    );

  return (
    <div className="grid gap-4">
      <div>
        <Button variant="ghost" className="h-8 px-2" onClick={onBack}>
          ← Briefing
        </Button>
      </div>
      <Panel className="p-5 sm:p-6" label="Set up">
        <PanelHeader
          title={`Set up · ${briefing.candidate.name}`}
          subtitle={`${briefing.interview.roundLabel} · ${briefing.role.title}`}
        />
        <fieldset className="mt-5 grid gap-2 sm:grid-cols-2">
          <legend className="sr-only">How is the interview held?</legend>
          {(
            [
              [
                "video_call",
                "Video call",
                "Any meeting app. Kiviro hears the call's audio and your microphone; no bot joins.",
              ],
              ["in_person", "In person", "One microphone in the room."],
            ] as const
          ).map(([value, label, hint]) => (
            <label
              key={value}
              className={cx(
                "flex cursor-pointer gap-3 rounded-2xl border p-4",
                mode === value ? "border-ink bg-white" : "border-line/70 bg-white/70",
              )}
            >
              <input
                type="radio"
                name="mode"
                className="mt-1 accent-[var(--color-ink)]"
                checked={mode === value}
                onChange={() => changeMode(value)}
              />
              <span>
                <span className="block text-[14px] font-medium">{label}</span>
                <span className="mt-0.5 block text-[12.5px] text-muted">{hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
      </Panel>

      <Panel className="p-5 sm:p-6" label="Audio check">
        <PanelHeader
          title="Audio check"
          subtitle="Nothing is recorded or sent during the check"
          action={
            <Button variant="secondary" className="h-9" onClick={() => void startCheck()}>
              {checking ? "Check again" : "Start the check"}
            </Button>
          }
        />
        {checking ? (
          <div className="mt-5 grid gap-4">
            <p className="text-[13px] text-muted">
              Say a few words
              {mode === "video_call"
                ? ", and play a sound on the call (or ask the candidate to speak)"
                : ""}
              . Each channel passes after 2 seconds of sound.
            </p>
            <Meter label="Your microphone" level={cap?.levels?.mic ?? 0} passed={!!checks?.mic} />
            {mode === "video_call" ? (
              <Meter
                label="The call's audio"
                level={cap?.levels?.system ?? 0}
                passed={!!checks?.system}
              />
            ) : null}
            {cap?.failure ? <Notice>{FAILURES[cap.failure]}</Notice> : null}
            {cap?.warning === "use_headphones" ? (
              <Notice tone="warning">
                Use headphones: the candidate&apos;s voice reaches your microphone.
              </Notice>
            ) : null}
            {cap?.warning === "low_disk" ? (
              <Notice tone="warning">
                This computer is low on disk space for a long recording. Free some space before you
                start.
              </Notice>
            ) : null}
          </div>
        ) : null}
        {mode === "video_call" ? (
          <p className="mt-4 text-[12px] text-subtle">
            Wear headphones on video calls, so the candidate&apos;s voice isn&apos;t picked up
            twice.
          </p>
        ) : null}
      </Panel>

      <Panel className="p-5 sm:p-6" label="Consent">
        <PanelHeader
          title="Tell the candidate"
          subtitle={`Notice version ${briefing.notice.version}`}
          action={<Pill tone="amber">{NOT_LEGAL_ADVICE}</Pill>}
        />
        {noticeChanged ? (
          <div className="mt-4">
            <Notice tone="warning">
              The notice changed. Read the new text below to the candidate, then answer again.
            </Notice>
          </div>
        ) : null}
        <p className="mt-4 rounded-2xl bg-white/80 p-4 text-[14px] leading-relaxed">
          “{briefing.notice.readAloudScript}”
        </p>
        <p className="mt-3 text-[12.5px] leading-relaxed text-muted">
          {briefing.notice.noticeText}
        </p>
        {consent ? (
          <p className="mt-4 text-[13px] font-medium text-[#11743d]">
            {explicit ? "The candidate agreed." : "You told the candidate."}
          </p>
        ) : (
          <div className="mt-5 flex flex-wrap gap-2">
            {explicit ? (
              <>
                <Button disabled={busy} onClick={() => void answer("confirmed", "agreed")}>
                  The candidate agreed
                </Button>
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void answer("declined", "declined")}
                >
                  The candidate declined
                </Button>
              </>
            ) : (
              <>
                <Button disabled={busy} onClick={() => void answer("confirmed")}>
                  I told the candidate
                </Button>
                <Button variant="secondary" disabled={busy} onClick={() => void answer("declined")}>
                  Don&apos;t record
                </Button>
              </>
            )}
          </div>
        )}
      </Panel>

      {protectedOk === false ? (
        <Panel className="p-5 sm:p-6" label="Screen sharing">
          <PanelHeader title="Screen sharing" />
          <p className="mt-3 text-[13px] leading-relaxed text-muted">
            On this computer Kiviro can&apos;t hide its window from screen sharing. If you share
            your whole screen during the interview, the candidate may see the copilot. Share a
            single window instead.
          </p>
          <label className="mt-4 flex items-start gap-3 text-[13px]">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-[var(--color-ink)]"
              checked={acknowledged}
              onChange={(e) => setAcknowledged(e.target.checked)}
            />
            I understand. I won&apos;t share the screen this window is on.
          </label>
        </Panel>
      ) : protectedOk ? (
        <p className="text-[12px] text-subtle">
          The live window is hidden from screen sharing on this computer. A phone camera or some
          capture tools can still see it.
        </p>
      ) : null}
      {error ? <Notice>{error}</Notice> : null}
      <div className="flex items-center justify-end gap-3">
        {!ready ? (
          <span className="text-[12.5px] text-subtle">
            Start opens once each channel has passed and the candidate has been told.
          </span>
        ) : null}
        <Button disabled={!ready || busy} onClick={() => void start()}>
          Start
        </Button>
      </div>
    </div>
  );
}

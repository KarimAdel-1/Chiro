"use client";

import { motion } from "motion/react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Icon } from "../icons";
import { Panel } from "./kit";
import { LocalDateTime } from "./local-time";

/**
 * The launch tab for an interview (the Zoom/Teams pattern; page structure after Jitsi Meet's
 * deep-linking page, no code taken): it asks the browser to open the Kiviro desktop app at this
 * interview, which records and runs the copilot beside the call. "Open Kiviro" tries again, the
 * download link covers a computer without the app, and the tab can be closed afterwards.
 */
export function DesktopLaunch({
  link,
  downloadUrl,
  backHref,
  interview,
}: {
  link: string;
  downloadUrl: string | null;
  backHref: string;
  interview: { candidateName: string; roleTitle: string; roundLabel: string; scheduledAt: string };
}) {
  const tried = useRef(false);
  const [left, setLeft] = useState(false);
  const [maybeMissing, setMaybeMissing] = useState(false);

  useEffect(() => {
    // The page loses focus when the browser hands the link to the app (or shows its prompt).
    const onBlur = () => setLeft(true);
    window.addEventListener("blur", onBlur);
    if (!tried.current) {
      tried.current = true;
      window.location.href = link;
    }
    const t = window.setTimeout(() => setMaybeMissing(true), 4_000);
    return () => {
      window.removeEventListener("blur", onBlur);
      window.clearTimeout(t);
    };
  }, [link]);

  return (
    <div className="mx-auto grid min-h-[70dvh] max-w-[560px] place-items-center px-1">
      <Panel className="w-full p-6 text-center sm:p-8">
        <motion.span
          aria-hidden="true"
          className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-ink text-white"
          initial={{ scale: 0.8, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
        >
          <Icon name="desktop" className="h-6 w-6" />
        </motion.span>
        <h1 className="mt-5 text-[24px] leading-tight font-normal tracking-[-0.03em]">
          Opening Kiviro for this interview
        </h1>
        <p className="mt-2 text-[14px] leading-relaxed text-muted">
          Your browser asks to open the Kiviro app: choose <strong>Open Kiviro</strong>. The app
          records the interview and runs the copilot beside your video call.
        </p>
        <div className="mt-5 rounded-2xl bg-white/80 px-4 py-3 text-left text-[13px]">
          <p className="font-medium">{interview.candidateName}</p>
          <p className="text-subtle">
            {interview.roundLabel} · {interview.roleTitle} ·{" "}
            <LocalDateTime iso={interview.scheduledAt} />
          </p>
        </div>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <a
            href={link}
            className="inline-flex h-11 items-center gap-2 rounded-full bg-ink px-5 text-[13.5px] font-medium text-white"
          >
            Open Kiviro
          </a>
          {downloadUrl ? (
            <a
              href={downloadUrl}
              className="inline-flex h-11 items-center gap-2 rounded-full border border-line bg-white px-5 text-[13.5px] font-medium hover:bg-surface"
            >
              Download for Windows
            </a>
          ) : null}
        </div>
        {downloadUrl ? (
          <p className="mt-3 text-[11.5px] text-subtle">
            Unsigned for now: if SmartScreen appears, choose More info, then Run anyway.
          </p>
        ) : null}
        <p className="mt-4 text-[12.5px] text-subtle" role="status" aria-live="polite">
          {left
            ? "Kiviro should be open now. You can close this tab."
            : maybeMissing
              ? downloadUrl
                ? "Nothing happened? The app may not be installed yet: download it, then choose Open Kiviro again."
                : "Nothing happened? The app may not be installed yet. Ask your workspace owner for the download link."
              : "Waiting for your browser…"}
        </p>
        <Link
          href={backHref}
          className="mt-5 inline-block text-[13px] text-muted underline-offset-2 hover:underline"
        >
          Back to the interview
        </Link>
      </Panel>
    </div>
  );
}

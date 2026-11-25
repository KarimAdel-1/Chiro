"use client";

import {
  CoveragePanel,
  LiveIcon,
  Pill,
  StatusDot,
  SuggestionsPanel,
  TranscriptPanel,
  Voice,
} from "@ii/ui/live";
import { LogoMark } from "../logo";
import { cx } from "../ui";
import { COVERAGE, DEMO_LABELS, LIVE_LINES, SUGGESTIONS } from "./demo";

/**
 * Preview of the desktop live window on demo data, built from the same `@ii/ui/live` panels as
 * the practice page (D30). Tasks 22–25 build the Electron renderer from these components.
 */

function Tool({ label }: { label: string }) {
  return (
    <button
      type="button"
      className="flex h-9 items-center rounded-full border border-line/70 bg-white px-3 text-[12.5px] text-ink hover:bg-surface"
    >
      {label}
    </button>
  );
}

export function DesktopLiveWindow({ compact }: { compact: boolean }) {
  const now = LIVE_LINES.at(-1)!;
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-canvas text-ink">
      <div className="flex h-11 shrink-0 items-center gap-2.5 border-b border-line/70 bg-canvas pl-4">
        <LogoMark className="h-5 w-5" />
        <span className="text-[13px] font-semibold tracking-[-0.03em]">Kiviro</span>
        {compact ? null : (
          <span className="truncate text-[12.5px] text-subtle">
            Maya Okafor · Technical round · Senior Backend Engineer
          </span>
        )}
        <div className="ml-auto flex h-full items-center">
          {["—", "▢", "✕"].map((g) => (
            <span
              key={g}
              className="flex h-full w-11 items-center justify-center text-[12px] text-muted"
            >
              {g}
            </span>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pt-3">
        <span className="flex items-center gap-2 rounded-full bg-white/80 px-3 py-1.5 text-[12.5px]">
          <StatusDot tone="red" pulse />
          <span className="font-medium">Recording</span>
          <span className="text-subtle tabular-nums">13:24</span>
        </span>
        <Pill tone="green" dot={false}>
          {compact ? "Hidden" : "Hidden from screen share"}
        </Pill>
        {compact ? null : (
          <span className="flex items-center gap-1.5 text-[12px] text-subtle">
            <StatusDot tone="green" />
            Live · video call · 2 channels
          </span>
        )}
        <div className={cx("flex items-center gap-1.5", compact ? "w-full" : "ml-auto")}>
          <Tool label="Pause" />
          <Tool label="Note" />
          {compact ? null : <Tool label="Flag moment" />}
          <Tool label={compact ? "Expand" : "Compact"} />
          <button
            type="button"
            className={cx(
              "flex h-9 items-center rounded-full bg-ink px-4 text-[12.5px] font-medium text-white",
              compact && "ml-auto",
            )}
          >
            End
          </button>
        </div>
      </div>
      {compact ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
          <div className="rounded-[18px] border border-white/90 bg-white/70 px-4 py-3 backdrop-blur-xl">
            <p className="flex items-center gap-2 text-[12px] text-subtle">
              <span className="font-medium text-ink">{now.name}</span>
              <Voice className="ml-auto" />
            </p>
            <p className="mt-1 line-clamp-2 text-[13.5px] leading-[1.5] text-muted">{now.text}…</p>
          </div>
          <SuggestionsPanel
            items={SUGGESTIONS}
            labels={DEMO_LABELS}
            onAction={() => {}}
            compact
            className="shrink-0"
          />
          <CoveragePanel rows={COVERAGE} reminder="Not covered yet: Load testing" />
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_400px_300px] gap-4 p-4">
          <TranscriptPanel lines={LIVE_LINES} />
          <SuggestionsPanel items={SUGGESTIONS} labels={DEMO_LABELS} onAction={() => {}} />
          <CoveragePanel
            rows={COVERAGE}
            reminder="Not covered yet: Load testing"
            className="self-start"
            onSet={() => {}}
          />
        </div>
      )}
      <span className="sr-only">
        <LiveIcon name="mic" />
      </span>
    </div>
  );
}

"use client";

import { LogoMark } from "../logo";
import { Icon } from "../icons";
import { cx } from "../ui";
import { Pill } from "../app/kit";
import { COVERAGE, LIVE_LINES, LIVE_NOW, SUGGESTIONS } from "./demo";
import {
  CoveragePanel,
  StatusDot,
  SuggestionsPanel,
  ToolButton,
  TranscriptPanel,
  Voice,
} from "./panels";

function TitleBar({ compact }: { compact: boolean }) {
  return (
    <div className="flex h-11 shrink-0 items-center gap-2.5 border-b border-line/70 bg-canvas pl-4 [-webkit-app-region:drag]">
      <LogoMark className="h-5 w-5" />
      <span className="text-[13px] font-semibold tracking-[-0.03em]">Kivra</span>
      {compact ? null : (
        <span className="truncate text-[12.5px] text-subtle">
          Maya Okafor · Technical round · Senior Backend Engineer
        </span>
      )}
      <div className="ml-auto flex h-full items-center [-webkit-app-region:no-drag]">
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
  );
}

function StatusStrip({ compact }: { compact: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pt-3">
      <span className="flex items-center gap-2 rounded-full bg-white/80 px-3 py-1.5 text-[12.5px]">
        <StatusDot tone="red" pulse />
        <span className="font-medium">Recording</span>
        <span className="text-subtle tabular-nums">13:24</span>
      </span>
      <Pill tone="green" dot={false} className="gap-1">
        <Icon name="shield" className="h-3.5 w-3.5" />
        {compact ? "Hidden" : "Hidden from screen share"}
      </Pill>
      {compact ? null : (
        <span className="flex items-center gap-1.5 text-[12px] text-subtle">
          <StatusDot tone="green" />
          Live · video call · 2 channels
        </span>
      )}
      <div className={cx("flex items-center gap-1.5", compact ? "w-full" : "ml-auto")}>
        <ToolButton icon="clock" label="Pause" />
        <ToolButton icon="doc" label="Note" />
        {compact ? null : <ToolButton icon="bolt" label="Flag moment" />}
        <ToolButton icon="layers" label={compact ? "Expand" : "Compact"} />
        <button
          type="button"
          className={cx(
            "flex h-9 items-center rounded-full bg-ink px-4 text-[12.5px] font-medium text-white hover:bg-[#26262c]",
            compact && "ml-auto",
          )}
        >
          End
        </button>
      </div>
    </div>
  );
}

/** Desktop live window: transcript | suggestions | coverage, or the compact always-on-top column. */
export function DesktopLiveWindow({ compact }: { compact: boolean }) {
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-canvas text-ink">
      <TitleBar compact={compact} />
      <StatusStrip compact={compact} />
      {compact ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
          <div className="rounded-[18px] border border-white/90 bg-white/70 px-4 py-3 backdrop-blur-xl">
            <p className="flex items-center gap-2 text-[12px] text-subtle">
              <span className="font-medium text-ink">{LIVE_NOW.name}</span>
              <span className="tabular-nums">{LIVE_NOW.at}</span>
              <Voice className="ml-auto" />
            </p>
            <p className="mt-1 line-clamp-2 text-[13.5px] leading-[1.5] text-muted">
              {LIVE_NOW.text}…
            </p>
          </div>
          <SuggestionsPanel items={SUGGESTIONS.slice(1)} compact className="shrink-0" />
          <CoveragePanel rows={COVERAGE} remaining="16 min" />
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_400px_300px] gap-4 p-4">
          <TranscriptPanel lines={[...LIVE_LINES, LIVE_NOW]} />
          <SuggestionsPanel items={SUGGESTIONS.slice(1)} />
          <CoveragePanel rows={COVERAGE} remaining="16 min" className="self-start" />
        </div>
      )}
    </div>
  );
}

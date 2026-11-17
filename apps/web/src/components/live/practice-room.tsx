"use client";

import { motion } from "motion/react";
import { cx } from "../ui";
import { Icon } from "../icons";
import { Panel, Pill } from "../app/kit";
import { COVERAGE, PRACTICE_LINES, PRACTICE_LIVE, PRACTICE_PERSONA, SUGGESTIONS } from "./demo";
import {
  CoveragePanel,
  PersonaCard,
  StatusDot,
  SuggestionsPanel,
  ToolButton,
  TranscriptPanel,
  Voice,
} from "./panels";

function MicBar({ className }: { className?: string }) {
  return (
    <div
      className={cx(
        "items-center gap-3 rounded-full border border-line/70 bg-white p-1.5 pl-4",
        className,
      )}
    >
      <span className="flex min-w-0 flex-1 items-center gap-2 text-[13px] text-muted">
        <Voice />
        <span className="truncate">Sam is answering · your mic is paused</span>
      </span>
      <motion.button
        type="button"
        whileTap={{ scale: 0.94 }}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent"
      >
        <Icon name="mic" className="h-[18px] w-[18px]" />
        <span className="sr-only">Microphone</span>
      </motion.button>
    </div>
  );
}

/** The practice room: persona + coverage | conversation | copilot (preview on demo data). */
export function PracticeRoom() {
  return (
    <>
      {/* Session bar */}
      <Panel className="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-3.5">
        <span className="flex items-center gap-2 text-[13px]">
          <StatusDot tone="green" pulse />
          <span className="font-medium">Practice in progress</span>
        </span>
        <span className="text-[13px] text-subtle tabular-nums">01:34 / 15:00</span>
        <Pill tone="violet" className="hidden sm:inline-flex">
          Simulated candidate
        </Pill>
        <span className="hidden text-[12.5px] text-subtle md:inline">
          Your voice is transcribed, never recorded
        </span>
        <div className="ml-auto flex items-center gap-2">
          <ToolButton icon="doc" label="Type instead" className="hidden sm:flex" />
          <button
            type="button"
            className="flex h-9 items-center gap-2 rounded-full bg-ink px-4 text-[12.5px] font-medium text-white hover:bg-[#26262c]"
          >
            End practice
          </button>
        </div>
      </Panel>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[300px_minmax(0,1fr)_380px] xl:grid-cols-[320px_minmax(0,1fr)_400px]">
        <div className="order-3 flex min-w-0 flex-col gap-4 lg:order-none">
          <PersonaCard {...PRACTICE_PERSONA} />
          <CoveragePanel rows={COVERAGE} remaining="13 min" />
        </div>

        <TranscriptPanel
          title="Conversation"
          className="order-1 h-[62dvh] lg:order-none lg:h-[calc(100dvh-280px)] lg:min-h-[620px]"
          lines={[...PRACTICE_LINES, PRACTICE_LIVE]}
          footer={<MicBar className="mt-4 hidden md:flex" />}
        />

        <SuggestionsPanel items={SUGGESTIONS} className="order-2 lg:order-none" />
      </div>

      {/* Phones: the microphone stays in reach above the tab bar. */}
      <div className="fixed inset-x-3 bottom-[calc(max(12px,env(safe-area-inset-bottom))+78px)] z-30 md:hidden">
        <MicBar className="flex border-white bg-white/90 backdrop-blur-xl" />
      </div>
    </>
  );
}

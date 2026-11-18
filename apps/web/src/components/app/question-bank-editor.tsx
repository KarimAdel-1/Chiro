"use client";

import { AnimatePresence, motion } from "motion/react";
import { useState, type FormEvent } from "react";
import { api } from "@/lib/api-client";
import type { QuestionBankView } from "@/server/services/question-bank";
import { Alert, Button, cx } from "../ui";
import { Panel, PanelHeader } from "./kit";

/**
 * The workspace question bank (spec 03 task 3.3): questions your team asks, each with what a good
 * answer includes. After an interview, a question that matches one here is judged against these
 * key points (D3). Structure after Moodle's question bank: a list, edited in place.
 */

const input =
  "block w-full rounded-xl border border-line bg-surface-raised px-3.5 py-2 text-sm text-ink focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30";

type Draft = { text: string; points: string[] };
const empty: Draft = { text: "", points: ["", "", ""] };
const clean = (d: Draft) => ({
  text: d.text.trim(),
  keyPoints: d.points.map((p) => p.trim()).filter(Boolean),
});

function QuestionForm({
  initial,
  submitLabel,
  pending,
  onSubmit,
  onCancel,
}: {
  initial: Draft;
  submitLabel: string;
  pending: boolean;
  onSubmit: (d: Draft) => void;
  onCancel?: () => void;
}) {
  const [d, setD] = useState<Draft>(initial);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit(d);
  };
  return (
    <form onSubmit={submit} className="grid gap-3">
      <label className="grid gap-1.5 text-sm font-medium">
        Question
        <textarea
          rows={2}
          maxLength={600}
          required
          minLength={5}
          value={d.text}
          onChange={(e) => setD({ ...d, text: e.target.value })}
          className={input}
          placeholder="How would you find out why a page got slow after a release?"
        />
      </label>
      <fieldset>
        <legend className="mb-2 text-sm font-medium">What a good answer includes</legend>
        <div className="grid gap-2">
          {d.points.map((p, i) => (
            <input
              key={i}
              aria-label={`Key point ${i + 1}`}
              value={p}
              maxLength={160}
              onChange={(e) =>
                setD({ ...d, points: d.points.map((x, j) => (j === i ? e.target.value : x)) })
              }
              className={cx(input, "h-10")}
            />
          ))}
          {d.points.length < 6 ? (
            <button
              type="button"
              onClick={() => setD({ ...d, points: [...d.points, ""] })}
              className="justify-self-start text-[13px] font-medium underline-offset-2 hover:underline"
            >
              + Add key point
            </button>
          ) : null}
        </div>
      </fieldset>
      <span className="flex gap-2">
        <Button type="submit" disabled={pending || d.text.trim().length < 5}>
          {pending ? "Saving…" : submitLabel}
        </Button>
        {onCancel ? (
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
      </span>
    </form>
  );
}

export function QuestionBankEditor({
  workspaceId,
  initial,
}: {
  workspaceId: string;
  initial: QuestionBankView;
}) {
  const [bank, setBank] = useState(initial);
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const base = `/workspaces/${workspaceId}/question-bank`;

  async function send(path: string, method: string, body?: unknown) {
    setPending(true);
    setError(null);
    const res = await api<{ bank: QuestionBankView }>(path, { method, body });
    setPending(false);
    if (!res.ok) {
      setError(res.error.message);
      return false;
    }
    setBank(res.data.bank);
    return true;
  }

  return (
    <div className="grid gap-4">
      <Panel className="p-5 sm:p-6">
        <PanelHeader
          title="Question bank"
          subtitle="Questions your team asks, with what a good answer includes. After an interview, a matching question is judged against these key points."
          action={
            bank.canEdit && !adding ? (
              <Button type="button" onClick={() => setAdding(true)}>
                Add question
              </Button>
            ) : undefined
          }
        />
        {error ? (
          <div className="mt-4">
            <Alert tone="danger">{error}</Alert>
          </div>
        ) : null}
        {adding ? (
          <div className="mt-5 rounded-[20px] bg-white/85 p-4">
            <QuestionForm
              initial={empty}
              submitLabel="Add question"
              pending={pending}
              onCancel={() => setAdding(false)}
              onSubmit={async (d) => {
                if (await send(base, "POST", clean(d))) setAdding(false);
              }}
            />
          </div>
        ) : null}
        {bank.questions.length === 0 && !adding ? (
          <p className="mt-5 text-[13px] text-subtle">
            No questions yet.{" "}
            {bank.canEdit ? "Add the ones your team asks most." : "Owners can add them."}
          </p>
        ) : null}
        <ul className="mt-5 grid gap-3">
          <AnimatePresence initial={false}>
            {bank.questions.map((q) => (
              <motion.li
                key={q.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="rounded-[20px] bg-white/85 p-4"
              >
                {editing === q.id ? (
                  <QuestionForm
                    initial={{
                      text: q.text,
                      points: q.keyPoints.length ? q.keyPoints : ["", "", ""],
                    }}
                    submitLabel="Save"
                    pending={pending}
                    onCancel={() => setEditing(null)}
                    onSubmit={async (d) => {
                      if (await send(`${base}/${q.id}`, "PATCH", clean(d))) setEditing(null);
                    }}
                  />
                ) : (
                  <>
                    <div className="flex items-start justify-between gap-3">
                      <p className="text-[14px] font-medium">{q.text}</p>
                      {bank.canEdit ? (
                        <span className="flex shrink-0 gap-1">
                          <button
                            type="button"
                            onClick={() => setEditing(q.id)}
                            className="h-8 rounded-full px-3 text-[12.5px] text-muted hover:bg-surface hover:text-ink"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (window.confirm("Delete this question from the bank?"))
                                void send(`${base}/${q.id}`, "DELETE");
                            }}
                            className="h-8 rounded-full px-3 text-[12.5px] text-muted hover:bg-surface hover:text-danger"
                          >
                            Delete
                          </button>
                        </span>
                      ) : null}
                    </div>
                    {q.keyPoints.length ? (
                      <ul className="mt-2 space-y-1 text-[12.5px] text-muted">
                        {q.keyPoints.map((p) => (
                          <li key={p} className="flex gap-2">
                            <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-accent" />
                            {p}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-2 text-[12px] text-subtle">No key points yet.</p>
                    )}
                  </>
                )}
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      </Panel>
    </div>
  );
}

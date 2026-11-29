import { act, fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { SuggestionOut } from "@ii/validation";
import {
  CoveragePanel,
  PersonaCard,
  SuggestionsPanel,
  TermField,
  TermLayer,
  toTerm,
  TranscriptPanel,
  type CoverageRowView,
  type TranscriptLine,
} from "./index";

/** Spec 06 task 12.3: component tests for the live panels. */

const REQ = "8f0e9b8e-7c55-4a35-9a1e-6b3f2b9c1d01";
const SEG = "2a1d6c3e-5b7f-4e8a-9c0d-1e2f3a4b5c6d";
const ids = ["0a", "0b", "0c"].map((p) => `${p}0e9b8e-7c55-4a35-9a1e-6b3f2b9c1d0${p.at(-1)}`);

function suggestion(i: number, extra: Partial<SuggestionOut> = {}): SuggestionOut {
  return {
    id: ids[i]!,
    type: i === 0 ? "follow_up" : "cover_gap",
    question: `Question ${i + 1}: how did you size the PostgreSQL connection pool?`,
    why: "The last answer stayed general.",
    targets: [REQ],
    sources: [{ kind: "requirement", requirementId: REQ }],
    keyPoints:
      i === 0
        ? [
            {
              text: "A specific situation",
              sources: [{ kind: "requirement", requirementId: REQ }],
            },
            {
              text: "The decision and why",
              sources: [{ kind: "requirement", requirementId: REQ }],
            },
            { text: "What happened", sources: [{ kind: "requirement", requirementId: REQ }] },
          ]
        : [],
    priority: 1,
    status: "shown",
    origin: "model",
    shownAt: "2026-11-18T09:00:00.000Z",
    ...extra,
  };
}

const lines: TranscriptLine[] = [
  { id: SEG, who: "candidate", name: "Maya Okafor", atMs: 61_000, text: "I led the team." },
  { id: "partial-mic", who: "interviewer", name: "You", atMs: 64_000, text: "And", live: true },
];

const rows: CoverageRowView[] = [
  {
    targetType: "requirement",
    targetId: REQ,
    level: "touched",
    source: "ai",
    label: "PostgreSQL in production",
    must: true,
  },
  {
    targetType: "requirement",
    targetId: "r2",
    level: "covered",
    source: "manual",
    label: "Code review",
    must: false,
  },
];

const labels = { requirement: () => "PostgreSQL in production" };

/* ------------------------------------------------------------------------------ transcript */

describe("TranscriptPanel", () => {
  it("labels each line You or Candidate, edits and re-labels stored lines only", () => {
    const onEdit = vi.fn();
    const onSpeaker = vi.fn();
    render(<TranscriptPanel lines={lines} onEdit={onEdit} onSpeaker={onSpeaker} />);
    // One label per line: the stored candidate line's label is its switch; the live line's is text.
    const label = screen.getByRole("button", { name: /^Candidate said this/ });
    expect(label.textContent).toBe("Candidate");
    expect(screen.getByText("You")).toBeTruthy();
    expect(screen.queryByText("Maya Okafor")).toBeNull();
    expect(screen.queryByText("Interviewer")).toBeNull();
    expect(screen.getByText("I led the team.")).toBeTruthy();
    expect(screen.getByText("And")).toBeTruthy();
    // Only the stored line has Edit (a partial isn't stored yet).
    const edits = screen.getAllByRole("button", { name: "Edit" });
    expect(edits).toHaveLength(1);
    fireEvent.click(edits[0]!);
    const box = screen.getByRole("textbox", { name: "Edit this line" });
    fireEvent.change(box, { target: { value: "I led a team of four." } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onEdit).toHaveBeenCalledWith(SEG, "I led a team of four.");
    // Clicking the label says the other person said it.
    fireEvent.click(label);
    expect(onSpeaker).toHaveBeenCalledWith(SEG, "interviewer");
  });

  it("Escape cancels an edit without saving", () => {
    const onEdit = vi.fn();
    render(<TranscriptPanel lines={lines} onEdit={onEdit} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(onEdit).not.toHaveBeenCalled();
  });
});

/* ----------------------------------------------------------------------------- suggestions */

describe("SuggestionsPanel", () => {
  it("shows type, question, why, sources and key points on the open card; Limited guidance below three", () => {
    render(
      <SuggestionsPanel
        items={[suggestion(0), suggestion(1)]}
        labels={labels}
        onAction={vi.fn()}
      />,
    );
    const first = screen.getByRole("article", { name: /Question 1/ });
    expect(within(first).getByText("The last answer stayed general.")).toBeTruthy();
    expect(within(first).getByText(/PostgreSQL in production/)).toBeTruthy();
    expect(within(first).getByText("What a good answer includes")).toBeTruthy();
    expect(within(first).getAllByRole("listitem").length).toBeGreaterThanOrEqual(4);
    // The second card is closed: its key points aren't shown.
    const second = screen.getByRole("article", { name: /Question 2/ });
    expect(within(second).queryByText("What a good answer includes")).toBeNull();
  });

  it("Limited guidance when the open card has fewer than three key points", () => {
    render(<SuggestionsPanel items={[suggestion(1)]} labels={labels} onAction={vi.fn()} />);
    expect(screen.getByText("Limited guidance")).toBeTruthy();
  });

  it("Asked, Pin and Dismiss by keyboard only: A, P, D on the focused card, else the open one", () => {
    const onAction = vi.fn();
    render(
      <SuggestionsPanel
        items={[suggestion(0), suggestion(1)]}
        labels={labels}
        onAction={onAction}
      />,
    );
    // Nothing focused: the open (first) suggestion.
    fireEvent.keyDown(window, { key: "p" });
    expect(onAction).toHaveBeenLastCalledWith(ids[0], "pinned");
    // Tab to the second card, then act on it.
    const second = screen.getByRole("article", { name: /Question 2/ });
    act(() => second.focus());
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second, { key: "a" });
    expect(onAction).toHaveBeenLastCalledWith(ids[1], "asked");
    fireEvent.keyDown(second, { key: "D" });
    expect(onAction).toHaveBeenLastCalledWith(ids[1], "dismissed");
    // Buttons say which key they answer to.
    expect(
      within(second).getByRole("button", { name: "Mark asked" }).getAttribute("aria-keyshortcuts"),
    ).toBe("A");
  });

  it("keys don't act while typing, with a modifier, or on a done suggestion", () => {
    const onAction = vi.fn();
    render(
      <>
        <input aria-label="Ask" />
        <SuggestionsPanel
          items={[suggestion(0, { status: "asked" }), suggestion(1, { status: "pinned" })]}
          labels={labels}
          onAction={onAction}
        />
      </>,
    );
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Ask" }), { key: "a" });
    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    // The open card is the pinned one: P does nothing, A marks it asked.
    fireEvent.keyDown(window, { key: "p" });
    expect(onAction).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "a" });
    expect(onAction).toHaveBeenCalledWith(ids[1], "asked");
  });

  it("shown items never move: a new suggestion is appended below", () => {
    const { rerender } = render(
      <SuggestionsPanel items={[suggestion(0)]} labels={labels} onAction={vi.fn()} />,
    );
    rerender(
      <SuggestionsPanel
        items={[suggestion(0), suggestion(1)]}
        labels={labels}
        onAction={vi.fn()}
      />,
    );
    const cards = screen.getAllByRole("article").map((a) => a.getAttribute("data-suggestion-id"));
    expect(cards).toEqual([ids[0], ids[1]]);
  });
});

/* -------------------------------------------------------------------------------- coverage */

describe("SuggestionsPanel echo ping (Kiroween)", () => {
  it("pings for the newest question and again when another arrives", () => {
    const { container, rerender } = render(
      <SuggestionsPanel items={[]} labels={labels} onAction={vi.fn()} />,
    );
    expect(container.querySelector("[data-echo]")).toBeNull();
    const first = suggestion(1);
    rerender(<SuggestionsPanel items={[first]} labels={labels} onAction={vi.fn()} />);
    expect(container.querySelector("[data-echo]")?.getAttribute("data-echo")).toBe(first.id);
    const second = suggestion(2);
    rerender(<SuggestionsPanel items={[first, second]} labels={labels} onAction={vi.fn()} />);
    const pings = container.querySelectorAll("[data-echo]");
    expect(pings[pings.length - 1]?.getAttribute("data-echo")).toBe(second.id);
  });
});

describe("CoveragePanel", () => {
  it("counts covered rows, marks must-haves, and cycles a manual tick", () => {
    const onSet = vi.fn();
    render(<CoveragePanel rows={rows} onSet={onSet} reminder="Two must-haves not covered yet." />);
    expect(screen.getByText("1 of 2 covered")).toBeTruthy();
    expect(screen.getByText("Must")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Two must-haves");
    fireEvent.click(screen.getByRole("button", { name: "Touched" }));
    expect(onSet).toHaveBeenLastCalledWith(rows[0], "covered");
    // A manual row goes back to automatic.
    fireEvent.click(screen.getByRole("button", { name: /Covered · you/ }));
    expect(onSet).toHaveBeenLastCalledWith(rows[1], "auto");
  });

  it("levels read in words, not only by the bar's colour", () => {
    render(<CoveragePanel rows={rows} />);
    expect(screen.getByText("Touched")).toBeTruthy();
    expect(screen.getByText("Covered")).toBeTruthy();
  });
});

/* ------------------------------------------------------------------------------------ term */

describe("term explanations", () => {
  it("trims a selection to a term, refusing long or multi-line text", () => {
    expect(toTerm("  “idempotency”, ")).toBe("idempotency");
    expect(toTerm("C++")).toBe("C++");
    expect(toTerm("x".repeat(61))).toBeNull();
    expect(toTerm("two\nlines")).toBeNull();
  });

  it("TermField: type a term, Enter, see the one-line answer or No explanation available", async () => {
    const onExplain = vi
      .fn()
      .mockResolvedValueOnce("idempotency: running it twice has the same effect as once.")
      .mockResolvedValueOnce(null);
    render(<TermField onExplain={onExplain} />);
    fireEvent.click(screen.getByRole("button", { name: "Explain a term" }));
    const box = screen.getByRole("textbox", { name: "Term to explain" });
    fireEvent.change(box, { target: { value: "idempotency" } });
    await act(async () => {
      fireEvent.submit(box.closest("form")!);
    });
    expect(onExplain).toHaveBeenCalledWith("idempotency");
    expect(screen.getByRole("status").textContent).toBe(
      "idempotency: running it twice has the same effect as once.",
    );
    fireEvent.change(box, { target: { value: "Maya" } });
    await act(async () => {
      fireEvent.submit(box.closest("form")!);
    });
    expect(screen.getByRole("status").textContent).toBe("Maya: No explanation available");
  });

  it("TermLayer: selecting a term offers Explain, which opens the answer", async () => {
    const onExplain = vi.fn().mockResolvedValue("PgBouncer: a connection pooler for PostgreSQL.");
    render(
      <TermLayer onExplain={onExplain}>
        <p>We put PgBouncer in front of the database.</p>
      </TermLayer>,
    );
    const text = screen.getByText(/PgBouncer in front/).firstChild!;
    const range = document.createRange();
    range.setStart(text, 7);
    range.setEnd(text, 16);
    range.getBoundingClientRect = () => new DOMRect(10, 10, 60, 16);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    fireEvent.mouseUp(document);
    const button = screen.getByRole("button", { name: "Explain “PgBouncer”" });
    await act(async () => {
      fireEvent.click(button);
    });
    expect(onExplain).toHaveBeenCalledWith("PgBouncer");
    expect(screen.getByRole("dialog", { name: "Explanation of PgBouncer" }).textContent).toContain(
      "a connection pooler for PostgreSQL.",
    );
    fireEvent.keyUp(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

/* --------------------------------------------------------- no score, rating, rank or verdict */

const FORBIDDEN =
  /\b(score[ds]?|scoring|rating|rated|rank(ed|ing)?|verdict|hire|no[- ]hire|\d+\s*\/\s*10)\b/i;

describe("no score, rating, ranking or verdict (Req 18.3)", () => {
  it("renders none, even when the data carries such fields", () => {
    const loaded = {
      ...suggestion(0),
      score: 9,
      rating: "strong",
      rank: 1,
      verdict: "hire",
    } as unknown as SuggestionOut;
    const { container } = render(
      <>
        <TranscriptPanel lines={lines} />
        <SuggestionsPanel items={[loaded, suggestion(1)]} labels={labels} onAction={vi.fn()} />
        <CoveragePanel rows={rows.map((r) => ({ ...r, score: 3 }) as CoverageRowView)} />
        <PersonaCard
          name="Robin Avery"
          role="Backend Engineer"
          seniority="Mid-level"
          background="Four years building web services."
          weakSpots={["A vague answer"]}
        />
      </>,
    );
    expect(container.textContent).not.toMatch(FORBIDDEN);
    expect(container.innerHTML).not.toMatch(/data-(score|rating|rank|verdict)/i);
  });

  it("no live component declares a score, rating, ranking or verdict prop", () => {
    const dir = __dirname;
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".tsx") && !n.includes(".test."))) {
      const src = readFileSync(join(dir, f), "utf8");
      expect(src, f).not.toMatch(/\b(score|rating|ranking|rank|verdict)\??\s*:/i);
    }
  });
});

/* ------------------------------------------------------------------------------------- axe */

async function violations(node: Element) {
  // jsdom computes no colours or layout: contrast is checked on the screenshots instead.
  const res = await axe.run(node, { rules: { "color-contrast": { enabled: false } } });
  return res.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`);
}

describe("axe (WCAG 2.2 AA rules jsdom can check)", () => {
  it("three-column layout", async () => {
    const { container } = render(
      <main>
        <TermLayer onExplain={async () => null} className="grid grid-cols-3">
          <TranscriptPanel lines={lines} onEdit={vi.fn()} onSpeaker={vi.fn()} />
          <SuggestionsPanel
            items={[suggestion(0), suggestion(1)]}
            labels={labels}
            onAction={vi.fn()}
            onExplain={async () => null}
          />
          <CoveragePanel rows={rows} onSet={vi.fn()} reminder="One must-have not covered yet." />
        </TermLayer>
      </main>,
    );
    expect(await violations(container)).toEqual([]);
  });

  it("compact layout", async () => {
    const { container } = render(
      <main>
        <SuggestionsPanel
          compact
          items={[suggestion(0), suggestion(1)]}
          labels={labels}
          onAction={vi.fn()}
        />
        <CoveragePanel rows={rows} />
      </main>,
    );
    expect(await violations(container)).toEqual([]);
  });
});

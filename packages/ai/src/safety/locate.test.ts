import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { locateQuote } from "./locate";

const CV =
  "Jordan Sample\nSenior Backend Engineer\nLed the migration of the order service to PostgreSQL 16 & Kubernetes (2023).\nSkills: TypeScript, Node.js";

describe("locateQuote", () => {
  it("finds a quote ignoring case, whitespace runs, quote style and dashes", () => {
    const r = locateQuote(CV, "led the migration of the  order service");
    expect(r).toMatchObject({
      start: CV.indexOf("Led"),
      quote: "Led the migration of the order service",
    });
    expect(CV.slice(r!.start, r!.end)).toBe(r!.quote);
    expect(locateQuote("It\u2019s a well\u2013known fix", "it's a well-known fix")?.quote).toBe(
      "It\u2019s a well\u2013known fix",
    );
    expect(locateQuote(CV, "Senior Backend\nEngineer")?.quote).toBe("Senior Backend Engineer");
  });

  it("treats regex characters literally and refuses short or missing quotes", () => {
    expect(locateQuote(CV, "PostgreSQL 16 & Kubernetes (2023).")).not.toBeNull();
    expect(locateQuote(CV, "Node.*")).toBeNull();
    expect(locateQuote(CV, "Go")).toBeNull();
    expect(locateQuote(CV, "Led the migration to Nomad")).toBeNull();
  });

  it("searches from an offset", () => {
    const text = "Python. Then Python again.";
    expect(locateQuote(text, "Python", 1)?.start).toBe(13);
  });

  it("property: any slice of the source is found, and the result is an exact slice", () => {
    fc.assert(
      fc.property(fc.string({ minLength: 3, maxLength: 200 }), fc.nat(), fc.nat(), (src, a, b) => {
        const start = a % src.length;
        const end = Math.min(src.length, start + 3 + (b % 40));
        const slice = src.slice(start, end);
        const r = locateQuote(src, slice);
        if (
          slice
            .trim()
            .replace(/^["']+|["']+$/g, "")
            .trim().length < 3
        )
          return true;
        // Leading whitespace and quote marks are trimmed, so the match starts within the slice.
        return r !== null && src.slice(r.start, r.end) === r.quote && r.start < end;
      }),
      { numRuns: 500 },
    );
  });
});

describe("punctuation between words (ADR-035 follow-up)", () => {
  it("finds a quote whose commas or full stops differ, and returns the exact source slice", () => {
    const src = "Okay, gotcha. So, if it's a miscellaneous character, we ignore it.";
    const hit = locateQuote(src, "Okay gotcha so if it's a miscellaneous character");
    expect(hit?.quote).toBe("Okay, gotcha. So, if it's a miscellaneous character");
    const ar = "تمام، هو مظبوط فعلاً؟ آه، layering issue.";
    expect(locateQuote(ar, "هو مظبوط فعلاً آه layering issue")?.quote).toBe(
      "هو مظبوط فعلاً؟ آه، layering issue",
    );
  });
  it("still needs every word, in order", () => {
    expect(locateQuote("Okay, gotcha.", "Okay sure gotcha")).toBeNull();
  });
});

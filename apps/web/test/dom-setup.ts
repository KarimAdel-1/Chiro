import { afterEach } from "vitest";

/**
 * Component tests (spec 03 task 6.6) run in jsdom: a file opts in with
 * `// @vitest-environment jsdom` (the setup of Next.js's with-vitest example, our own code).
 * jsdom has no layout, and Motion asks for media queries.
 */
if (typeof window !== "undefined") {
  Element.prototype.scrollTo = function scrollTo() {};
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
  // Motion's whileInView needs it; jsdom has none (nothing is ever "in view" here).
  window.IntersectionObserver ??= class {
    readonly root = null;
    readonly rootMargin = "";
    readonly thresholds = [];
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  } as unknown as typeof IntersectionObserver;
  const { cleanup } = await import("@testing-library/react");
  afterEach(() => cleanup());
}

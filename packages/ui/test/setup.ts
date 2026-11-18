import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// jsdom has no layout: the panels scroll their lists and Motion asks for media queries.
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

afterEach(() => cleanup());

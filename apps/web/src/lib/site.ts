/** Public site configuration. Nothing secret belongs here: it ships to the browser. */
export const site = {
  name: "Kiviro",
  tagline: "The interview copilot for fair, evidence-based hiring.",
  description:
    "Kiviro prepares every interview from the CV and the role, suggests the next best question while you talk, and turns the conversation into an evidence-backed scorecard, with people making every decision.",
  /** Set NEXT_PUBLIC_CONTACT_EMAIL to show a contact address. Unset: the contact page offers sign-up instead. */
  contactEmail: process.env.NEXT_PUBLIC_CONTACT_EMAIL || null,
};

export const marketingNav = [
  { href: "/product", label: "Product" },
  { href: "/security", label: "Security" },
  { href: "/pricing", label: "Pricing" },
  { href: "/about", label: "About" },
  { href: "/contact", label: "Contact" },
] as const;

/** Only same-site relative paths are allowed as post-sign-in destinations (no open redirects). */
export function safeNextPath(next: string | null | undefined, fallback = "/app"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) {
    return fallback;
  }
  return next;
}

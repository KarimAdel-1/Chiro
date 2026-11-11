import type { IconName } from "@/components/icons";

/** Site navigation: one source for the desktop mega-menu, the mobile menu and the footer. */

export type NavItem = { href: string; title: string; description: string; icon: IconName };

export const productNav: NavItem[] = [
  {
    href: "/product/candidates",
    title: "Candidates & roles",
    description: "One pipeline for every role and client",
    icon: "candidates",
  },
  {
    href: "/product/preparation",
    title: "Interview preparation",
    description: "Briefings and question plans from the CV",
    icon: "doc",
  },
  {
    href: "/product/copilot",
    title: "Live copilot",
    description: "The next best question, while you talk",
    icon: "spark",
  },
  {
    href: "/product/desktop-app",
    title: "Desktop app",
    description: "In the room or beside any video call",
    icon: "desktop",
  },
  {
    href: "/product/ratings",
    title: "Evidence-based ratings",
    description: "Proposed with quotes, decided by people",
    icon: "scale",
  },
  {
    href: "/product/reports",
    title: "Reports & selection",
    description: "Share, compare and record decisions",
    icon: "reports",
  },
];

export const solutionsNav: NavItem[] = [
  {
    href: "/solutions/agencies",
    title: "Recruitment agencies",
    description: "Many clients, one consistent process",
    icon: "team",
  },
  {
    href: "/solutions/hr-teams",
    title: "In-house HR teams",
    description: "Structured hiring across the company",
    icon: "roles",
  },
  {
    href: "/solutions/hiring-managers",
    title: "Hiring managers",
    description: "Clear evidence for every decision",
    icon: "check",
  },
  {
    href: "/solutions/interviewers",
    title: "Interviewers",
    description: "Be present; we take the notes",
    icon: "mic",
  },
];

export const resourcesNav: NavItem[] = [
  {
    href: "/security",
    title: "Security & privacy",
    description: "How candidate data is protected",
    icon: "shield",
  },
  { href: "/faq", title: "FAQ", description: "Answers to common questions", icon: "quote" },
  { href: "/about", title: "About us", description: "Why we're building this", icon: "globe" },
  { href: "/contact", title: "Contact", description: "Talk to the team", icon: "interviews" },
];

export type TopNav =
  | {
      kind: "menu";
      label: string;
      items: NavItem[];
      feature: "product" | "solutions" | "resources";
      /** Landing page for the whole section, shown at the top of the menu. */
      overview?: { href: string; title: string; description: string };
    }
  | { kind: "link"; label: string; href: string };

export const topNav: TopNav[] = [
  {
    kind: "menu",
    label: "Product",
    items: productNav,
    feature: "product",
    overview: {
      href: "/product",
      title: "Product overview",
      description: "All six modules and how they work together",
    },
  },
  {
    kind: "menu",
    label: "Solutions",
    items: solutionsNav,
    feature: "solutions",
    overview: {
      href: "/solutions",
      title: "All solutions",
      description: "What each team gets from the same evidence",
    },
  },
  { kind: "menu", label: "Resources", items: resourcesNav, feature: "resources" },
  { kind: "link", label: "Pricing", href: "/pricing" },
];

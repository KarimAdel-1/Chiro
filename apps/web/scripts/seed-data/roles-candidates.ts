/**
 * Synthetic Northwind roles and candidates for the demo (spec 04 Req 13). Every person and
 * company here is fictional; emails use the reserved example.com domain. Profiles are marked
 * `seed`, not AI-parsed, and their facts say they were added by a person.
 */

export type SeedRole = {
  key: string;
  title: string;
  team: string;
  employmentType: string;
  seniority: string;
  locationType: string;
  salaryRange: string;
  status: "open" | "paused" | "draft";
  description: string;
  /** The first `must` are must-haves, the rest nice-to-haves. */
  requirements: string[];
  must: number;
  competencies: [name: string, weight: number][];
  hiringManager?: boolean;
};

export const SEED_ROLES: SeedRole[] = [
  {
    key: "frontend",
    title: "Senior Frontend Engineer",
    team: "Engineering",
    employmentType: "Full time",
    seniority: "Senior",
    locationType: "Hybrid",
    salaryRange: "€70k – €85k",
    status: "open",
    description:
      "Build the patient-facing web app with React and TypeScript. You own accessibility and performance for the design system and mentor two engineers.",
    requirements: [
      "React",
      "TypeScript",
      "Next.js",
      "Accessibility",
      "Testing",
      "Design systems",
      "Performance",
      "GraphQL",
      "CI/CD",
      "Mentoring",
      "English (C1)",
    ],
    must: 6,
    competencies: [
      ["React & TypeScript", 3],
      ["System design", 2],
      ["Testing", 1],
      ["Communication", 2],
      ["Ownership", 2],
    ],
    hiringManager: true,
  },
  {
    key: "backend",
    title: "Backend Engineer",
    team: "Engineering",
    employmentType: "Full time",
    seniority: "Mid-level",
    locationType: "Remote",
    salaryRange: "€60k – €75k",
    status: "open",
    description:
      "Design and run the APIs behind order processing: PostgreSQL, queues and observability, with on-call shared across the team.",
    requirements: ["Node.js", "PostgreSQL", "REST", "Queues", "Observability", "Docker"],
    must: 4,
    competencies: [
      ["APIs & data modelling", 3],
      ["PostgreSQL", 2],
      ["Reliability", 2],
      ["Communication", 1],
    ],
    hiringManager: true,
  },
  {
    key: "designer",
    title: "Product Designer",
    team: "Design",
    employmentType: "Full time",
    seniority: "Senior",
    locationType: "On-site",
    salaryRange: "€55k – €70k",
    status: "open",
    description: "Lead interaction design for the scheduling product, from research to shipped UI.",
    requirements: ["Figma", "UX research", "Prototyping", "Design systems", "Accessibility"],
    must: 3,
    competencies: [
      ["Interaction design", 3],
      ["Research", 2],
      ["Design systems", 2],
      ["Communication", 2],
    ],
  },
  {
    key: "pm",
    title: "Product Manager",
    team: "Product",
    employmentType: "Full time",
    seniority: "Mid-level",
    locationType: "Hybrid",
    salaryRange: "€65k – €80k",
    status: "open",
    description: "Own discovery and the roadmap for the B2B billing area.",
    requirements: ["Discovery", "Roadmapping", "Analytics", "B2B SaaS"],
    must: 2,
    competencies: [
      ["Discovery", 2],
      ["Prioritisation", 2],
      ["Stakeholders", 2],
      ["Communication", 2],
    ],
  },
  {
    key: "qa",
    title: "QA Automation Engineer",
    team: "Engineering",
    employmentType: "Full time",
    seniority: "Mid-level",
    locationType: "Remote",
    salaryRange: "€45k – €58k",
    status: "paused",
    description: "Grow the Playwright suite and keep CI fast and reliable.",
    requirements: ["Playwright", "CI", "API testing", "TypeScript"],
    must: 2,
    competencies: [
      ["Test automation", 3],
      ["Debugging", 2],
      ["Communication", 1],
    ],
  },
  {
    key: "data",
    title: "Data Analyst",
    team: "Data",
    employmentType: "Contract",
    seniority: "Junior",
    locationType: "Remote",
    salaryRange: "€40k – €50k",
    status: "open",
    description: "Turn product data into dashboards and answers for the growth team.",
    requirements: ["SQL", "Python", "dbt", "Dashboards"],
    must: 2,
    competencies: [
      ["SQL", 3],
      ["Statistics", 2],
      ["Storytelling", 2],
    ],
  },
  {
    key: "csm",
    title: "Customer Success Lead",
    team: "Customer",
    employmentType: "Full time",
    seniority: "Senior",
    locationType: "On-site",
    salaryRange: "€50k – €62k",
    status: "draft",
    description: "Lead onboarding and renewals for our German-speaking enterprise customers.",
    requirements: ["B2B SaaS", "Renewals", "German (C1)", "Onboarding"],
    must: 3,
    competencies: [
      ["Account management", 3],
      ["Communication", 3],
      ["Language: German (C1)", 2],
    ],
  },
];

/** Behavioural anchors for a seeded competency (synthetic but specific enough to read well). */
export function anchorsFor(name: string) {
  const n = name.toLowerCase();
  return {
    below: `Can't describe how they would approach ${n} in this role.`,
    partially_meets: `Covers the basics of ${n} but misses important trade-offs or examples.`,
    meets: `Explains ${n} clearly, with a concrete example from their own work.`,
    exceeds: `Compares approaches to ${n}, including risks and scale, backed by evidence.`,
  };
}

export type SeedCandidate = {
  fullName: string;
  email: string;
  phone: string;
  location: string;
  source: string;
  availability: string;
  roleKey: string;
  /** Stage key the application is in now. */
  stage: string;
  appliedDaysAgo: number;
  daysInStage: number;
  headline: string;
  summary: string;
  skills: string[];
  experience: { company: string; title: string; start: string; end: string; points: string[] }[];
};

export const SEED_CANDIDATES: SeedCandidate[] = [
  {
    fullName: "Maya Okafor",
    email: "maya.okafor@example.com",
    phone: "+31 6 1200 4417",
    location: "Rotterdam, NL",
    source: "Referral",
    availability: "Available in 1 month",
    roleKey: "frontend",
    stage: "assessment",
    appliedDaysAgo: 23,
    daysInStage: 4,
    headline: "Frontend Engineer at Lumen Health",
    summary:
      "Seven years building patient-facing web apps. Led the move of a large React codebase to TypeScript and owns the accessibility programme for a design system used by four teams.",
    skills: ["React", "TypeScript", "Next.js", "Accessibility", "Testing", "Design systems"],
    experience: [
      {
        company: "Lumen Health",
        title: "Frontend Engineer",
        start: "2022-03",
        end: "present",
        points: [
          "Led the TypeScript migration of a 220k-line React codebase.",
          "Owns accessibility for the shared design system (WCAG 2.2 AA).",
        ],
      },
      {
        company: "Parcelly",
        title: "Web Developer",
        start: "2019-01",
        end: "2022-02",
        points: [
          "Built the customer tracking app used by 1.2M monthly users.",
          "Introduced visual regression testing in CI.",
        ],
      },
    ],
  },
  {
    fullName: "Daniel Reyes",
    email: "daniel.reyes@example.com",
    phone: "+34 612 448 120",
    location: "Valencia, ES",
    source: "LinkedIn",
    availability: "Available in 2 months",
    roleKey: "frontend",
    stage: "interview",
    appliedDaysAgo: 20,
    daysInStage: 7,
    headline: "Senior Engineer at Brightline",
    summary:
      "Nine years across product teams; recent focus on performance budgets and GraphQL clients. Mentors three engineers.",
    skills: ["React", "GraphQL", "Performance", "Mentoring", "Node.js"],
    experience: [
      {
        company: "Brightline",
        title: "Senior Engineer",
        start: "2021-06",
        end: "present",
        points: ["Cut median page load by 38% with a performance budget in CI."],
      },
    ],
  },
  {
    fullName: "Lena Fischer",
    email: "lena.fischer@example.com",
    phone: "+49 151 2204 118",
    location: "Berlin, DE",
    source: "Careers page",
    availability: "Available in 2 weeks",
    roleKey: "designer",
    stage: "interview",
    appliedDaysAgo: 16,
    daysInStage: 5,
    headline: "Product Designer at Okto",
    summary:
      "Six years in B2B product design. Runs continuous discovery with weekly customer interviews.",
    skills: ["Figma", "UX research", "Prototyping", "Design systems", "Workshops"],
    experience: [
      {
        company: "Okto",
        title: "Product Designer",
        start: "2021-02",
        end: "present",
        points: ["Redesigned onboarding; activation up 21%."],
      },
    ],
  },
  {
    fullName: "Arjun Mehta",
    email: "arjun.mehta@example.com",
    phone: "+44 7700 900 312",
    location: "Manchester, UK",
    source: "Agency",
    availability: "Available now",
    roleKey: "backend",
    stage: "offer",
    appliedDaysAgo: 42,
    daysInStage: 2,
    headline: "Backend Engineer at Ferrous",
    summary: "Five years building payment APIs; on-call lead for a team of six.",
    skills: ["Node.js", "PostgreSQL", "Queues", "Docker", "Observability"],
    experience: [
      {
        company: "Ferrous",
        title: "Backend Engineer",
        start: "2021-08",
        end: "present",
        points: ["Designed the idempotent payments API (40M requests/day)."],
      },
    ],
  },
  {
    fullName: "Sofia Rossi",
    email: "sofia.rossi@example.com",
    phone: "+39 347 220 1984",
    location: "Milan, IT",
    source: "LinkedIn",
    availability: "Available in 1 month",
    roleKey: "pm",
    stage: "screening",
    appliedDaysAgo: 9,
    daysInStage: 3,
    headline: "Product Manager at Velo",
    summary: "Four years in B2B SaaS product management; owns pricing and packaging at Velo.",
    skills: ["Discovery", "Roadmapping", "SQL", "B2B SaaS"],
    experience: [
      {
        company: "Velo",
        title: "Product Manager",
        start: "2022-09",
        end: "present",
        points: ["Launched usage-based pricing for 900 accounts."],
      },
    ],
  },
  {
    fullName: "Kenji Watanabe",
    email: "kenji.w@example.com",
    phone: "+81 90 1234 5512",
    location: "Remote",
    source: "Careers page",
    availability: "Available in 3 weeks",
    roleKey: "qa",
    stage: "assessment",
    appliedDaysAgo: 29,
    daysInStage: 8,
    headline: "QA Engineer at Sora Apps",
    summary: "Builds end-to-end test suites; cut flaky tests from 9% to under 1%.",
    skills: ["Playwright", "TypeScript", "API testing", "CI"],
    experience: [
      {
        company: "Sora Apps",
        title: "QA Engineer",
        start: "2022-04",
        end: "present",
        points: ["Owns the Playwright suite across three apps."],
      },
    ],
  },
  {
    fullName: "Amara Diallo",
    email: "amara.diallo@example.com",
    phone: "+33 6 12 44 80 21",
    location: "Lyon, FR",
    source: "Referral",
    availability: "Available now",
    roleKey: "data",
    stage: "interview",
    appliedDaysAgo: 14,
    daysInStage: 4,
    headline: "Data Analyst at Cartwheel",
    summary: "Two years of product analytics; built the company's first dbt project.",
    skills: ["SQL", "Python", "dbt", "Looker"],
    experience: [
      {
        company: "Cartwheel",
        title: "Data Analyst",
        start: "2024-09",
        end: "present",
        points: ["Set up dbt models used by every team dashboard."],
      },
    ],
  },
  {
    fullName: "Noah Bennett",
    email: "noah.bennett@example.com",
    phone: "+353 85 120 4471",
    location: "Dublin, IE",
    source: "Careers page",
    availability: "Available in 1 month",
    roleKey: "frontend",
    stage: "screening",
    appliedDaysAgo: 7,
    daysInStage: 2,
    headline: "Frontend Developer at Quill",
    summary: "Three years building marketing sites and a component library in Storybook.",
    skills: ["React", "CSS", "Storybook"],
    experience: [
      {
        company: "Quill",
        title: "Frontend Developer",
        start: "2023-01",
        end: "present",
        points: ["Built a Storybook component library with 80 components."],
      },
    ],
  },
  {
    fullName: "Priya Nair",
    email: "priya.nair@example.com",
    phone: "+44 7700 900 881",
    location: "London, UK",
    source: "Agency",
    availability: "Available in 2 months",
    roleKey: "backend",
    stage: "interview",
    appliedDaysAgo: 18,
    daysInStage: 6,
    headline: "Senior Backend Engineer at Tandem",
    summary: "Eight years in distributed systems; currently leads the ledger team at Tandem.",
    skills: ["Go", "PostgreSQL", "Kafka", "Kubernetes"],
    experience: [
      {
        company: "Tandem",
        title: "Senior Backend Engineer",
        start: "2020-05",
        end: "present",
        points: ["Leads the ledger team (5 engineers)."],
      },
    ],
  },
  {
    fullName: "Elif Kaya",
    email: "elif.kaya@example.com",
    phone: "+90 532 410 2299",
    location: "Istanbul, TR",
    source: "Careers page",
    availability: "Available in 1 month",
    roleKey: "designer",
    stage: "applied",
    appliedDaysAgo: 2,
    daysInStage: 2,
    headline: "UX Designer at Mavi",
    summary: "Three years designing consumer mobile apps; strong visual and motion work.",
    skills: ["Figma", "Prototyping", "Illustration"],
    experience: [
      {
        company: "Mavi",
        title: "UX Designer",
        start: "2023-06",
        end: "present",
        points: ["Designed the loyalty app (rated 4.8 stars, 300k installs)."],
      },
    ],
  },
  {
    fullName: "Tom Larsen",
    email: "tom.larsen@example.com",
    phone: "+45 22 18 40 77",
    location: "Copenhagen, DK",
    source: "Referral",
    availability: "Starts Dec 1",
    roleKey: "frontend",
    stage: "hired",
    appliedDaysAgo: 62,
    daysInStage: 14,
    headline: "Engineering Lead at Fjord",
    summary: "Ten years in frontend; led a team of eight through a platform rebuild.",
    skills: ["React", "TypeScript", "Leadership", "Testing"],
    experience: [
      {
        company: "Fjord",
        title: "Engineering Lead",
        start: "2020-02",
        end: "2026-10",
        points: ["Led the platform rebuild for a team of eight."],
      },
    ],
  },
  {
    fullName: "Grace Osei",
    email: "grace.osei@example.com",
    phone: "+233 24 410 7781",
    location: "Remote",
    source: "LinkedIn",
    availability: "Available in 1 month",
    roleKey: "pm",
    stage: "applied",
    appliedDaysAgo: 3,
    daysInStage: 3,
    headline: "Product Owner at Kente Pay",
    summary: "Five years as product owner for consumer payments.",
    skills: ["Discovery", "Analytics", "Fintech"],
    experience: [
      {
        company: "Kente Pay",
        title: "Product Owner",
        start: "2021-03",
        end: "present",
        points: ["Owns the merchant onboarding funnel."],
      },
    ],
  },
  {
    fullName: "Lucas Moreau",
    email: "lucas.moreau@example.com",
    phone: "+33 6 77 21 04 90",
    location: "Nantes, FR",
    source: "Careers page",
    availability: "Available in 1 month",
    roleKey: "backend",
    stage: "not_selected",
    appliedDaysAgo: 34,
    daysInStage: 12,
    headline: "Software Engineer at Nimbus Mail",
    summary: "Four years of PHP and Node.js services; moving towards platform work.",
    skills: ["Node.js", "PHP", "MySQL"],
    experience: [
      {
        company: "Nimbus Mail",
        title: "Software Engineer",
        start: "2022-01",
        end: "present",
        points: ["Migrated the send pipeline to queues."],
      },
    ],
  },
];

/**
 * Static demo data for the /app screens while the product modules are being built.
 * Fictional people and companies only. No logic here beyond simple lookups.
 */

export type Stage = "applied" | "screening" | "interview" | "assessment" | "offer" | "hired";

export const STAGES: { id: Stage; label: string }[] = [
  { id: "applied", label: "Applied" },
  { id: "screening", label: "Screening" },
  { id: "interview", label: "Interview" },
  { id: "assessment", label: "Assessment" },
  { id: "offer", label: "Offer" },
  { id: "hired", label: "Hired" },
];

export type Level = "below" | "partially_meets" | "meets" | "exceeds" | "not_assessed";

export const LEVEL_POINTS: Record<Exclude<Level, "not_assessed">, number> = {
  below: 25,
  partially_meets: 50,
  meets: 75,
  exceeds: 100,
};

export const LEVEL_LABEL: Record<Level, string> = {
  below: "Below",
  partially_meets: "Partially meets",
  meets: "Meets",
  exceeds: "Exceeds",
  not_assessed: "Not assessed",
};

export type Role = {
  id: string;
  title: string;
  team: string;
  type: string;
  level: string;
  location: string;
  status: "open" | "paused" | "draft";
  salary: string;
  applicants: number;
  interviewing: number;
  hired: number;
  competencies: { name: string; weight: number }[];
  requirements: string[];
};

export const ROLES: Role[] = [
  {
    id: "frontend",
    title: "Senior Frontend Engineer",
    team: "Engineering",
    type: "Full time",
    level: "Senior",
    location: "Hybrid",
    status: "open",
    salary: "€70k – €85k",
    applicants: 124,
    interviewing: 18,
    hired: 1,
    competencies: [
      { name: "React & TypeScript", weight: 3 },
      { name: "System design", weight: 2 },
      { name: "Testing", weight: 1 },
      { name: "Communication", weight: 2 },
      { name: "Ownership", weight: 2 },
    ],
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
      "Remote collaboration",
    ],
  },
  {
    id: "backend",
    title: "Backend Engineer",
    team: "Engineering",
    type: "Full time",
    level: "Mid-level",
    location: "Remote",
    status: "open",
    salary: "€60k – €75k",
    applicants: 134,
    interviewing: 16,
    hired: 2,
    competencies: [
      { name: "APIs & data modelling", weight: 3 },
      { name: "PostgreSQL", weight: 2 },
      { name: "Reliability", weight: 2 },
      { name: "Communication", weight: 1 },
    ],
    requirements: ["Node.js", "PostgreSQL", "REST", "Queues", "Observability", "Docker"],
  },
  {
    id: "designer",
    title: "Product Designer",
    team: "Design",
    type: "Full time",
    level: "Senior",
    location: "On-site",
    status: "open",
    salary: "€55k – €70k",
    applicants: 54,
    interviewing: 8,
    hired: 0,
    competencies: [
      { name: "Interaction design", weight: 3 },
      { name: "Research", weight: 2 },
      { name: "Design systems", weight: 2 },
      { name: "Communication", weight: 2 },
    ],
    requirements: ["Figma", "UX research", "Prototyping", "Design systems", "Accessibility"],
  },
  {
    id: "pm",
    title: "Product Manager",
    team: "Product",
    type: "Full time",
    level: "Mid-level",
    location: "Hybrid",
    status: "open",
    salary: "€65k – €80k",
    applicants: 24,
    interviewing: 5,
    hired: 0,
    competencies: [
      { name: "Discovery", weight: 2 },
      { name: "Prioritisation", weight: 2 },
      { name: "Stakeholders", weight: 2 },
      { name: "Communication", weight: 2 },
    ],
    requirements: ["Discovery", "Roadmapping", "Analytics", "B2B SaaS"],
  },
  {
    id: "qa",
    title: "QA Automation Engineer",
    team: "Engineering",
    type: "Full time",
    level: "Mid-level",
    location: "Remote",
    status: "paused",
    salary: "€45k – €58k",
    applicants: 86,
    interviewing: 3,
    hired: 0,
    competencies: [
      { name: "Test automation", weight: 3 },
      { name: "Debugging", weight: 2 },
      { name: "Communication", weight: 1 },
    ],
    requirements: ["Playwright", "CI", "API testing", "TypeScript"],
  },
  {
    id: "data",
    title: "Data Analyst",
    team: "Data",
    type: "Contract",
    level: "Junior",
    location: "Remote",
    status: "open",
    salary: "€40k – €50k",
    applicants: 40,
    interviewing: 4,
    hired: 0,
    competencies: [
      { name: "SQL", weight: 3 },
      { name: "Statistics", weight: 2 },
      { name: "Storytelling", weight: 2 },
    ],
    requirements: ["SQL", "Python", "dbt", "Dashboards"],
  },
  {
    id: "csm",
    title: "Customer Success Lead",
    team: "Customer",
    type: "Full time",
    level: "Senior",
    location: "On-site",
    status: "draft",
    salary: "€50k – €62k",
    applicants: 0,
    interviewing: 0,
    hired: 0,
    competencies: [
      { name: "Account management", weight: 3 },
      { name: "Communication", weight: 3 },
      { name: "Language: German (C1)", weight: 2 },
    ],
    requirements: ["B2B SaaS", "Renewals", "German (C1)", "Onboarding"],
  },
];

export type Rating = { competency: string; level: Level; weight: number };

export type Candidate = {
  id: string;
  name: string;
  email: string;
  phone: string;
  headline: string;
  location: string;
  roleId: string;
  stage: Stage;
  appliedOn: string;
  stageSince: string;
  daysInStage: number;
  source: string;
  experienceYears: number;
  availability: string;
  skills: string[];
  summary: string;
  /** Requirements of the role supported by the CV (the rest are gaps to explore). */
  matched: string[];
  /** Human-confirmed ratings; the score is computed from these. */
  ratings: Rating[];
  scoreState: "confirmed" | "awaiting_review" | "not_interviewed";
  nextInterview?: string;
  experience: { company: string; title: string; period: string; points: string[] }[];
};

export const CANDIDATES: Candidate[] = [
  {
    id: "maya-okafor",
    name: "Maya Okafor",
    email: "maya.okafor@example.com",
    phone: "+31 6 1200 4417",
    headline: "Frontend Engineer at Lumen Health",
    location: "Rotterdam, NL",
    roleId: "frontend",
    stage: "assessment",
    appliedOn: "Oct 21, 2026",
    stageSince: "Nov 6",
    daysInStage: 4,
    source: "Referral",
    experienceYears: 7,
    availability: "Available in 1 month",
    skills: ["React", "TypeScript", "Next.js", "Accessibility", "Testing", "Design systems"],
    summary:
      "Seven years building patient-facing web apps. Led the move of a large React codebase to TypeScript and owns the accessibility programme for a design system used by four teams.",
    matched: [
      "React",
      "TypeScript",
      "Next.js",
      "Accessibility",
      "Testing",
      "Design systems",
      "Performance",
      "CI/CD",
      "Mentoring",
      "English (C1)",
    ],
    ratings: [
      { competency: "React & TypeScript", level: "exceeds", weight: 3 },
      { competency: "System design", level: "meets", weight: 2 },
      { competency: "Testing", level: "partially_meets", weight: 1 },
      { competency: "Communication", level: "exceeds", weight: 2 },
      { competency: "Ownership", level: "meets", weight: 2 },
    ],
    scoreState: "confirmed",
    nextInterview: "Final round · Thu, 10:30",
    experience: [
      {
        company: "Lumen Health",
        title: "Frontend Engineer",
        period: "Mar 2022 – Present · 4 yrs 8 mos",
        points: [
          "Led the TypeScript migration of a 220k-line React codebase.",
          "Owns accessibility for the shared design system (WCAG 2.2 AA).",
        ],
      },
      {
        company: "Parcelly",
        title: "Web Developer",
        period: "Jan 2019 – Feb 2022 · 3 yrs 2 mos",
        points: [
          "Built the customer tracking app used by 1.2M monthly users.",
          "Introduced visual regression testing in CI.",
        ],
      },
    ],
  },
  {
    id: "daniel-reyes",
    name: "Daniel Reyes",
    email: "daniel.reyes@example.com",
    phone: "+34 612 448 120",
    headline: "Senior Engineer at Brightline",
    location: "Valencia, ES",
    roleId: "frontend",
    stage: "interview",
    appliedOn: "Oct 24, 2026",
    stageSince: "Nov 3",
    daysInStage: 7,
    source: "LinkedIn",
    experienceYears: 9,
    availability: "Available in 2 months",
    skills: ["React", "GraphQL", "Performance", "Mentoring", "Node.js"],
    summary:
      "Nine years across product teams; recent focus on performance budgets and GraphQL clients. Mentors three engineers.",
    matched: [
      "React",
      "TypeScript",
      "GraphQL",
      "Performance",
      "Mentoring",
      "English (C1)",
      "CI/CD",
    ],
    ratings: [
      { competency: "React & TypeScript", level: "meets", weight: 3 },
      { competency: "System design", level: "exceeds", weight: 2 },
      { competency: "Testing", level: "not_assessed", weight: 1 },
      { competency: "Communication", level: "meets", weight: 2 },
      { competency: "Ownership", level: "meets", weight: 2 },
    ],
    scoreState: "awaiting_review",
    nextInterview: "Technical · Today, 14:00",
    experience: [
      {
        company: "Brightline",
        title: "Senior Engineer",
        period: "Jun 2021 – Present · 5 yrs 5 mos",
        points: ["Cut median page load by 38% with a performance budget in CI."],
      },
    ],
  },
  {
    id: "lena-fischer",
    name: "Lena Fischer",
    email: "lena.fischer@example.com",
    phone: "+49 151 2204 118",
    headline: "Product Designer at Okto",
    location: "Berlin, DE",
    roleId: "designer",
    stage: "interview",
    appliedOn: "Oct 28, 2026",
    stageSince: "Nov 5",
    daysInStage: 5,
    source: "Careers page",
    experienceYears: 6,
    availability: "Available in 2 weeks",
    skills: ["Figma", "UX research", "Prototyping", "Design systems", "Workshops"],
    summary:
      "Six years in B2B product design. Runs continuous discovery with weekly customer interviews.",
    matched: ["Figma", "UX research", "Prototyping", "Design systems"],
    ratings: [
      { competency: "Interaction design", level: "exceeds", weight: 3 },
      { competency: "Research", level: "exceeds", weight: 2 },
      { competency: "Design systems", level: "meets", weight: 2 },
      { competency: "Communication", level: "meets", weight: 2 },
    ],
    scoreState: "confirmed",
    nextInterview: "Portfolio review · Fri, 11:00",
    experience: [
      {
        company: "Okto",
        title: "Product Designer",
        period: "Feb 2021 – Present · 5 yrs 9 mos",
        points: ["Redesigned onboarding; activation up 21%."],
      },
    ],
  },
  {
    id: "arjun-mehta",
    name: "Arjun Mehta",
    email: "arjun.mehta@example.com",
    phone: "+44 7700 900 312",
    headline: "Backend Engineer at Ferrous",
    location: "Manchester, UK",
    roleId: "backend",
    stage: "offer",
    appliedOn: "Oct 2, 2026",
    stageSince: "Nov 8",
    daysInStage: 2,
    source: "Agency",
    experienceYears: 5,
    availability: "Available now",
    skills: ["Node.js", "PostgreSQL", "Queues", "Docker", "Observability"],
    summary: "Five years building payment APIs; on-call lead for a team of six.",
    matched: ["Node.js", "PostgreSQL", "REST", "Queues", "Observability", "Docker"],
    ratings: [
      { competency: "APIs & data modelling", level: "exceeds", weight: 3 },
      { competency: "PostgreSQL", level: "meets", weight: 2 },
      { competency: "Reliability", level: "exceeds", weight: 2 },
      { competency: "Communication", level: "meets", weight: 1 },
    ],
    scoreState: "confirmed",
    experience: [
      {
        company: "Ferrous",
        title: "Backend Engineer",
        period: "Aug 2021 – Present · 5 yrs 3 mos",
        points: ["Designed the idempotent payments API (40M requests/day)."],
      },
    ],
  },
  {
    id: "sofia-rossi",
    name: "Sofia Rossi",
    email: "sofia.rossi@example.com",
    phone: "+39 347 220 1984",
    headline: "Product Manager at Velo",
    location: "Milan, IT",
    roleId: "pm",
    stage: "screening",
    appliedOn: "Nov 4, 2026",
    stageSince: "Nov 7",
    daysInStage: 3,
    source: "LinkedIn",
    experienceYears: 4,
    availability: "Available in 1 month",
    skills: ["Discovery", "Roadmapping", "SQL", "B2B SaaS"],
    summary: "Four years in B2B SaaS product management; owns pricing and packaging at Velo.",
    matched: ["Discovery", "Roadmapping", "B2B SaaS"],
    ratings: [],
    scoreState: "not_interviewed",
    nextInterview: "Screening · Wed, 09:30",
    experience: [
      {
        company: "Velo",
        title: "Product Manager",
        period: "Sep 2022 – Present · 4 yrs 2 mos",
        points: ["Launched usage-based pricing for 900 accounts."],
      },
    ],
  },
  {
    id: "kenji-watanabe",
    name: "Kenji Watanabe",
    email: "kenji.w@example.com",
    phone: "+81 90 1234 5512",
    headline: "QA Engineer at Sora Apps",
    location: "Remote",
    roleId: "qa",
    stage: "assessment",
    appliedOn: "Oct 15, 2026",
    stageSince: "Nov 2",
    daysInStage: 8,
    source: "Careers page",
    experienceYears: 4,
    availability: "Available in 3 weeks",
    skills: ["Playwright", "TypeScript", "API testing", "CI"],
    summary: "Builds end-to-end test suites; cut flaky tests from 9% to under 1%.",
    matched: ["Playwright", "CI", "API testing", "TypeScript"],
    ratings: [
      { competency: "Test automation", level: "meets", weight: 3 },
      { competency: "Debugging", level: "partially_meets", weight: 2 },
      { competency: "Communication", level: "meets", weight: 1 },
    ],
    scoreState: "confirmed",
    experience: [
      {
        company: "Sora Apps",
        title: "QA Engineer",
        period: "Apr 2022 – Present · 4 yrs 7 mos",
        points: ["Owns the Playwright suite across three apps."],
      },
    ],
  },
  {
    id: "amara-diallo",
    name: "Amara Diallo",
    email: "amara.diallo@example.com",
    phone: "+33 6 12 44 80 21",
    headline: "Data Analyst at Cartwheel",
    location: "Lyon, FR",
    roleId: "data",
    stage: "interview",
    appliedOn: "Oct 30, 2026",
    stageSince: "Nov 6",
    daysInStage: 4,
    source: "Referral",
    experienceYears: 2,
    availability: "Available now",
    skills: ["SQL", "Python", "dbt", "Looker"],
    summary: "Two years of product analytics; built the company's first dbt project.",
    matched: ["SQL", "Python", "dbt", "Dashboards"],
    ratings: [
      { competency: "SQL", level: "meets", weight: 3 },
      { competency: "Statistics", level: "not_assessed", weight: 2 },
      { competency: "Storytelling", level: "not_assessed", weight: 2 },
    ],
    scoreState: "awaiting_review",
    nextInterview: "Case study · Thu, 15:00",
    experience: [
      {
        company: "Cartwheel",
        title: "Data Analyst",
        period: "Sep 2024 – Present · 2 yrs 2 mos",
        points: ["Set up dbt models used by every team dashboard."],
      },
    ],
  },
  {
    id: "noah-bennett",
    name: "Noah Bennett",
    email: "noah.bennett@example.com",
    phone: "+353 85 120 4471",
    headline: "Frontend Developer at Quill",
    location: "Dublin, IE",
    roleId: "frontend",
    stage: "screening",
    appliedOn: "Nov 6, 2026",
    stageSince: "Nov 8",
    daysInStage: 2,
    source: "Careers page",
    experienceYears: 3,
    availability: "Available in 1 month",
    skills: ["React", "CSS", "Storybook"],
    summary: "Three years building marketing sites and a component library in Storybook.",
    matched: ["React", "Design systems", "English (C1)"],
    ratings: [],
    scoreState: "not_interviewed",
    experience: [
      {
        company: "Quill",
        title: "Frontend Developer",
        period: "Jan 2023 – Present · 3 yrs 10 mos",
        points: ["Built a Storybook component library with 80 components."],
      },
    ],
  },
  {
    id: "priya-nair",
    name: "Priya Nair",
    email: "priya.nair@example.com",
    phone: "+44 7700 900 881",
    headline: "Senior Backend Engineer at Tandem",
    location: "London, UK",
    roleId: "backend",
    stage: "interview",
    appliedOn: "Oct 26, 2026",
    stageSince: "Nov 4",
    daysInStage: 6,
    source: "Agency",
    experienceYears: 8,
    availability: "Available in 2 months",
    skills: ["Go", "PostgreSQL", "Kafka", "Kubernetes"],
    summary: "Eight years in distributed systems; currently leads the ledger team at Tandem.",
    matched: ["PostgreSQL", "Queues", "Observability", "Docker", "REST"],
    ratings: [
      { competency: "APIs & data modelling", level: "meets", weight: 3 },
      { competency: "PostgreSQL", level: "exceeds", weight: 2 },
      { competency: "Reliability", level: "partially_meets", weight: 2 },
      { competency: "Communication", level: "below", weight: 1 },
    ],
    scoreState: "confirmed",
    nextInterview: "System design · Mon, 10:00",
    experience: [
      {
        company: "Tandem",
        title: "Senior Backend Engineer",
        period: "May 2020 – Present · 6 yrs 6 mos",
        points: ["Leads the ledger team (5 engineers)."],
      },
    ],
  },
  {
    id: "elif-kaya",
    name: "Elif Kaya",
    email: "elif.kaya@example.com",
    phone: "+90 532 410 2299",
    headline: "UX Designer at Mavi",
    location: "Istanbul, TR",
    roleId: "designer",
    stage: "applied",
    appliedOn: "Nov 9, 2026",
    stageSince: "Nov 9",
    daysInStage: 1,
    source: "Careers page",
    experienceYears: 3,
    availability: "Available in 1 month",
    skills: ["Figma", "Prototyping", "Illustration"],
    summary: "Three years designing consumer mobile apps; strong visual and motion work.",
    matched: ["Figma", "Prototyping"],
    ratings: [],
    scoreState: "not_interviewed",
    experience: [
      {
        company: "Mavi",
        title: "UX Designer",
        period: "Jun 2023 – Present · 3 yrs 5 mos",
        points: ["Designed the loyalty app (4.8★, 300k installs)."],
      },
    ],
  },
  {
    id: "tom-larsen",
    name: "Tom Larsen",
    email: "tom.larsen@example.com",
    phone: "+45 22 18 40 77",
    headline: "Engineering Lead at Fjord",
    location: "Copenhagen, DK",
    roleId: "frontend",
    stage: "hired",
    appliedOn: "Sep 12, 2026",
    stageSince: "Oct 30",
    daysInStage: 11,
    source: "Referral",
    experienceYears: 10,
    availability: "Starts Dec 1",
    skills: ["React", "TypeScript", "Leadership", "Testing"],
    summary: "Ten years in frontend; led a team of eight through a platform rebuild.",
    matched: [
      "React",
      "TypeScript",
      "Next.js",
      "Testing",
      "Performance",
      "Mentoring",
      "English (C1)",
      "CI/CD",
      "Design systems",
    ],
    ratings: [
      { competency: "React & TypeScript", level: "exceeds", weight: 3 },
      { competency: "System design", level: "exceeds", weight: 2 },
      { competency: "Testing", level: "meets", weight: 1 },
      { competency: "Communication", level: "meets", weight: 2 },
      { competency: "Ownership", level: "exceeds", weight: 2 },
    ],
    scoreState: "confirmed",
    experience: [
      {
        company: "Fjord",
        title: "Engineering Lead",
        period: "Feb 2020 – Oct 2026 · 6 yrs 9 mos",
        points: ["Led the platform rebuild for a team of eight."],
      },
    ],
  },
  {
    id: "grace-osei",
    name: "Grace Osei",
    email: "grace.osei@example.com",
    phone: "+233 24 410 7781",
    headline: "Product Owner at Kente Pay",
    location: "Remote",
    roleId: "pm",
    stage: "applied",
    appliedOn: "Nov 9, 2026",
    stageSince: "Nov 9",
    daysInStage: 1,
    source: "LinkedIn",
    experienceYears: 5,
    availability: "Available in 1 month",
    skills: ["Discovery", "Analytics", "Fintech"],
    summary: "Five years as product owner for consumer payments.",
    matched: ["Discovery", "Analytics"],
    ratings: [],
    scoreState: "not_interviewed",
    experience: [
      {
        company: "Kente Pay",
        title: "Product Owner",
        period: "Mar 2021 – Present · 5 yrs 8 mos",
        points: ["Owns the merchant onboarding funnel."],
      },
    ],
  },
];

export type Interview = {
  id: string;
  candidateId: string;
  roleId: string;
  kind: string;
  interviewer: string;
  /** Days from today (0 = today). */
  dayOffset: number;
  time: string;
  duration: string;
  mode: "Video call" | "In person";
  status: "scheduled" | "live" | "awaiting_review" | "completed";
  coverage?: number;
};

export const INTERVIEWS: Interview[] = [
  {
    id: "i1",
    candidateId: "sofia-rossi",
    roleId: "pm",
    kind: "Screening",
    interviewer: "You",
    dayOffset: 0,
    time: "09:30",
    duration: "30 min",
    mode: "Video call",
    status: "completed",
    coverage: 100,
  },
  {
    id: "i2",
    candidateId: "daniel-reyes",
    roleId: "frontend",
    kind: "Technical interview",
    interviewer: "You",
    dayOffset: 0,
    time: "14:00",
    duration: "60 min",
    mode: "Video call",
    status: "scheduled",
  },
  {
    id: "i3",
    candidateId: "amara-diallo",
    roleId: "data",
    kind: "Case study",
    interviewer: "Jonas Weber",
    dayOffset: 0,
    time: "16:30",
    duration: "45 min",
    mode: "In person",
    status: "scheduled",
  },
  {
    id: "i4",
    candidateId: "maya-okafor",
    roleId: "frontend",
    kind: "Final round",
    interviewer: "You",
    dayOffset: 2,
    time: "10:30",
    duration: "60 min",
    mode: "In person",
    status: "scheduled",
  },
  {
    id: "i5",
    candidateId: "lena-fischer",
    roleId: "designer",
    kind: "Portfolio review",
    interviewer: "Hana Sato",
    dayOffset: 3,
    time: "11:00",
    duration: "60 min",
    mode: "Video call",
    status: "scheduled",
  },
  {
    id: "i6",
    candidateId: "priya-nair",
    roleId: "backend",
    kind: "System design",
    interviewer: "You",
    dayOffset: -1,
    time: "10:00",
    duration: "60 min",
    mode: "Video call",
    status: "awaiting_review",
    coverage: 86,
  },
  {
    id: "i7",
    candidateId: "kenji-watanabe",
    roleId: "qa",
    kind: "Technical interview",
    interviewer: "Jonas Weber",
    dayOffset: -2,
    time: "13:00",
    duration: "45 min",
    mode: "Video call",
    status: "completed",
    coverage: 100,
  },
  {
    id: "i8",
    candidateId: "noah-bennett",
    roleId: "frontend",
    kind: "Screening",
    interviewer: "You",
    dayOffset: 1,
    time: "15:30",
    duration: "30 min",
    mode: "Video call",
    status: "scheduled",
  },
];

export type Report = {
  id: string;
  candidateId: string;
  roleId: string;
  interviewer: string;
  status: "draft" | "needs_review" | "approved";
  updated: string;
  summary: string;
};

export const REPORTS: Report[] = [
  {
    id: "r1",
    candidateId: "priya-nair",
    roleId: "backend",
    interviewer: "You",
    status: "needs_review",
    updated: "Yesterday",
    summary:
      "Strong PostgreSQL depth with quoted examples of partitioning a 2TB ledger. Reliability answers covered alerting but not incident follow-up.",
  },
  {
    id: "r2",
    candidateId: "daniel-reyes",
    roleId: "frontend",
    interviewer: "You",
    status: "draft",
    updated: "2 days ago",
    summary:
      "Clear system design reasoning with trade-offs stated. Testing was not covered; suggested for the next round.",
  },
  {
    id: "r3",
    candidateId: "maya-okafor",
    roleId: "frontend",
    interviewer: "Jonas Weber",
    status: "approved",
    updated: "Nov 6",
    summary:
      "Answers support the CV claims on the TypeScript migration and accessibility ownership. Testing approach partially met the rubric.",
  },
  {
    id: "r4",
    candidateId: "arjun-mehta",
    roleId: "backend",
    interviewer: "Hana Sato",
    status: "approved",
    updated: "Nov 4",
    summary:
      "Exceeded on API design and reliability with concrete incident examples. Communication was clear and structured.",
  },
  {
    id: "r5",
    candidateId: "kenji-watanabe",
    roleId: "qa",
    interviewer: "Jonas Weber",
    status: "approved",
    updated: "Nov 3",
    summary:
      "Meets on automation with a well-explained flaky-test strategy. Debugging walkthrough was partially complete.",
  },
  {
    id: "r6",
    candidateId: "lena-fischer",
    roleId: "designer",
    interviewer: "Hana Sato",
    status: "approved",
    updated: "Nov 2",
    summary: "Exceeded on interaction design and research, with portfolio evidence for each claim.",
  },
];

export const RECENT_CHATS = [
  "Which competencies are least covered this week?",
  "Draft a question plan for Daniel Reyes",
  "What is slowing down Backend Engineer?",
  "Average time to hire this quarter",
];

/* ---------------------------------------------------------------- lookups and score */

export const roleById = (id: string) => ROLES.find((r) => r.id === id);
export const candidateById = (id: string) => CANDIDATES.find((c) => c.id === id);

export type Score = {
  value: number | null;
  coverage: number;
  state: Candidate["scoreState"] | "insufficient";
};

/** Same formula as docs/product/agents.md §3 (display only; the real one lives in shared code). */
export function scoreOf(c: Candidate, threshold = 0.6): Score {
  if (c.ratings.length === 0) return { value: null, coverage: 0, state: c.scoreState };
  const total = c.ratings.reduce((a, r) => a + r.weight, 0);
  const assessed = c.ratings.filter((r) => r.level !== "not_assessed");
  const w = assessed.reduce((a, r) => a + r.weight, 0);
  const coverage = total ? w / total : 0;
  if (coverage < threshold) return { value: null, coverage, state: "insufficient" };
  const pts = assessed.reduce(
    (a, r) => a + r.weight * LEVEL_POINTS[r.level as Exclude<Level, "not_assessed">],
    0,
  );
  return { value: Math.round(pts / w), coverage, state: c.scoreState };
}

export const stageLabel = (s: Stage) => STAGES.find((x) => x.id === s)!.label;

/* ---------------------------------------------------------------- answer review (report screen) */

export type Verdict = "correct" | "partially_correct" | "incorrect" | "unclear" | "not_applicable";

export type AnswerReview = {
  question: string;
  quote: string;
  verdict: Verdict;
  right: string;
  missing?: string;
  at: string;
};

const BACKEND_ANSWERS: AnswerReview[] = [
  {
    question: "How would you partition a ledger table that grows by 50M rows a month?",
    quote:
      "We partitioned by month on the booking date, kept the hot partition small and detached old ones to cheaper storage after the close.",
    verdict: "correct",
    right: "Range partitioning by time, detaching closed periods, keeping the hot set small.",
    at: "12:40",
  },
  {
    question: "What happens to in-flight transactions during a failover?",
    quote:
      "The client retries… I think the idempotency key covers it, but we never tested a failover mid-commit.",
    verdict: "partially_correct",
    right: "Idempotency keys for retries.",
    missing: "Commit acknowledgement and replication lag were not discussed.",
    at: "21:05",
  },
  {
    question: "Tell me about an incident you led. What changed afterwards?",
    quote:
      "A queue backed up during month-end. I paged the team, we scaled consumers and wrote a runbook.",
    verdict: "not_applicable",
    right: "Concrete incident with actions taken.",
    missing: "No follow-up on root cause or prevention.",
    at: "34:18",
  },
  {
    question: "When would you choose a read replica over a cache?",
    quote: "Always a cache, replicas are too slow.",
    verdict: "incorrect",
    right: "—",
    missing:
      "Replicas suit consistent, query-heavy reads; caches suit hot keys. Trade-offs missing.",
    at: "41:52",
  },
];

const GENERIC_ANSWERS: AnswerReview[] = [
  {
    question: "Walk me through a project you're proud of.",
    quote: "I led the migration and set up the testing strategy with the team.",
    verdict: "not_applicable",
    right: "Clear ownership and outcome.",
    at: "06:10",
  },
  {
    question: "How do you make sure a large change is safe to ship?",
    quote: "Feature flags, a staged rollout and visual regression tests in CI.",
    verdict: "correct",
    right: "Flags, staged rollout, automated checks.",
    at: "18:32",
  },
  {
    question: "How would you test an accessibility fix?",
    quote: "I'd check it with a screen reader… and maybe a linter.",
    verdict: "partially_correct",
    right: "Manual screen-reader testing.",
    missing: "Automated checks and keyboard paths not mentioned.",
    at: "27:45",
  },
];

export const answersFor = (roleId: string) =>
  roleId === "backend" ? BACKEND_ANSWERS : GENERIC_ANSWERS;
export const reportById = (id: string) => REPORTS.find((r) => r.id === id);

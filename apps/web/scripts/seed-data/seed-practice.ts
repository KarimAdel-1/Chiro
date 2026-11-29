import { insertPersona, listPersonas, listRoles, type Scope } from "@ii/database";

/**
 * Practice personas for the demo roles (spec 06 Req 30.2, D17). Fictional people with synthetic
 * CVs in the `CandidateProfileData` shape (ProfileFact IDs) and scripted answers for when the
 * model is unavailable. Labelled "Simulated candidate" wherever they appear. Each CV states a
 * team size, so the "contradicts the CV" weak spot has something to clash with.
 */

const fact = (id: string, text: string) => ({
  id,
  text,
  source: { kind: "added" as const, by: "seed" },
});

type SeedPersona = {
  role: string;
  name: string;
  seniority: string;
  background: string;
  strengths: string[];
  gaps: string[];
  profile: Record<string, unknown>;
  scriptedAnswers: string[];
};

export const SEED_PERSONAS: SeedPersona[] = [
  {
    role: "Backend Engineer",
    name: "Sam Rivera",
    seniority: "Senior",
    background:
      "Six years on order and payment services at a mid-size online shop. Strong on PostgreSQL and queues, lighter on load testing.",
    strengths: ["PostgreSQL replication", "Queue-based retries", "Incident response"],
    gaps: ["Load testing before launches", "Mentoring"],
    profile: {
      headline: fact("f_samr0head", "Senior Backend Engineer"),
      summary: fact(
        "f_samr0summ",
        "Backend engineer focused on order and payment services and their reliability.",
      ),
      skills: ["PostgreSQL", "Node.js", "TypeScript", "RabbitMQ", "Redis", "Grafana"].map((s, i) =>
        fact(`f_samr0sk${i}0`, s),
      ),
      experience: [
        {
          id: "e_1",
          company: fact("f_samr0comp", "Northwind Shop (fictional)"),
          title: fact("f_samr0titl", "Senior Backend Engineer"),
          start: "2021-03",
          end: "present",
          points: [
            fact(
              "f_samr0pt01",
              "Moved the order service from one PostgreSQL instance to read replicas.",
            ),
            fact("f_samr0pt02", "Led a team of 5 engineers on the checkout and payment services."),
            fact(
              "f_samr0pt03",
              "Put a queue in front of the payment provider calls with idempotency keys.",
            ),
          ],
        },
        {
          id: "e_2",
          company: fact("f_samr0com2", "Fabrikam Logistics (fictional)"),
          title: fact("f_samr0tit2", "Backend Engineer"),
          start: "2018-06",
          end: "2021-02",
          points: [
            fact("f_samr0pt04", "Built the shipment tracking API used by three partner apps."),
            fact("f_samr0pt05", "Cut the API's p95 latency from 800 ms to 180 ms with caching."),
          ],
        },
      ],
      education: [
        {
          id: "ed_1",
          institution: fact("f_samr0edu1", "Lakeside Institute of Technology (fictional)"),
          qualification: fact("f_samr0edq1", "B.Sc. Computer Science"),
          start: "2014",
          end: "2018",
        },
      ],
      languages: [
        { name: "English", level: "Native" },
        { name: "Spanish", level: "Conversational" },
      ],
      certificates: [
        fact("f_samr0cer1", "AWS Certified Developer – Associate"),
        fact("f_samr0cer2", "PostgreSQL Associate Certification"),
      ],
      claims: [],
    },
    scriptedAnswers: [
      "Sure. In my current role I own the order and payment services, mostly the database and queue side.",
      "We moved the order service to read replicas last year, which took most of the reporting load off the primary.",
      "For payments we put a queue in front of the provider calls and used idempotency keys, so retries were safe.",
      "Honestly, load testing is something I'd do earlier next time. We found a pool limit in production.",
      "I like to start an incident with a clear owner and a channel, then fix first and write it up after.",
      "Good question. I'd want to know more about your traffic patterns before picking a caching approach.",
    ],
  },
  {
    role: "Backend Engineer",
    name: "Priya Nair",
    seniority: "Mid-level",
    background:
      "Three years building APIs for a logistics startup. Comfortable with Go and Kafka; newer to on-call ownership.",
    strengths: ["API design", "Event streaming"],
    gaps: ["Production incidents", "Database tuning"],
    profile: {
      headline: fact("f_priy0head", "Backend Engineer"),
      summary: fact("f_priy0summ", "API and event-streaming engineer at a logistics startup."),
      skills: ["Go", "Kafka", "PostgreSQL", "gRPC"].map((s, i) => fact(`f_priy0sk${i}0`, s)),
      experience: [
        {
          id: "e_1",
          company: fact("f_priy0comp", "Tailspin Freight (fictional)"),
          title: fact("f_priy0titl", "Backend Engineer"),
          start: "2022-01",
          end: "present",
          points: [
            fact(
              "f_priy0pt01",
              "Designed the delivery events stream on Kafka for a team of 4 engineers.",
            ),
            fact("f_priy0pt02", "Built the partner API with gRPC and REST gateways."),
            fact(
              "f_priy0pt03",
              "Reduced failed deliveries reported by partners by 15% with retry rules.",
            ),
          ],
        },
        {
          id: "e_2",
          company: fact("f_priy0com2", "Woodgrove Analytics (fictional)"),
          title: fact("f_priy0tit2", "Junior Software Engineer"),
          start: "2020-07",
          end: "2021-12",
          points: [
            fact("f_priy0pt04", "Wrote Go services that imported data from 12 client systems."),
            fact(
              "f_priy0pt05",
              "Added integration tests that caught schema changes before release.",
            ),
          ],
        },
      ],
      education: [
        {
          id: "ed_1",
          institution: fact("f_priy0edu1", "Northbridge University (fictional)"),
          qualification: fact("f_priy0edq1", "B.Eng. Software Engineering"),
          start: "2016",
          end: "2020",
        },
      ],
      languages: [
        { name: "English", level: "Fluent" },
        { name: "German", level: "Basic" },
      ],
      certificates: [fact("f_priy0cer1", "Confluent Certified Developer for Apache Kafka")],
      claims: [],
    },
    scriptedAnswers: [
      "Sure. I build APIs and event streams for deliveries at a logistics startup.",
      "Our delivery events go through Kafka; I designed the topics and the consumer groups.",
      "I haven't led an incident myself yet, to be honest, but I've been the second person on call.",
      "I'd start by looking at the slow queries and the indexes before changing the schema.",
    ],
  },
  {
    role: "Senior Frontend Engineer",
    name: "Jordan Lee",
    seniority: "Senior",
    background:
      "Seven years on consumer web apps. Deep React and TypeScript; less hands-on with accessibility audits.",
    strengths: ["React architecture", "TypeScript", "Performance"],
    gaps: ["Accessibility", "Design systems governance"],
    profile: {
      headline: fact("f_jord0head", "Senior Frontend Engineer"),
      summary: fact(
        "f_jord0summ",
        "Frontend engineer focused on React apps, performance and developer experience.",
      ),
      skills: ["React", "TypeScript", "Next.js", "CSS", "Playwright"].map((s, i) =>
        fact(`f_jord0sk${i}0`, s),
      ),
      experience: [
        {
          id: "e_1",
          company: fact("f_jord0comp", "Contoso Travel (fictional)"),
          title: fact("f_jord0titl", "Senior Frontend Engineer"),
          start: "2020-09",
          end: "present",
          points: [
            fact("f_jord0pt01", "Rebuilt the booking flow in React and cut load time by 40%."),
            fact("f_jord0pt02", "Led a team of 6 engineers on the checkout redesign."),
            fact(
              "f_jord0pt03",
              "Introduced a shared component library used by four product teams.",
            ),
          ],
        },
        {
          id: "e_2",
          company: fact("f_jord0com2", "Proseware Media (fictional)"),
          title: fact("f_jord0tit2", "Frontend Engineer"),
          start: "2017-04",
          end: "2020-08",
          points: [
            fact(
              "f_jord0pt04",
              "Moved the article pages from jQuery to React with server rendering.",
            ),
            fact("f_jord0pt05", "Set up Playwright tests for the subscription flow."),
          ],
        },
      ],
      education: [
        {
          id: "ed_1",
          institution: fact("f_jord0edu1", "Riverside College of Design and Computing (fictional)"),
          qualification: fact("f_jord0edq1", "B.Sc. Interactive Media"),
          start: "2013",
          end: "2017",
        },
      ],
      languages: [{ name: "English", level: "Native" }],
      certificates: [fact("f_jord0cer1", "Google Mobile Web Specialist")],
      claims: [],
    },
    scriptedAnswers: [
      "Sure. I work on the booking and checkout flows of a travel site, mostly React and TypeScript.",
      "We rebuilt the booking flow and cut load time by about forty percent, mostly with code splitting.",
      "Accessibility is an area I'd like to grow in; we relied on an external audit last time.",
      "I'd keep state close to where it's used and only lift it when two parts really need it.",
    ],
  },
];

/** Insert the personas for the roles that exist. Idempotent per role and name. */
export async function seedPracticePersonas(scope: Scope): Promise<number> {
  const roles = await listRoles(scope);
  let added = 0;
  for (const p of SEED_PERSONAS) {
    const role = roles.find((r) => r.title === p.role);
    if (!role) continue;
    const existing = await listPersonas(scope, role.id);
    if (existing.some((e) => e.name === p.name)) continue;
    await insertPersona(scope, {
      roleId: role.id,
      name: p.name,
      seniority: p.seniority,
      background: p.background,
      strengths: p.strengths,
      gaps: p.gaps,
      profile: p.profile,
      scriptedAnswers: p.scriptedAnswers,
      origin: "seed",
    });
    added++;
  }
  return added;
}

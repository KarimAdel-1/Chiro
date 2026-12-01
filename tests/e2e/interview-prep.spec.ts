import { makePdf, SAMPLE_CV_LINES } from "@ii/shared/testing/cv-fixtures";
import { expect, type Browser, type BrowserContext, type Page, test } from "@playwright/test";
import { signIn, signUp } from "./helpers";

/**
 * Spec 05 task 13 (Req 1.4, 1.5, 3.3, 14.6, 14.7): the interview prep journey with AI off
 * (`pnpm dev:e2e` sets AI_DISABLED=1), on a desktop and a phone.
 *
 * 1. A new owner: role with requirements and a published rubric → a candidate who applies, with
 *    a CV the worker extracts → an interviewer invited into the workspace → two interviews, one
 *    assigned to the interviewer → the prep page: template questions, a question of their own,
 *    edit, pin, delete, reorder → each question's sources → the interviewer sees only the
 *    interview they're assigned to.
 * 2. The seeded plan (`pnpm db:seed`, Northwind): gaps, claims to verify and questions with
 *    citations; a CV source opens the CV at its span; the candidate profile shows the coverage
 *    panel; the seeded hiring manager sees the interview but no plan content. With AI off, a
 *    fresh workspace can't have a parsed CV, so the CV citations come from the seed (Req 14.6);
 *    AI generation is proven by the fake-provider workflow tests.
 * 3. The same prep pages on a 390 px phone.
 *
 * Needs the web app, the worker and object storage (as the spec 04 journey) and the demo seed.
 * All people and CVs are synthetic. No paid provider is called.
 */

const PASSWORD = "prep-journey-password-2026";
const DEMO_PASSWORD = process.env.DEMO_PASSWORD || "demo-password-2026";
const run = Date.now().toString(36);
const owner = { name: "Prep Owner", email: `prep-owner-${run}@smoke.example.com` };
const interviewer = { name: "Prep Interviewer", email: `prep-iv-${run}@smoke.example.com` };
const roleTitle = `Site Reliability Engineer ${run}`;
const candidateName = "Jordan Sample";
const cvFile = `jordan-sample-cv-${run}.pdf`;

const PG_TEMPLATE =
  "This role needs “PostgreSQL in production”. Can you walk me through a specific time you did this?";
const ONCALL_TEMPLATE =
  "This role needs “Incident response on call”. Can you walk me through a specific time you did this?";
const ONCALL_EDITED =
  "Tell me about an incident you led on call. What did you do first, and what changed afterwards?";
const OWN_QUESTION = "How do you test that a database restore actually works?";

// Filled by the desktop tests, used by the phone test.
let ownerState: Awaited<ReturnType<BrowserContext["storageState"]>> | null = null;
let seedState: Awaited<ReturnType<BrowserContext["storageState"]>> | null = null;
let prepUrl = "";
let seededPrepUrl = "";

/** Question rows of the plan (every row has the collapsed key points). */
const questionRows = (page: Page) =>
  page.getByRole("listitem").filter({ hasText: "What a good answer includes" });

const sourceDrawer = (page: Page) => page.getByRole("dialog", { name: "Source" });

async function noHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

async function phone(browser: Browser, state: NonNullable<typeof ownerState>) {
  return browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    storageState: state,
  });
}

async function scheduleFromProfile(
  page: Page,
  input: { round: string; withInterviewer: boolean },
): Promise<void> {
  await page.getByRole("button", { name: "Schedule interview" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Schedule interview" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(`${candidateName} · ${roleTitle}`)).toBeVisible();
  await dialog.getByLabel("Round").selectOption({ label: input.round });
  // The scheduler is preselected; the interviewer only when asked for.
  await expect(dialog.getByRole("checkbox", { name: owner.name })).toBeChecked();
  if (input.withInterviewer) await dialog.getByRole("checkbox", { name: interviewer.name }).check();
  await dialog.getByRole("button", { name: "Schedule", exact: true }).click();
  await expect(dialog).toBeHidden();
}

test.describe.serial("interview prep journey", () => {
  test("desktop: schedule, build the plan by hand, sources, the interviewer's view", async ({
    page,
    browser,
  }) => {
    // Owner signs up and creates a workspace.
    await page.goto("/sign-up");
    await signUp(
      page,
      { name: owner.name, email: owner.email, password: PASSWORD },
      { leavesUrl: /\/app$/ },
    );
    await page.getByLabel("Workspace name").fill(`Prep ${run}`);
    await page.getByRole("button", { name: "Create workspace" }).click();
    await page.waitForURL(/\/app\/[a-z0-9-]+$/);
    const slug = new URL(page.url()).pathname.split("/")[2]!;

    // Invite an interviewer, who signs up, confirms the email and joins (as in smoke.spec.ts).
    await page.goto(`/app/${slug}/settings/members`);
    await page.getByLabel("Email", { exact: true }).fill(interviewer.email);
    await page.getByLabel("Role", { exact: true }).selectOption("interviewer");
    await page.getByRole("button", { name: "Send invite" }).click();
    const linkBox = page.getByLabel("Invitation link");
    await expect(linkBox).toBeVisible();
    const inviteUrl = new URL(await linkBox.inputValue());
    const ivCtx = await browser.newContext();
    const iv = await ivCtx.newPage();
    await iv.goto(inviteUrl.pathname);
    await iv.getByRole("link", { name: "Create an account" }).click();
    await signUp(
      iv,
      { name: interviewer.name, email: interviewer.email, password: PASSWORD },
      { leavesUrl: /\/invite\// },
    );
    await iv.goto("/dev/outbox");
    const message = iv
      .locator("li", { hasText: `To ${interviewer.email}` })
      .filter({ hasText: "Confirm your email" });
    await expect(message.first()).toBeVisible();
    await message.first().getByRole("link").first().click();
    await iv.waitForURL(/\/verified/);
    await iv.getByRole("link", { name: "Continue" }).click();
    await iv.waitForURL(/\/invite\//);
    await iv.getByRole("button", { name: "Accept invitation" }).click();
    await iv.waitForURL(new RegExp(`/app/${slug}`));

    // Role with two must-haves and a nice-to-have, and a published rubric.
    await page.goto(`/app/${slug}/roles`);
    await page.getByRole("button", { name: "New role" }).click();
    const roleDialog = page.getByRole("dialog", { name: "New role" });
    await roleDialog.getByLabel("Job title").fill(roleTitle);
    // D38: the essentials come first; seniority and status sit under "More details".
    await roleDialog.locator("summary", { hasText: "More details" }).click();
    await roleDialog.getByLabel("Seniority").fill("Senior");
    await roleDialog.getByLabel("Status").selectOption({ label: "Active" });
    await roleDialog
      .getByLabel("Job description")
      .fill("Keep our PostgreSQL platform reliable and lead incident response on call.");
    await roleDialog.getByRole("button", { name: "Create role" }).click();
    await page.waitForURL(/\/roles\/[0-9a-f-]{36}$/);
    await page.getByRole("button", { name: "Add requirement" }).click();
    await page.getByLabel("Requirement 1", { exact: true }).fill("PostgreSQL in production");
    await page.getByRole("button", { name: "Add requirement" }).click();
    await page.getByLabel("Requirement 2", { exact: true }).fill("Incident response on call");
    await page.getByRole("button", { name: "Add requirement" }).click();
    await page.getByLabel("Requirement 3", { exact: true }).fill("Kubernetes operations");
    await page.getByRole("button", { name: "Priority: must-have. Switch" }).nth(2).click();
    await page.getByRole("button", { name: "Save requirements" }).click();
    await expect(page.getByText("2 must-have · 1 nice-to-have")).toBeVisible();

    await page
      .getByRole("navigation", { name: "Role sections" })
      .getByRole("link", { name: "Rubric" })
      .click();
    await page.getByRole("button", { name: "Start a rubric" }).click();
    await page.getByRole("button", { name: "Add competency" }).click();
    await page.getByLabel("Competency name").fill("Database operations");
    await page.getByLabel("Below", { exact: true }).fill("Can't describe backups or replication.");
    await page
      .getByLabel("Partially meets", { exact: true })
      .fill("Knows backups and replication but not how to test a restore.");
    await page
      .getByLabel("Meets", { exact: true })
      .fill("Explains backups, replication and a tested restore from their own work.");
    await page
      .getByLabel("Exceeds", { exact: true })
      .fill("Compares recovery approaches with their costs and risks, with evidence.");
    await page.getByRole("button", { name: "Save draft" }).click();
    const publish = page.getByRole("button", { name: "Publish", exact: true });
    await expect(publish).toBeEnabled();
    await publish.click();
    await expect(page.getByText("Published", { exact: true })).toBeVisible();

    // Candidate who applies, with a CV the worker extracts.
    await page.goto(`/app/${slug}/candidates`);
    await page.getByRole("button", { name: "Add candidate" }).click();
    const addDialog = page.getByRole("dialog", { name: "Add candidate" });
    await addDialog.getByLabel("Full name").fill(candidateName);
    await addDialog.getByLabel("Email").fill(`jordan-prep-${run}@candidate.example.com`);
    await addDialog.getByLabel("Apply to role").selectOption({ label: roleTitle });
    await addDialog.getByRole("button", { name: "Add candidate" }).click();
    await page.waitForURL(/\/candidates\/[0-9a-f-]{36}$/);
    await page.getByLabel("Choose a CV file").setInputFiles({
      name: cvFile,
      mimeType: "application/pdf",
      buffer: Buffer.from(makePdf([...SAMPLE_CV_LINES])),
    });
    await expect(page.getByText("Text extracted")).toBeVisible({ timeout: 90_000 });

    // Two interviews: a technical round with the interviewer, a screening without.
    await scheduleFromProfile(page, { round: "Technical", withInterviewer: true });
    await scheduleFromProfile(page, { round: "Screening", withInterviewer: false });
    const technical = page.getByRole("link", { name: new RegExp(`^Technical · ${roleTitle}`) });
    const screening = page.getByRole("link", { name: new RegExp(`^Screening · ${roleTitle}`) });
    await expect(technical).toBeVisible();
    await expect(screening).toBeVisible();
    await expect(technical).toContainText(interviewer.name);
    await expect(screening).not.toContainText(interviewer.name);
    const screeningUrl = (await screening.getAttribute("href"))!;
    // Scheduling never moves the stage (Req 15.1).
    await expect(page.getByText(`${roleTitle}: Applied → `)).toHaveCount(0);

    // Both are on the owner's board.
    await page.goto(`/app/${slug}/interviews`);
    const boardRow = (p: Page, round: string) =>
      p.getByRole("link", { name: new RegExp(`${candidateName}.*${round} · `) });
    await expect(boardRow(page, "Technical")).toBeVisible();
    await expect(boardRow(page, "Screening")).toBeVisible();

    // The prep page of the technical round: nothing yet, AI is off.
    await boardRow(page, "Technical").click();
    await page.waitForURL(/\/interviews\/[0-9a-f-]{36}$/);
    prepUrl = new URL(page.url()).pathname;
    await expect(
      page.getByRole("heading", { level: 1, name: `Technical with ${candidateName}` }),
    ).toBeVisible();
    await expect(page.getByText("AI is not configured")).toBeVisible();
    await expect(page.getByText("No questions yet.")).toBeVisible();
    // The session runs in the desktop app, which this link opens (it records without AI too).
    await expect(page.getByRole("link", { name: "Start in Chiro" })).toBeVisible();

    // Template questions: one per uncovered must-have, in fixed wording.
    await page.getByRole("button", { name: "Add template questions" }).click();
    await expect(questionRows(page)).toHaveCount(2);
    await expect(page.getByText(PG_TEMPLATE)).toBeVisible();
    await expect(page.getByText(ONCALL_TEMPLATE)).toBeVisible();
    await expect(questionRows(page).first().getByText("Template", { exact: true })).toBeVisible();
    await expect(
      page.getByText("Must-have requirement; the CV hasn't been compared with it yet.").first(),
    ).toBeVisible();

    // A question of their own, about the rubric competency.
    await page.getByLabel("Question", { exact: true }).fill(OWN_QUESTION);
    await page.getByLabel("About").selectOption({ label: "Rubric: Database operations" });
    await page.getByLabel("Kind", { exact: true }).selectOption("technical");
    await page.getByRole("button", { name: "Add question" }).click();
    await expect(questionRows(page)).toHaveCount(3);
    const own = questionRows(page).filter({ hasText: OWN_QUESTION });
    await expect(own.getByText("Human", { exact: true })).toBeVisible();
    await expect(own.getByRole("button", { name: "Rubric: Database operations" })).toBeVisible();

    // Edit the on-call template; the original wording is gone and it's labelled "Edited".
    await questionRows(page)
      .filter({ hasText: ONCALL_TEMPLATE })
      .getByRole("button", { name: "Edit" })
      .click();
    const editing = page
      .getByRole("listitem")
      .filter({ has: page.getByRole("button", { name: "Save", exact: true }) });
    await editing.getByLabel("Question", { exact: true }).fill(ONCALL_EDITED);
    await editing.getByRole("button", { name: "Save", exact: true }).click();
    const edited = questionRows(page).filter({ hasText: ONCALL_EDITED });
    await expect(edited.getByText("Edited", { exact: true })).toBeVisible();
    await expect(page.getByText(ONCALL_TEMPLATE)).toHaveCount(0);

    // Pin the PostgreSQL template.
    const pg = questionRows(page).filter({ hasText: PG_TEMPLATE });
    await pg.getByRole("button", { name: "Pin", exact: true }).click();
    await expect(pg.getByText("Pinned", { exact: true })).toBeVisible();
    await expect(pg.getByRole("button", { name: "Unpin" })).toHaveAttribute("aria-pressed", "true");

    // Delete their own question.
    await own.getByRole("button", { name: "Delete" }).click();
    await expect(questionRows(page)).toHaveCount(2);
    await expect(page.getByText(OWN_QUESTION)).toHaveCount(0);

    // Reorder: the PostgreSQL question moves below the on-call one.
    await expect(questionRows(page).first()).toContainText(PG_TEMPLATE);
    await pg.getByRole("button", { name: "Move down" }).click();
    await expect(questionRows(page).first()).toContainText(ONCALL_EDITED);
    await expect(questionRows(page).nth(1)).toContainText(PG_TEMPLATE);

    // Every question cites its source; a chip opens it in the drawer.
    await expect(
      pg.getByRole("button", { name: "Requirement: PostgreSQL in production" }),
    ).toBeVisible();
    await expect(
      edited.getByRole("button", { name: "Requirement: Incident response on call" }),
    ).toBeVisible();
    await pg.getByRole("button", { name: "Requirement: PostgreSQL in production" }).click();
    const drawer = sourceDrawer(page);
    await expect(drawer.getByRole("heading", { name: "Requirement" })).toBeVisible();
    await expect(drawer.getByText("PostgreSQL in production")).toBeVisible();
    await expect(drawer.getByText("Must-have")).toBeVisible();
    await drawer.getByRole("button", { name: "Close" }).click();
    await expect(drawer).toBeHidden();

    // Everything survives a reload (stored, not client state).
    await page.reload();
    await expect(questionRows(page).first()).toContainText(ONCALL_EDITED);
    await expect(questionRows(page).nth(1).getByText("Pinned", { exact: true })).toBeVisible();

    // The interviewer sees only the interview they're assigned to.
    await iv.goto(`/app/${slug}/interviews`);
    await expect(boardRow(iv, "Technical")).toBeVisible();
    await expect(boardRow(iv, "Screening")).toHaveCount(0);
    await iv.goto(prepUrl);
    await expect(
      iv.getByRole("heading", { level: 1, name: `Technical with ${candidateName}` }),
    ).toBeVisible();
    await expect(iv.getByText(ONCALL_EDITED)).toBeVisible();
    // No way into the Candidates screen from here (D9).
    await expect(iv.getByRole("heading", { level: 1 }).getByRole("link")).toHaveCount(0);
    await iv.goto(screeningUrl);
    await expect(
      iv.getByRole("heading", { name: "This page vanished into the fog" }),
    ).toBeVisible();
    await ivCtx.close();

    ownerState = await page.context().storageState();
  });

  test("desktop: the seeded plan shows gaps, claims and cited questions; hiring managers see no plan", async ({
    page,
    browser,
  }) => {
    await signIn(page, { email: "owner@northwind.example.com", password: DEMO_PASSWORD });

    // Find the seeded technical interview (its date depends on when the seed ran).
    const me = (await (await page.request.get("/api/v1/me")).json()) as {
      workspaces: { workspaceId: string; slug: string }[];
    };
    const ws = me.workspaces.find((w) => w.slug === "northwind");
    expect(ws, "run `pnpm db:seed` first: the Northwind demo workspace is missing").toBeTruthy();
    const list = (await (
      await page.request.get(`/api/v1/workspaces/${ws!.workspaceId}/interviews`)
    ).json()) as {
      items: { id: string; candidateName: string; roundType: string; status: string }[];
    };
    // The upcoming one (the workspace also has finished sample interviews with AI reports).
    const seeded = list.items.find(
      (i) =>
        i.candidateName === "Maya Okafor" &&
        i.roundType === "technical" &&
        i.status === "scheduled",
    );
    expect(seeded, "run `pnpm db:seed` first: the seeded interview is missing").toBeTruthy();
    seededPrepUrl = `/app/northwind/interviews/${seeded!.id}`;

    await page.goto(seededPrepUrl);
    await expect(
      page.getByRole("heading", { level: 1, name: "Technical with Maya Okafor" }),
    ).toBeVisible();
    // Seeded content is labelled as such, never as an AI draft (Req 7.2).
    await expect(questionRows(page)).toHaveCount(8);
    await expect(questionRows(page).getByText("Seeded", { exact: true })).toHaveCount(8);
    await expect(page.getByText("AI draft", { exact: true })).toHaveCount(0);

    // Exit gate: gaps, claims to verify and questions with citations.
    await expect(page.getByRole("button", { name: "Next.js · must-have" })).toBeVisible();
    await expect(page.getByRole("button", { name: "GraphQL", exact: true })).toBeVisible();
    await expect(
      page.getByText("“Led the TypeScript migration of a 220k-line React codebase.”"),
    ).toBeVisible();
    await expect(page.getByText("Strong evidence").first()).toBeVisible();
    await expect(page.getByText("No evidence in the CV").first()).toBeVisible();
    for (const row of await questionRows(page).all()) {
      await expect(
        row.getByRole("button", { name: /^(CV|Requirement|Rubric): / }).first(),
      ).toBeVisible();
    }

    // A CV source opens the CV text with the cited span marked.
    const first = questionRows(page).first();
    await first.getByRole("button", { name: /^CV: “Led the TypeScript migration/ }).click();
    const drawer = sourceDrawer(page);
    await expect(drawer.getByRole("heading", { name: "From the CV" })).toBeVisible();
    await expect(drawer.locator("mark")).toHaveText(
      "Led the TypeScript migration of a 220k-line React codebase.",
    );
    await expect(drawer.getByText("Parcelly - Web Developer, 2019 - 2022")).toBeVisible();
    await drawer.getByRole("button", { name: "Close" }).click();
    await expect(drawer).toBeHidden();

    // The key points are there, collapsed.
    await first.getByText("What a good answer includes").click();
    await expect(
      first.getByText("Migrated step by step, module by module, rather than in one big change"),
    ).toBeVisible();

    // The candidate profile shows the coverage panel from the same plan.
    await page
      .getByRole("heading", { level: 1 })
      .getByRole("link", { name: "Maya Okafor" })
      .click();
    await page.waitForURL(/\/candidates\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { name: "CV vs requirements" })).toBeVisible();
    await expect(page.getByText("Strong evidence").first()).toBeVisible();
    await expect(
      page.getByText("CV: “Owns accessibility for the shared design system").first(),
    ).toBeVisible();
    seedState = await page.context().storageState();

    // The seeded hiring manager sees when the interview is, but no plan content (D3).
    const hmCtx = await browser.newContext();
    const hm = await hmCtx.newPage();
    await signIn(hm, { email: "hiring-manager@northwind.example.com", password: DEMO_PASSWORD });
    await hm.goto(seededPrepUrl);
    await expect(
      hm.getByRole("heading", { level: 1, name: "Technical with Maya Okafor" }),
    ).toBeVisible();
    await expect(hm.getByText("The plan is for interviewers.")).toBeVisible();
    await expect(hm.getByText("Claims to verify")).toHaveCount(0);
    await expect(hm.getByText("What a good answer includes")).toHaveCount(0);
    await expect(hm.getByText("Walk me through the TypeScript migration")).toHaveCount(0);
    await hmCtx.close();
  });

  test("phone (390 px): the prep pages read well, sources open, a question moves", async ({
    browser,
  }) => {
    test.skip(!ownerState || !seedState, "needs the desktop journeys");

    const ownCtx = await phone(browser, ownerState!);
    const page = await ownCtx.newPage();
    await page.goto(prepUrl);
    await expect(
      page.getByRole("heading", { level: 1, name: `Technical with ${candidateName}` }),
    ).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Workspace" })).toBeVisible();
    await expect(questionRows(page)).toHaveCount(2);
    await noHorizontalOverflow(page);
    const pg = questionRows(page).filter({ hasText: PG_TEMPLATE });
    await pg.getByRole("button", { name: "Move up" }).click();
    await expect(questionRows(page).first()).toContainText(PG_TEMPLATE);
    await pg.getByRole("button", { name: "Requirement: PostgreSQL in production" }).click();
    await expect(sourceDrawer(page).getByText("Must-have")).toBeVisible();
    await noHorizontalOverflow(page);
    await sourceDrawer(page).getByRole("button", { name: "Close" }).click();
    await ownCtx.close();

    const seedCtx = await phone(browser, seedState!);
    const seeded = await seedCtx.newPage();
    await seeded.goto(seededPrepUrl);
    await expect(
      seeded.getByRole("heading", { level: 1, name: "Technical with Maya Okafor" }),
    ).toBeVisible();
    await expect(seeded.getByRole("button", { name: "Next.js · must-have" })).toBeVisible();
    await noHorizontalOverflow(seeded);
    await questionRows(seeded)
      .first()
      .getByRole("button", { name: /^CV: “Led the TypeScript migration/ })
      .click();
    await expect(sourceDrawer(seeded).locator("mark")).toHaveText(
      "Led the TypeScript migration of a 220k-line React codebase.",
    );
    await noHorizontalOverflow(seeded);
    await seedCtx.close();
  });
});

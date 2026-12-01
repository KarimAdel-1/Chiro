import { makePdf, SAMPLE_CV_LINES } from "@ii/shared/testing/cv-fixtures";
import { expect, type Page, test } from "@playwright/test";
import { signUp } from "./helpers";

/**
 * Spec 04 task 13.1 (Req 14.4–14.5): the roles and candidates journey through the real UI, on a
 * desktop and a phone. Create a role → requirements → rubric (save, publish) → add a candidate
 * who applies to it → upload a CV → the worker extracts its text → move stage → the timeline
 * shows it. Then the same profile on a 390 px phone: read it, move the stage again.
 *
 * Needs the web app AND the worker (`pnpm dev:e2e`, which also sets AI_DISABLED=1), plus object
 * storage with its bucket (`pnpm storage:local`, `pnpm storage:init`). The CV is the synthetic
 * fixture from @ii/shared (fictional person); no paid provider is called.
 */

const PASSWORD = "journey-test-password-2026";
const run = Date.now().toString(36);
const owner = { name: "Journey Owner", email: `journey-${run}@smoke.example.com` };
const roleTitle = `Platform Engineer ${run}`;
const candidateName = "Jordan Sample";
const cvFile = `jordan-sample-cv-${run}.pdf`;

// Filled by the desktop test, used by the phone test.
let candidateUrl = "";
let roleUrl = "";

/** The candidate's Activity timeline (the list that starts with "Candidate added"). */
const activity = (page: Page) => page.locator("ol").filter({ hasText: "Candidate added" });

async function moveStage(page: Page, to: string, note: string): Promise<void> {
  await page.getByRole("button", { name: "Move stage" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Move stage" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("radio", { name: to }).check();
  await dialog.getByLabel("Note (optional)").fill(note);
  await dialog.getByRole("button", { name: "Move", exact: true }).click();
  await expect(dialog).toBeHidden();
}

test.describe.serial("roles and candidates journey", () => {
  test("desktop: role, requirements, rubric, candidate with a CV, stage move, timeline", async ({
    page,
  }) => {
    // Owner signs up and creates a workspace.
    await page.goto("/sign-up");
    await signUp(
      page,
      { name: owner.name, email: owner.email, password: PASSWORD },
      { leavesUrl: /\/app$/ },
    );
    await page.getByLabel("Workspace name").fill(`Journey ${run}`);
    await page.getByRole("button", { name: "Create workspace" }).click();
    await page.waitForURL(/\/app\/[a-z0-9-]+$/);
    const slug = new URL(page.url()).pathname.split("/")[2]!;

    // Role.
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
      .fill("Run and grow our PostgreSQL and Kubernetes platform for product teams.");
    await roleDialog.getByRole("button", { name: "Create role" }).click();
    await page.waitForURL(/\/roles\/[0-9a-f-]{36}$/);
    roleUrl = new URL(page.url()).pathname;
    await expect(page.getByRole("heading", { level: 1, name: roleTitle })).toBeVisible();

    // Requirements: one must-have, one switched to nice-to-have.
    await page.getByRole("button", { name: "Add requirement" }).click();
    await page.getByLabel("Requirement 1", { exact: true }).fill("PostgreSQL in production");
    await page.getByRole("button", { name: "Add requirement" }).click();
    await page.getByLabel("Requirement 2", { exact: true }).fill("Kubernetes operations");
    await page.getByRole("button", { name: "Priority: must-have. Switch" }).nth(1).click();
    await page.getByRole("button", { name: "Save requirements" }).click();
    await expect(page.getByText("1 must-have · 1 nice-to-have")).toBeVisible();

    // Rubric: start, add a competency, save, publish.
    await page
      .getByRole("navigation", { name: "Role sections" })
      .getByRole("link", { name: "Rubric" })
      .click();
    await page.getByRole("button", { name: "Start a rubric" }).click();
    await expect(page.getByText("Rubric · version 1")).toBeVisible();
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
    await expect(page.getByRole("button", { name: "New version" })).toBeVisible();

    // Candidate who applies to the role.
    await page.goto(`/app/${slug}/candidates`);
    await page.getByRole("button", { name: "Add candidate" }).click();
    const addDialog = page.getByRole("dialog", { name: "Add candidate" });
    await addDialog.getByLabel("Full name").fill(candidateName);
    await addDialog.getByLabel("Email").fill(`jordan-${run}@candidate.example.com`);
    await addDialog.getByLabel("Apply to role").selectOption({ label: roleTitle });
    await addDialog.getByRole("button", { name: "Add candidate" }).click();
    await page.waitForURL(/\/candidates\/[0-9a-f-]{36}$/);
    candidateUrl = new URL(page.url()).pathname;
    await expect(page.getByRole("heading", { level: 1, name: candidateName })).toBeVisible();

    // CV upload; the worker extracts the text and the panel refreshes itself.
    await page.getByLabel("Choose a CV file").setInputFiles({
      name: cvFile,
      mimeType: "application/pdf",
      buffer: Buffer.from(makePdf([...SAMPLE_CV_LINES])),
    });
    await expect(page.getByText(cvFile, { exact: true })).toBeVisible();
    await expect(page.getByText("Text extracted")).toBeVisible({ timeout: 90_000 });

    // Stage move with a note; the timeline shows the move, the note and the CV upload.
    await moveStage(page, "Screening", "Strong PostgreSQL background on the CV.");
    const timeline = activity(page);
    await expect(timeline.getByText(`${roleTitle}: Applied → Screening`)).toBeVisible();
    await expect(timeline.getByText("Strong PostgreSQL background on the CV.")).toBeVisible();
    await expect(timeline.getByText(`CV uploaded · ${cvFile}`)).toBeVisible();
    await expect(timeline.getByText(`Applied to ${roleTitle} · Applied`)).toBeVisible();
  });

  test("phone (390 px): the profile reads well and the stage can be moved", async ({ browser }) => {
    test.skip(!candidateUrl, "needs the desktop journey");
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const page = await ctx.newPage();
    await page.goto("/sign-in");
    await page.getByLabel("Work email").fill(owner.email);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(/\/app(\/|$)/);

    // The phone tab bar replaces the top navigation.
    await page.goto(candidateUrl);
    await expect(page.getByRole("heading", { level: 1, name: candidateName })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Workspace" })).toBeVisible();
    await expect(page.getByText("Text extracted")).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    // The dialog opens as a bottom sheet above the tab bar; the move reaches the timeline.
    await moveStage(page, "Interview", "Moved from a phone.");
    const timeline = activity(page);
    await timeline.getByText(`${roleTitle}: Screening → Interview`).scrollIntoViewIfNeeded();
    await expect(timeline.getByText(`${roleTitle}: Screening → Interview`)).toBeVisible();
    await expect(timeline.getByText(`${roleTitle}: Applied → Screening`)).toBeVisible();

    // The published rubric on a phone.
    await page.goto(`${roleUrl}?tab=rubric`);
    await expect(page.getByText("Published", { exact: true })).toBeVisible();
    await expect(page.getByText("Database operations")).toBeVisible();
    await ctx.close();
  });
});

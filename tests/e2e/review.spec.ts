import { expect, test, type Page } from "@playwright/test";

/**
 * Spec 03 task 8.1 @fake: the post-interview review of the seeded finished interview, with fake
 * AI on the web app and the worker (`pnpm dev:e2e:fake`). Signs in as the demo owner, opens the
 * interview's review (running the analysis if needed, or re-running it when an earlier run left
 * it approved), changes one proposed rating with a reason, opens the others and accepts them,
 * approves the report and finds the interview under Completed. The hiring manager's read-only
 * view is covered by the web integration tests (the seeded manager isn't on this role).
 */

const EMAIL = process.env.DEMO_EMAIL ?? "owner@northwind.example.com";
const PASSWORD = process.env.DEMO_PASSWORD ?? "demo-password-2026";

async function openFinishedInterview(page: Page): Promise<string> {
  await page.goto("/app/northwind/interviews");
  await page.getByRole("button", { name: /Awaiting review/ }).waitFor({ timeout: 120_000 });
  for (const tab of [/Awaiting review/, /Completed/]) {
    await page.getByRole("button", { name: tab }).click();
    // The seeded finished interview is the Screening round (other finished rounds may come from
    // desktop E2E runs).
    const open = page
      .getByRole("listitem")
      .filter({ hasText: "Screening" })
      .getByRole("link", { name: /^(Review|Report)$/ })
      .first();
    const shown = await open
      .waitFor({ state: "visible", timeout: 15_000 })
      .then(() => true)
      .catch(() => false);
    if (shown) {
      await open.click();
      await page.waitForURL(/interviews\/[0-9a-f-]{36}\/review$/, { timeout: 120_000 });
      return page.url().replace(/\/review$/, "");
    }
  }
  throw new Error("The seeded finished interview isn't on the board (run pnpm db:seed).");
}

test("@fake review: change a rating with a reason, accept the rest, approve, Completed", async ({
  page,
}) => {
  test.setTimeout(600_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));

  await page.goto("/sign-in");
  await page.fill('input[name="email"]', EMAIL);
  await page.fill('input[name="password"]', PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/app/, { timeout: 120_000 });

  const interview = await openFinishedInterview(page);
  await page.goto(`${interview}/review`);
  const answers = page.getByRole("heading", { name: "Answer review" });
  const run = page.getByRole("button", { name: /^(Run analysis|Try again)$/ });
  await expect(answers.or(run).or(page.getByText("Analysing the interview")).first()).toBeVisible({
    timeout: 120_000,
  });
  if (await run.isVisible().catch(() => false)) await run.click();
  await expect(answers).toBeVisible({ timeout: 180_000 });

  // A review approved by an earlier run: re-run it, discarding that review (D1).
  if (
    await page
      .getByText("Approved", { exact: true })
      .first()
      .isVisible()
      .catch(() => false)
  ) {
    await page.getByRole("button", { name: "Re-run analysis" }).click();
    await page.getByRole("button", { name: "Discard my review and re-run" }).click();
    await expect(page.getByText(/A new analysis is running|Analysing the interview/)).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText("Approved", { exact: true })).toHaveCount(0, { timeout: 180_000 });
    await expect(answers).toBeVisible({ timeout: 180_000 });
  }

  const ratings = page.locator("section", {
    has: page.getByRole("heading", { name: "Competency ratings" }),
  });
  const groups = ratings.getByRole("radiogroup");
  const n = await groups.count();
  expect(n).toBeGreaterThan(0);

  // The fake never proposes Below: choosing it is a change, which needs a reason (FR-604).
  await groups.first().getByRole("radio", { name: "Below" }).click();
  await ratings.getByLabel(/^Why Below instead of/).fill("Couldn't explain the query plan step.");
  await ratings.getByRole("button", { name: "Confirm Below" }).click();
  await expect(page.getByText(`1 of ${n} ratings confirmed`).first()).toBeVisible({
    timeout: 30_000,
  });

  // Accept all only after every rating was opened (FR-611).
  const closed = ratings.locator('button[aria-expanded="false"]');
  while ((await closed.count()) > 0) await closed.first().click();
  const acceptAll = ratings.getByRole("button", { name: "Accept all proposals" });
  if (n > 1) {
    await expect(acceptAll).toBeEnabled({ timeout: 30_000 });
    await acceptAll.click();
  }
  await expect(page.getByText(`${n} of ${n} ratings confirmed`).first()).toBeVisible({
    timeout: 30_000,
  });

  await page.getByRole("button", { name: "Approve report" }).click();
  await expect(page.getByText("Approved", { exact: true }).first()).toBeVisible({
    timeout: 30_000,
  });

  // The board moves the interview to Completed.
  await page.goto("/app/northwind/interviews");
  await page.getByRole("button", { name: /Completed/ }).click();
  await expect(page.getByRole("link", { name: "Report", exact: true }).first()).toBeVisible({
    timeout: 30_000,
  });
  expect(errors).toEqual([]);
});

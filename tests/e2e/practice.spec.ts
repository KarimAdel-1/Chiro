import { expect, test } from "@playwright/test";

/**
 * Spec 06 task 31.2 @fake — the judges' path, with fake AI on the web app and the realtime
 * service (`pnpm dev:e2e:fake`; CI job "e2e-fake"). Signs in as the seeded demo owner, opens
 * Interviews → Practice interview, picks the simulated candidate with "contradicts the CV", and
 * runs a typed interview: the candidate answers, coverage and cited suggestions with key points
 * appear, the neutral clarification question appears, and End shows the review state. No paid
 * provider is called.
 */

const EMAIL = process.env.DEMO_EMAIL ?? "owner@northwind.example.com";
const PASSWORD = process.env.DEMO_PASSWORD ?? "demo-password-2026";

test("@fake practice interview: answers, suggestions, coverage, clash, keys, terms, End, review", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));

  await page.goto("/sign-in");
  await page.fill('input[name="email"]', EMAIL);
  await page.fill('input[name="password"]', PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/app/, { timeout: 120_000 });

  await page.goto("/app/northwind/interviews");
  await page.getByRole("link", { name: "Practice interview" }).click();
  await page.waitForURL(/interviews\/practice$/, { timeout: 120_000 });
  await page.getByLabel("Role").selectOption({ label: "Backend Engineer" });
  await page.getByRole("radio", { name: /Sam Rivera/ }).click();
  await expect(page.getByText(/Simulated candidate/).first()).toBeVisible();
  await page.getByRole("button", { name: "Start practice" }).click();
  await page.waitForURL(/interviews\/practice\/[0-9a-f-]{36}$/, { timeout: 120_000 });
  await expect(page.getByText("Practice in progress").first()).toBeVisible({ timeout: 60_000 });
  // The room must allow the microphone when reached from the setup page, without a reload.
  expect(
    await page.evaluate(() =>
      (
        document as Document & { featurePolicy?: { allowsFeature(name: string): boolean } }
      ).featurePolicy?.allowsFeature("microphone"),
    ),
  ).not.toBe(false);

  const ask = async (q: string) => {
    const box = page.locator("#practice-question:visible").first();
    await box.fill(q);
    await box.press("Enter");
  };
  // A work question first: the answer draws on the CV (PostgreSQL), so coverage fills in.
  await ask("What have you worked on most recently?");
  await expect(page.getByText(/PostgreSQL instance to read replicas/).first()).toBeVisible({
    timeout: 60_000,
  });
  // Small talk gets a short, human answer (D31).
  await ask("Thanks for that. How is your day going so far?");
  await expect(page.getByText(/Pretty good, thanks/).first()).toBeVisible({ timeout: 60_000 });

  await ask("Tell me about the team you led on the checkout service.");
  // The simulated candidate contradicts its CV (team of 5) on purpose.
  await expect(page.getByText(/team of 12/).first()).toBeVisible({ timeout: 60_000 });
  // Cited suggestions with "What a good answer includes".
  await expect(page.getByText(/What a good answer includes/).first()).toBeVisible({
    timeout: 60_000,
  });
  // The neutral clarification question, in the fixed wording.
  await expect(page.getByText(/To clarify: your CV says/).first()).toBeVisible({
    timeout: 60_000,
  });
  // Coverage fills in: at least one requirement is touched or covered.
  await expect(page.getByText(/^(Touched|Covered)$/).first()).toBeVisible({ timeout: 30_000 });

  // Keyboard only (Req 20.1): out of the question box, P pins the open suggestion.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("p");
  await expect(page.getByText("Pinned", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  // A manual coverage tick (Req 16.4): the row says it was set by you.
  await page.getByRole("button", { name: "Not yet" }).first().click();
  await expect(page.getByRole("button", { name: /· you$/ }).first()).toBeVisible({
    timeout: 30_000,
  });
  // A term explanation by keyboard (Req 22.1).
  await page.getByRole("button", { name: "Explain a term" }).click();
  await page.getByRole("textbox", { name: "Term to explain" }).fill("read replicas");
  await page.keyboard.press("Enter");
  await expect(page.getByText(/a technical concept used in this role/).first()).toBeVisible({
    timeout: 30_000,
  });

  await page.getByRole("button", { name: "End practice" }).first().click();
  await expect(page.getByText("Your practice review is on its way.")).toBeVisible({
    timeout: 60_000,
  });
  // Spec 03 D13: the practice review, drafted by the analysis on the fake provider.
  await page.getByRole("link", { name: "Open the practice review" }).click();
  await page.waitForURL(/practice\/[0-9a-f-]{36}\/review$/, { timeout: 120_000 });
  await expect(page.getByText("Practice · Simulated candidate")).toBeVisible({ timeout: 120_000 });
  await expect(page.getByRole("heading", { name: "Answer review" })).toBeVisible({
    timeout: 120_000,
  });
  await expect(page.getByRole("heading", { name: "Competency ratings" })).toBeVisible();
  // ADR-030: the AI's ratings count straight away.
  await expect(page.getByText(/(\d+) of \1 ratings confirmed/).first()).toBeVisible();
  expect(errors).toEqual([]);
});

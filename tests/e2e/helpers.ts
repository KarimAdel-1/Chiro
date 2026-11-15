import { expect, type Page } from "@playwright/test";

/**
 * Sign-up is rate-limited per IP (5 per minute, apps/web/src/server/auth/config.ts), and every
 * E2E user signs up from 127.0.0.1. The limit is a real security control, so tests respect it:
 * if the app shows its own "Too many attempts" message, wait for the window to pass and retry.
 * That also checks that a limited user sees the friendly message, not a broken page.
 */
const RATE_LIMIT_WINDOW_MS = 61_000;

export async function signUp(
  page: Page,
  user: { name: string; email: string; password: string },
  options: { leavesUrl: RegExp; submitWith?: "click" | "enter" },
): Promise<void> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    await page.getByLabel("Full name").fill(user.name);
    await page.getByLabel("Work email").fill(user.email);
    await page.getByLabel("Password").fill(user.password);
    if (options.submitWith === "enter") await page.getByLabel("Password").press("Enter");
    else await page.getByRole("button", { name: "Create account" }).click();

    const limited = page.getByText("Too many attempts. Wait a minute and try again.");
    const outcome = await Promise.race([
      page.waitForURL(options.leavesUrl).then(() => "navigated" as const),
      limited.waitFor().then(() => "rate_limited" as const),
    ]);
    if (outcome === "navigated") return;

    await expect(limited).toBeVisible();
    await page.waitForTimeout(RATE_LIMIT_WINDOW_MS);
  }
  throw new Error("Sign-up stayed rate-limited after 3 attempts.");
}

/** Sign in on /sign-in, waiting out the per-IP sign-in limit (5 per minute) the same way. */
export async function signIn(
  page: Page,
  user: { email: string; password: string },
  options: { leavesUrl: RegExp } = { leavesUrl: /\/app(\/|$)/ },
): Promise<void> {
  await page.goto("/sign-in");
  for (let attempt = 1; attempt <= 3; attempt++) {
    await page.getByLabel("Work email").fill(user.email);
    await page.getByLabel("Password").fill(user.password);
    await page.getByRole("button", { name: "Sign in" }).click();

    const limited = page.getByText("Too many attempts. Wait a minute and try again.");
    const outcome = await Promise.race([
      page.waitForURL(options.leavesUrl).then(() => "navigated" as const),
      limited.waitFor().then(() => "rate_limited" as const),
    ]);
    if (outcome === "navigated") return;

    await expect(limited).toBeVisible();
    await page.waitForTimeout(RATE_LIMIT_WINDOW_MS);
  }
  throw new Error("Sign-in stayed rate-limited after 3 attempts.");
}

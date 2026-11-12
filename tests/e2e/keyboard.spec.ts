import { expect, test } from "@playwright/test";
import { signUp } from "./helpers";

/**
 * Spec 01 task 10.3: the app is usable from the keyboard. The first Tab reaches "Skip to
 * content", which moves focus into <main>; the main navigation is reachable by Tab and opens
 * with Enter; the focused element always shows a visible outline.
 */

const run = Date.now().toString(36);

test("keyboard: skip link, focus outline and navigation", async ({ page }) => {
  await page.goto("/sign-up");
  // Enter in the password field submits the form from the keyboard.
  await signUp(
    page,
    {
      name: "Keyboard User",
      email: `kbd-${run}@smoke.example.com`,
      password: "keyboard-password-2026",
    },
    { leavesUrl: /\/app$/, submitWith: "enter" },
  );
  await page.getByLabel("Workspace name").fill(`Keys ${run}`);
  await page.getByLabel("Workspace name").press("Enter");
  await page.waitForURL(/\/app\/[a-z0-9-]+$/);
  const slug = new URL(page.url()).pathname.split("/")[2]!;

  // Fresh page load (after a client-side navigation focus can be anywhere).
  await page.goto(`/app/${slug}`);
  await page.locator("main#main").waitFor();

  // First Tab: the skip link, visibly focused.
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  const outline = await skip.evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(outline).not.toBe("none");

  // Enter moves focus into the main region.
  await page.keyboard.press("Enter");
  await expect(page.locator("main#main")).toBeFocused();

  // A main-navigation link is reachable with Tab from the top of the page and opens with Enter.
  await page.goto(`/app/${slug}`);
  await page.locator("main#main").waitFor();
  const reports = page.getByRole("link", { name: "Reports", exact: true }).first();
  let reached = false;
  for (let i = 0; i < 30 && !reached; i++) {
    await page.keyboard.press("Tab");
    reached = await reports.evaluate((el) => el === document.activeElement);
  }
  expect(reached).toBe(true);
  expect(await reports.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe("none");
  await page.keyboard.press("Enter");
  await page.waitForURL(new RegExp(`/app/${slug}/reports`));
});

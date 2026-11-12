import { expect, test } from "@playwright/test";
import { signUp } from "./helpers";

/**
 * Phase 0 smoke test (spec 01, task 10.4 / Req 14, 5.4):
 * sign up → create workspace → invite → second user signs up, confirms email, accepts →
 * owner sees the new member and the audit log.
 * Runs against `next dev` with EMAIL_PROVIDER=outbox (the outbox is refused in production).
 */

const PASSWORD = "smoke-test-password-2026";
const run = Date.now().toString(36);
const ownerEmail = `owner-${run}@smoke.example.com`;
const inviteeEmail = `invitee-${run}@smoke.example.com`;
const workspaceName = `Smoke ${run}`;

test("owner invites a colleague who joins; owner sees members and the audit log", async ({
  browser,
}) => {
  // Owner: sign up and create a workspace.
  const ownerCtx = await browser.newContext();
  const owner = await ownerCtx.newPage();
  await owner.goto("/sign-up");
  await signUp(
    owner,
    { name: "Smoke Owner", email: ownerEmail, password: PASSWORD },
    { leavesUrl: /\/app$/ },
  );
  await owner.getByLabel("Workspace name").fill(workspaceName);
  await owner.getByRole("button", { name: "Create workspace" }).click();
  await owner.waitForURL(/\/app\/[a-z0-9-]+$/);
  const slug = new URL(owner.url()).pathname.split("/")[2]!;

  // Owner: invite an interviewer and copy the one-time link.
  await owner.goto(`/app/${slug}/settings/members`);
  await owner.getByLabel("Email", { exact: true }).fill(inviteeEmail);
  await owner.getByLabel("Role", { exact: true }).selectOption("interviewer");
  await owner.getByRole("button", { name: "Send invite" }).click();
  const linkBox = owner.getByLabel("Invitation link");
  await expect(linkBox).toBeVisible();
  const inviteUrl = new URL(await linkBox.inputValue());
  expect(inviteUrl.pathname).toMatch(/^\/invite\/[A-Za-z0-9_-]{43}$/);

  // Invitee: open the link, create an account, confirm the email, accept.
  const inviteeCtx = await browser.newContext();
  const invitee = await inviteeCtx.newPage();
  await invitee.goto(inviteUrl.pathname);
  await invitee.getByRole("link", { name: "Create an account" }).click();
  await signUp(
    invitee,
    { name: "Smoke Invitee", email: inviteeEmail, password: PASSWORD },
    { leavesUrl: /\/invite\// },
  );

  // The verification email lands in the dev outbox; follow its link.
  await invitee.goto("/dev/outbox");
  const message = invitee
    .locator("li", { hasText: `To ${inviteeEmail}` })
    .filter({ hasText: "Confirm your email" });
  await expect(message.first()).toBeVisible();
  await message.first().getByRole("link").first().click();
  await invitee.waitForURL(/\/verified/);
  await expect(invitee.getByRole("heading", { name: "Email confirmed" })).toBeVisible();
  await invitee.getByRole("link", { name: "Continue" }).click();
  await invitee.waitForURL(/\/invite\//);
  await invitee.getByRole("button", { name: "Accept invitation" }).click();
  await invitee.waitForURL(new RegExp(`/app/${slug}`));

  // Owner: the new member is listed and the audit log shows the history.
  await owner.goto(`/app/${slug}/settings/members`);
  await expect(owner.getByText(inviteeEmail).first()).toBeVisible();
  await owner.goto(`/app/${slug}/settings/audit`);
  await expect(owner.getByText("created the workspace")).toBeVisible();
  await expect(owner.getByText(`invited ${inviteeEmail} as Interviewer`)).toBeVisible();
  await expect(owner.getByText("joined as Interviewer by accepting an invitation")).toBeVisible();

  // The interviewer can't read the audit log.
  await invitee.goto(`/app/${slug}/settings/audit`);
  await expect(invitee.getByText(`invited ${inviteeEmail}`)).toHaveCount(0);

  await ownerCtx.close();
  await inviteeCtx.close();
});

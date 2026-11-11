import "server-only";
import { resolve } from "node:path";
import { getEnv } from "../env";
import { getLogger } from "../logger";
import { OutboxMailer, ResendMailer, type EmailMessage, type Mailer } from "./mailer";

const globalForMail = globalThis as typeof globalThis & { __iiMailer?: Mailer };

export function outboxDir(): string {
  return resolve(getEnv().OUTBOX_DIR ?? ".outbox");
}

export function getMailer(): Mailer {
  if (!globalForMail.__iiMailer) {
    const env = getEnv();
    globalForMail.__iiMailer =
      env.EMAIL_PROVIDER === "resend"
        ? new ResendMailer(env.RESEND_API_KEY!, env.EMAIL_FROM!)
        : new OutboxMailer(outboxDir());
  }
  return globalForMail.__iiMailer;
}

/**
 * Send without making the caller wait or fail, and without leaking timing about whether an
 * account exists. Failures are logged with the template name only (never the link or body).
 * TODO(worker): move to a durable pg-boss job with retries once apps/worker exists (task 9.2).
 */
export function sendInBackground(message: EmailMessage, mailer: Mailer = getMailer()): void {
  mailer.send(message).then(
    () => getLogger().info({ template: message.template }, "email sent"),
    (err: unknown) =>
      getLogger().error(
        { template: message.template, status: (err as { status?: number }).status },
        "email failed",
      ),
  );
}

/** Tests only: route emails to an in-memory mailer. */
export function setMailerForTests(mailer: Mailer): void {
  if (process.env.NODE_ENV !== "test") throw new Error("setMailerForTests is for tests only");
  globalForMail.__iiMailer = mailer;
}

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Container } from "@/components/ui";
import { outboxDir } from "@/server/email";
import { OutboxMailer } from "@/server/email/mailer";
import { getEnv } from "@/server/env";

export const metadata: Metadata = { title: "Dev outbox", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const URL_SPLIT = /(https?:\/\/[^\s]+)/g;
const IS_URL = /^https?:\/\//;

/**
 * Local development only: emails the app "sent" through the outbox provider. 404 in production
 * or when a real email provider is configured.
 */
export default async function OutboxPage() {
  const env = getEnv();
  if (env.NODE_ENV === "production" || env.EMAIL_PROVIDER !== "outbox") notFound();
  const emails = await new OutboxMailer(outboxDir()).list(50);

  return (
    <main id="main" className="min-h-dvh bg-surface py-10">
      <Container className="max-w-3xl">
        <h1 className="text-2xl font-semibold tracking-tight">Dev outbox</h1>
        <p className="mt-1 text-sm text-muted">
          Emails sent in development are saved here instead of being delivered. Newest first.
        </p>
        {emails.length === 0 ? (
          <p className="mt-8 text-sm text-muted">No emails yet.</p>
        ) : (
          <ol className="mt-8 space-y-4">
            {emails.map((e) => (
              <li key={e.id} className="rounded-2xl border border-line bg-canvas p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-medium">{e.subject}</p>
                  <time className="text-xs text-subtle">
                    {new Date(e.createdAt).toLocaleString()}
                  </time>
                </div>
                <p className="mt-1 text-xs text-subtle">
                  To {e.to} · {e.template}
                </p>
                <pre className="mt-4 font-sans text-sm whitespace-pre-wrap text-muted">
                  {e.text.split(URL_SPLIT).map((part, i) =>
                    IS_URL.test(part) ? (
                      <a key={i} href={part} className="break-all text-accent underline">
                        {part}
                      </a>
                    ) : (
                      part
                    ),
                  )}
                </pre>
              </li>
            ))}
          </ol>
        )}
      </Container>
    </main>
  );
}

import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Outgoing email. The app depends only on `Mailer`; providers are swappable.
 * Messages carry links with one-time tokens, so message content is never logged.
 */

export type EmailMessage = {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Template name, for logs and metrics only. */
  template: string;
};

export interface Mailer {
  send(message: EmailMessage): Promise<void>;
}

export class EmailError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "EmailError";
  }
}

/** Resend HTTP API (ADR: HTTP instead of SMTP, which home/office networks often block). */
export class ResendMailer implements Mailer {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async send(message: EmailMessage): Promise<void> {
    const res = await this.fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${this.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        from: this.from,
        to: [message.to],
        subject: message.subject,
        text: message.text,
        html: message.html,
        tags: [{ name: "template", value: message.template }],
      }),
      signal: AbortSignal.timeout(10_000),
    });
    // Provider error bodies can echo the request; report the status only.
    if (!res.ok)
      throw new EmailError(`Resend rejected the message (HTTP ${res.status})`, res.status);
  }
}

export type OutboxEntry = EmailMessage & { id: string; createdAt: string };

/** Development only: writes each email to a JSON file, viewable at /dev/outbox. */
export class OutboxMailer implements Mailer {
  constructor(private readonly dir: string) {}

  async send(message: EmailMessage): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const createdAt = new Date().toISOString();
    const id = `${createdAt.replace(/[:.]/g, "-")}-${randomBytes(3).toString("hex")}`;
    const entry: OutboxEntry = { ...message, id, createdAt };
    await writeFile(join(this.dir, `${id}.json`), JSON.stringify(entry, null, 2), "utf8");
  }

  async list(limit = 50): Promise<OutboxEntry[]> {
    let files: string[];
    try {
      files = (await readdir(this.dir)).filter((f) => f.endsWith(".json"));
    } catch {
      return [];
    }
    const newest = files.sort().reverse().slice(0, limit);
    return Promise.all(
      newest.map(async (f) => JSON.parse(await readFile(join(this.dir, f), "utf8")) as OutboxEntry),
    );
  }
}

/** Collects messages in memory (tests, seed scripts). */
export class MemoryMailer implements Mailer {
  readonly sent: EmailMessage[] = [];
  async send(message: EmailMessage): Promise<void> {
    this.sent.push(message);
  }
}

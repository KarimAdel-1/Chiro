import type { EmailMessage } from "./mailer";

/**
 * Transactional email templates. Every dynamic value is HTML-escaped; names and workspace names
 * are user input. Plain-text versions are always included.
 */

const PRODUCT = "Kiviro";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function layout(opts: {
  heading: string;
  paragraphs: string[];
  action: { label: string; url: string };
  footer: string;
}) {
  const p = (t: string) =>
    `<p style="margin:0 0 16px;font-size:15px;line-height:1.55;color:#363c47">${t}</p>`;
  const url = escapeHtml(opts.action.url);
  return `<!doctype html><html><body style="margin:0;background:#f6f7f9;font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #e3e6eb;border-radius:12px;padding:32px">
<tr><td>
<p style="margin:0 0 24px;font-weight:600;color:#5233e6">${PRODUCT}</p>
<h1 style="margin:0 0 16px;font-size:20px;color:#0e1116">${escapeHtml(opts.heading)}</h1>
${opts.paragraphs.map(p).join("\n")}
<p style="margin:24px 0"><a href="${url}" style="display:inline-block;background:#5233e6;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:8px">${escapeHtml(opts.action.label)}</a></p>
<p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:#656d7a">If the button doesn't work, copy this link into your browser:<br><span style="word-break:break-all">${url}</span></p>
<p style="margin:24px 0 0;font-size:13px;color:#656d7a">${escapeHtml(opts.footer)}</p>
</td></tr></table></td></tr></table></body></html>`;
}

export function verifyEmailMessage(to: string, name: string | null, url: string): EmailMessage {
  const greeting = name ? `Hi ${name},` : "Hi,";
  return {
    to,
    template: "verify-email",
    subject: `Confirm your email for ${PRODUCT}`,
    text: `${greeting}\n\nConfirm your email address to finish setting up your account:\n${url}\n\nThis link expires in 1 hour. If you didn't create an account, ignore this email.`,
    html: layout({
      heading: "Confirm your email",
      paragraphs: [
        escapeHtml(greeting),
        "Confirm your email address to finish setting up your account.",
      ],
      action: { label: "Confirm email", url },
      footer:
        "This link expires in 1 hour. If you didn't create an account, you can ignore this email.",
    }),
  };
}

export function resetPasswordMessage(to: string, name: string | null, url: string): EmailMessage {
  const greeting = name ? `Hi ${name},` : "Hi,";
  return {
    to,
    template: "reset-password",
    subject: `Reset your ${PRODUCT} password`,
    text: `${greeting}\n\nUse this link to choose a new password:\n${url}\n\nThis link expires in 1 hour. If you didn't ask for this, ignore this email; your password won't change.`,
    html: layout({
      heading: "Reset your password",
      paragraphs: [escapeHtml(greeting), "Use the button below to choose a new password."],
      action: { label: "Choose a new password", url },
      footer:
        "This link expires in 1 hour. If you didn't ask for this, ignore this email; your password won't change.",
    }),
  };
}

export function invitationMessage(opts: {
  to: string;
  inviterName: string;
  workspaceName: string;
  roleLabel: string;
  url: string;
}): EmailMessage {
  const { to, inviterName, workspaceName, roleLabel, url } = opts;
  return {
    to,
    template: "invitation",
    subject: `${inviterName} invited you to ${workspaceName} on ${PRODUCT}`,
    text: `${inviterName} invited you to join ${workspaceName} as ${roleLabel}.\n\nAccept the invitation:\n${url}\n\nSign in or create an account with this email address (${to}). The invitation expires in 7 days.`,
    html: layout({
      heading: `Join ${workspaceName}`,
      paragraphs: [
        `${escapeHtml(inviterName)} invited you to join <strong>${escapeHtml(workspaceName)}</strong> as <strong>${escapeHtml(roleLabel)}</strong>.`,
        `Sign in or create an account with this email address (${escapeHtml(to)}) to accept.`,
      ],
      action: { label: "Accept invitation", url },
      footer:
        "The invitation expires in 7 days. If you weren't expecting it, you can ignore this email.",
    }),
  };
}

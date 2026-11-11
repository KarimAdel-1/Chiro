import { describe, expect, it, vi } from "vitest";
import { EmailError, ResendMailer } from "./mailer";
import { escapeHtml, invitationMessage } from "./templates";

describe("email templates", () => {
  it("escapes user-controlled values in HTML", () => {
    expect(escapeHtml(`<script>"x"&'y'</script>`)).toBe(
      "&lt;script&gt;&quot;x&quot;&amp;&#39;y&#39;&lt;/script&gt;",
    );
    const msg = invitationMessage({
      to: "a@test.dev",
      inviterName: "<img src=x onerror=alert(1)>",
      workspaceName: "Acme <b>",
      roleLabel: "Interviewer",
      url: "http://localhost:3000/invite/abc",
    });
    expect(msg.html).not.toContain("<img");
    expect(msg.html).toContain("&lt;img");
    expect(msg.text).toContain("http://localhost:3000/invite/abc");
  });
});

describe("ResendMailer", () => {
  const message = {
    to: "a@test.dev",
    subject: "S",
    text: "secret link",
    html: "<p>x</p>",
    template: "t",
  };

  it("posts to the Resend API with a bearer key", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response("{}", { status: 200 }));
    await new ResendMailer("re_key", "App <no-reply@app.test>", fetchMock).send(message);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.resend.com/emails");
    expect((init!.headers as Record<string, string>).authorization).toBe("Bearer re_key");
    expect(JSON.parse(init!.body as string)).toMatchObject({
      to: ["a@test.dev"],
      from: "App <no-reply@app.test>",
    });
  });

  it("reports failures by status only, never the message or provider body", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("echo: secret link", { status: 422 }));
    const err = await new ResendMailer("re_key", "f@x.test", fetchMock)
      .send(message)
      .catch((e) => e);
    expect(err).toBeInstanceOf(EmailError);
    expect(err.status).toBe(422);
    expect(String(err.message)).not.toContain("secret");
  });
});

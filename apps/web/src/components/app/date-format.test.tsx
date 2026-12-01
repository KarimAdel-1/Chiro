import { NextIntlClientProvider } from "next-intl";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { useDateFormat } from "./local-time";

function Joined() {
  const fmt = useDateFormat({ day: "numeric", month: "short", year: "numeric" });
  return <p>{fmt.format(new Date("2026-12-01T23:30:00Z"))}</p>;
}

describe("useDateFormat", () => {
  it("renders on the server without using the server's own locale or time zone", () => {
    const html = renderToString(
      <NextIntlClientProvider locale="en" messages={{}} timeZone="UTC">
        <Joined />
      </NextIntlClientProvider>,
    );
    expect(html).toContain("1 Dec 2026");
  });
});

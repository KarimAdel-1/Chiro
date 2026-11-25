import { describe, expect, it } from "vitest";
import { parseOpenInterview } from "../src/main/open-link";

/** "Open in Kiviro" links (the web app's launch page → the desktop app). */

const w = "11111111-1111-4111-8111-111111111111";
const i = "22222222-2222-4222-8222-222222222222";

describe("parseOpenInterview", () => {
  it("reads the interview and workspace", () => {
    expect(parseOpenInterview(`kiviro://interview/${i}?workspace=${w}`)).toEqual({
      workspaceId: w,
      interviewId: i,
    });
    expect(parseOpenInterview(`kiviro://interview/${i.toUpperCase()}/?workspace=${w}`)).toEqual({
      workspaceId: w,
      interviewId: i,
    });
  });

  it("ignores auth callbacks, other schemes, missing or malformed IDs", () => {
    for (const url of [
      `kiviro://auth/callback?code=x&state=y`,
      `https://interview/${i}?workspace=${w}`,
      `kiviro://interview/${i}`,
      `kiviro://interview/not-a-uuid?workspace=${w}`,
      `kiviro://interview/${i}?workspace=../../etc`,
      `kiviro://interview/${i}/extra?workspace=${w}`,
      "not a url",
    ])
      expect(parseOpenInterview(url), url).toBeNull();
  });
});

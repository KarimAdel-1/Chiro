import { describe, expect, it } from "vitest";
import { parseOpenInterview } from "../src/main/open-link";

/** "Open in Chiro" links (the web app's launch page → the desktop app). */

const w = "11111111-1111-4111-8111-111111111111";
const i = "22222222-2222-4222-8222-222222222222";

describe("parseOpenInterview", () => {
  it("reads the interview and workspace", () => {
    expect(parseOpenInterview(`chiro://interview/${i}?workspace=${w}`)).toEqual({
      workspaceId: w,
      interviewId: i,
    });
    expect(parseOpenInterview(`chiro://interview/${i.toUpperCase()}/?workspace=${w}`)).toEqual({
      workspaceId: w,
      interviewId: i,
    });
  });

  it("ignores auth callbacks, other schemes, missing or malformed IDs", () => {
    for (const url of [
      `chiro://auth/callback?code=x&state=y`,
      `https://interview/${i}?workspace=${w}`,
      `chiro://interview/${i}`,
      `chiro://interview/not-a-uuid?workspace=${w}`,
      `chiro://interview/${i}?workspace=../../etc`,
      `chiro://interview/${i}/extra?workspace=${w}`,
      "not a url",
    ])
      expect(parseOpenInterview(url), url).toBeNull();
  });
});

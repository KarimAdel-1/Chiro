/**
 * "Open in Kivra" links from the web app (the Zoom/Teams pattern; structure after Jitsi Meet's
 * deep-linking page, no code taken): `kivra://interview/<interviewId>?workspace=<workspaceId>`.
 * The browser asks "Open Kivra?", Windows starts the app (or hands the link to the running one)
 * and the app opens that interview's briefing. Anything else is ignored.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type OpenInterview = { workspaceId: string; interviewId: string };

export function parseOpenInterview(url: string): OpenInterview | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "kivra:" || u.hostname !== "interview") return null;
  const interviewId = u.pathname.replace(/^\/+|\/+$/g, "");
  const workspaceId = u.searchParams.get("workspace") ?? "";
  if (!UUID.test(interviewId) || !UUID.test(workspaceId)) return null;
  return { workspaceId: workspaceId.toLowerCase(), interviewId: interviewId.toLowerCase() };
}

import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Fast redirect for signed-out visitors to /app. This only checks that a session cookie exists;
 * the real check (session valid, membership, role) happens on the server in every layout and
 * API handler. Never rely on this for authorization.
 */
export function proxy(request: NextRequest) {
  const hasSession = getSessionCookie(request, { cookiePrefix: "ii" });
  if (!hasSession) {
    const url = new URL("/sign-in", request.url);
    url.searchParams.set("next", request.nextUrl.pathname);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/app/:path*"],
};

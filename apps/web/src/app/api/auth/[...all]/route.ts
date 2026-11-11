import { getBetterAuth } from "@/server/auth/better-auth";

// Better Auth endpoints (sign-up, sign-in, sign-out, session). Created lazily so that
// `next build` never needs runtime secrets.
export const dynamic = "force-dynamic";

export function GET(req: Request): Promise<Response> {
  return getBetterAuth().handler(req);
}

export function POST(req: Request): Promise<Response> {
  return getBetterAuth().handler(req);
}

import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

// The monorepo keeps one .env at the root. Load it for local runs; it never overrides variables
// that are already set, so real environments (Docker, CI) win.
const rootEnv = fileURLToPath(new URL("../../.env", import.meta.url));
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const isProd = process.env.NODE_ENV === "production";

const PERMISSIONS_DEFAULT = "camera=(), microphone=(), geolocation=(), payment=()";

/** Baseline security headers for every response. A nonce-based CSP follows with the app shell. */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ...(isProd
    ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }]
    : []),
];

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Self-contained server bundle for the Docker image (ADR-002).
  output: "standalone",
  outputFileTracingRoot: fileURLToPath(new URL("../../", import.meta.url)),
  // Workspace packages ship TypeScript source.
  transpilePackages: [
    "@ii/ai",
    "@ii/database",
    "@ii/shared",
    "@ii/storage",
    "@ii/ui",
    "@ii/validation",
    "geist",
  ],
  // @react-pdf/renderer runs as a plain Node package (its App Router guidance).
  serverExternalPackages: ["pg", "pino", "pg-boss", "@react-pdf/renderer"],
  // Read from disk at runtime by the report PDF (fonts and the logo mark).
  outputFileTracingIncludes: {
    "/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/report-pdf": [
      "./src/server/pdf/assets/**",
      "./src/assets/kiviro-mark-128.png",
    ],
  },
  // Serve images as-is. The only next/image use is the small logo PNG, and image optimization
  // needs sharp, which we don't install (LGPL libvips binaries; ADR-021, pnpm-workspace.yaml).
  images: { unoptimized: true },
  experimental: {
    // NEXT_DEV_FS_CACHE=0 turns off Turbopack's persistent dev cache. Used for E2E runs: on a
    // slow or memory-starved machine its background writes and compaction stall requests to
    // pages that are already compiled. Day-to-day dev keeps it on (faster restarts).
    turbopackFileSystemCacheForDev: process.env.NEXT_DEV_FS_CACHE !== "0",
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // The microphone is blocked everywhere except the practice interview page (spec 06), where
      // the interviewer's voice is transcribed live (never recorded).
      {
        source: "/:path((?!app/[^/]+/interviews/practice/[^/]+$).*)",
        headers: [{ key: "Permissions-Policy", value: PERMISSIONS_DEFAULT }],
      },
      {
        source: "/app/:workspace/interviews/practice/:sessionId",
        headers: [
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(self), geolocation=(), payment=()",
          },
        ],
      },
    ];
  },
};

// The app screens' languages (next-intl; the request config reads the language cookie).
export default createNextIntlPlugin("./src/i18n/request.ts")(config);

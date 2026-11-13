import "server-only";
import { randomUUID } from "node:crypto";
import { getMembership, withWorkspace, type Database, type Scope } from "@ii/database";
import {
  can,
  errors,
  httpStatusFor,
  isDomainError,
  type CurrentUser,
  type DomainError,
  type Permission,
  type Role,
} from "@ii/shared";
import type { Logger } from "pino";
import { z } from "zod";
import { getCurrentUser } from "../auth/service";
import { getDb } from "../db";
import { getEnv } from "../env";
import { getLogger } from "../logger";

/**
 * withApi: the single entry point for /api/v1 route handlers (design.md, Req 7).
 *
 *   1. authenticate                 → 401
 *   2. parse params                 → 400
 *   3. membership (app.get_membership) → 404 (non-members can't tell the workspace exists)
 *   4. can(role, permission)        → 403
 *   5. parse query and body         → 400 / 413 / 415
 *   6. run the handler inside withWorkspace (RLS context set, one transaction)
 *   7. map domain errors to responses; unknown errors → 500 with a request ID only
 *
 * Every response carries `x-request-id` and `cache-control: no-store`.
 */

export const WITH_API = Symbol.for("ii.withApi");

const MAX_BODY_BYTES = 1_000_000;
const REQUEST_ID_RE = /^[A-Za-z0-9-]{8,64}$/;
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

type RouteContext = { params: Promise<Record<string, string | string[] | undefined>> };
export type RouteHandler = ((req: Request, ctx: RouteContext) => Promise<Response>) & {
  [WITH_API]: true;
};

type Schema = z.ZodType;
type Out<S> = S extends z.ZodType ? z.infer<S> : undefined;

type BaseArgs<P, Q, B> = {
  req: Request;
  requestId: string;
  log: Logger;
  params: Out<P>;
  query: Out<Q>;
  body: Out<B>;
};

export type PublicArgs<P, Q, B> = BaseArgs<P, Q, B>;
export type AuthenticatedArgs<P, Q, B> = BaseArgs<P, Q, B> & { user: CurrentUser; db: Database };
export type WorkspaceArgs<P, Q, B> = AuthenticatedArgs<P, Q, B> & {
  scope: Scope;
  workspace: { id: string; role: Role; membershipId: string };
  /**
   * Run `fn` only after the workspace transaction commits (e.g. send an email about a row that
   * now really exists). Never runs if the handler throws. Errors are logged, not returned.
   */
  afterCommit: (fn: () => void | Promise<void>) => void;
  /**
   * Run `fn` if the workspace transaction does NOT commit: the handler threw, or the COMMIT
   * itself failed. Use it to undo side effects outside the database (e.g. delete a file that
   * was stored before its row was written). Errors are logged, not returned.
   */
  onRollback: (fn: () => void | Promise<void>) => void;
  /** The request body when the route declares `rawBody`; otherwise undefined. */
  raw: RawBody | undefined;
};

type Schemas<P, Q, B> = { params?: P; query?: Q; body?: B };

export type PublicOptions<P, Q, B> = Schemas<P, Q, B> & {
  access: "public";
  handler: (a: PublicArgs<P, Q, B>) => Promise<unknown>;
};
export type AuthenticatedOptions<P, Q, B> = Schemas<P, Q, B> & {
  access: "authenticated";
  handler: (a: AuthenticatedArgs<P, Q, B>) => Promise<unknown>;
};
export type WorkspaceOptions<P, Q, B> = Schemas<P, Q, B> & {
  /** Workspace-scoped: `params` must include `workspaceId`. */
  permission: Permission;
  /**
   * Accept a raw (non-JSON) body such as an uploaded file, instead of `body`. Every other step
   * (same-origin, auth, membership, permission) is unchanged. The handler gets `raw`.
   */
  rawBody?: RawBodyOptions;
  handler: (a: WorkspaceArgs<P, Q, B>) => Promise<unknown>;
};

export type RawBodyOptions = { maxBytes: number; types: readonly string[] };
export type RawBody = { bytes: Uint8Array; contentType: string };

type AnyOptions = Schemas<Schema, Schema, Schema> & {
  access?: "public" | "authenticated";
  permission?: Permission;
  rawBody?: RawBodyOptions;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- typed by the overloads below
  handler: (a: any) => Promise<unknown>;
};

// ---------------------------------------------------------------------------------------------
// Responses

export function json(data: unknown, init: ResponseInit = {}): Response {
  return Response.json(data, init);
}
export const created = (data: unknown) => json(data, { status: 201 });
export const noContent = () => new Response(null, { status: 204 });

export function errorResponse(err: DomainError): Response {
  const body: { error: { code: string; message: string; details?: unknown } } = {
    error: { code: err.code, message: err.message },
  };
  if (err.details) body.error.details = err.details;
  return json(body, { status: httpStatusFor(err.code) });
}

function toResponse(result: unknown): Response {
  if (result instanceof Response) return result;
  if (result === undefined) return noContent();
  return json(result);
}

// ---------------------------------------------------------------------------------------------
// Parsing helpers

function parseWith(schema: Schema | undefined, input: unknown, where: string): unknown {
  if (!schema) return undefined;
  const result = schema.safeParse(input);
  if (!result.success) {
    // Paths and generic messages only; Zod 4 messages don't echo input values.
    throw errors.validation({
      in: where,
      issues: result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  return result.data;
}

async function readJsonBody(req: Request): Promise<unknown> {
  const type = req.headers.get("content-type") ?? "";
  if (!/^application\/json\b/i.test(type)) throw errors.unsupportedMediaType();
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) throw errors.payloadTooLarge();
  const text = await req.text();
  if (Buffer.byteLength(text) > MAX_BODY_BYTES) throw errors.payloadTooLarge();
  if (text.trim() === "") return undefined;
  try {
    return JSON.parse(text);
  } catch {
    throw errors.validation({ in: "body", issues: [{ path: "", message: "Invalid JSON" }] });
  }
}

/**
 * Read a body, stopping as soon as it passes `maxBytes`. The declared length can be missing
 * (chunked encoding) or wrong, so the limit is enforced on the bytes actually received.
 */
async function readCapped(req: Request, maxBytes: number): Promise<Uint8Array> {
  if (!req.body) return new Uint8Array(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw errors.payloadTooLarge();
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/** Read a raw body (file upload): declared type and size first, then the actual length. */
export async function readRawBody(req: Request, opts: RawBodyOptions): Promise<RawBody> {
  const contentType = (req.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  if (!opts.types.includes(contentType)) throw errors.unsupportedFile();
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > opts.maxBytes) throw errors.payloadTooLarge();
  const bytes = await readCapped(req, opts.maxBytes);
  if (bytes.byteLength === 0) {
    throw errors.validation({ in: "body", issues: [{ path: "", message: "The file is empty" }] });
  }
  return { bytes, contentType };
}

/**
 * CSRF defence for cookie-authenticated mutations: reject browser requests from other sites.
 * Non-browser clients send neither header and authenticate with tokens, not cookies.
 */
function assertSameOrigin(req: Request, appUrl: string): void {
  if (SAFE_METHODS.has(req.method)) return;
  if (req.headers.get("sec-fetch-site") === "cross-site") throw errors.forbidden();
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(appUrl).origin) throw errors.forbidden();
}

function requestIdFor(req: Request): string {
  const incoming = req.headers.get("x-request-id");
  return incoming && REQUEST_ID_RE.test(incoming) ? incoming : randomUUID();
}

// ---------------------------------------------------------------------------------------------

export function withApi<
  P extends Schema | undefined = undefined,
  Q extends Schema | undefined = undefined,
  B extends Schema | undefined = undefined,
>(options: PublicOptions<P, Q, B>): RouteHandler;
export function withApi<
  P extends Schema | undefined = undefined,
  Q extends Schema | undefined = undefined,
  B extends Schema | undefined = undefined,
>(options: AuthenticatedOptions<P, Q, B>): RouteHandler;
export function withApi<
  P extends Schema | undefined = undefined,
  Q extends Schema | undefined = undefined,
  B extends Schema | undefined = undefined,
>(options: WorkspaceOptions<P, Q, B>): RouteHandler;
export function withApi(options: AnyOptions): RouteHandler {
  if (options.rawBody && options.body) {
    throw new Error("withApi: use either `body` or `rawBody`, not both");
  }
  if (options.rawBody && !options.permission) {
    throw new Error("withApi: `rawBody` is only for workspace-scoped routes");
  }
  const handler = async (req: Request, ctx: RouteContext): Promise<Response> => {
    const started = performance.now();
    const requestId = requestIdFor(req);
    const log = getLogger().child({ requestId });
    const fields: Record<string, unknown> = { method: req.method, path: new URL(req.url).pathname };
    let response: Response;

    try {
      response = toResponse(await run(req, ctx, requestId, log, fields));
    } catch (err) {
      if (isDomainError(err)) {
        response = errorResponse(err);
      } else {
        log.error({ err, ...fields }, "unhandled error");
        response = json(
          { error: { code: "INTERNAL", message: "Something went wrong.", requestId } },
          { status: 500 },
        );
      }
    }

    response.headers.set("x-request-id", requestId);
    response.headers.set("cache-control", "no-store");
    log.info(
      { ...fields, status: response.status, durationMs: Math.round(performance.now() - started) },
      "request",
    );
    return response;
  };

  async function run(
    req: Request,
    ctx: RouteContext,
    requestId: string,
    log: Logger,
    fields: Record<string, unknown>,
  ): Promise<unknown> {
    const rawParams = await ctx.params;
    const readBody = async () =>
      options.body ? parseWith(options.body, await readJsonBody(req), "body") : undefined;

    if (options.access === "public") {
      const params = parseWith(options.params, rawParams, "params");
      const query = parseWith(options.query, searchParams(req), "query");
      const body = await readBody();
      return options.handler({ req, requestId, log, params, query, body });
    }

    assertSameOrigin(req, getEnv().APP_URL);

    // 1. Authenticate.
    const user = await getCurrentUser(req);
    if (!user) throw errors.unauthenticated();
    fields.userId = user.id;
    const db = getDb();

    // 2. Params.
    const params = parseWith(options.params, rawParams, "params");

    if (options.access === "authenticated") {
      const query = parseWith(options.query, searchParams(req), "query");
      const body = await readBody();
      return options.handler({ req, requestId, log, params, query, body, user, db });
    }

    const permission = options.permission;
    if (!permission) throw new Error("withApi: set `access` or `permission`");

    // 3. Membership. Unknown and foreign workspaces look identical (404).
    const workspaceId = (params as { workspaceId?: unknown } | undefined)?.workspaceId;
    if (typeof workspaceId !== "string") {
      throw new Error("withApi: workspace routes need a `workspaceId` param schema");
    }
    const membership = await getMembership(db, user.id, workspaceId);
    if (!membership) throw errors.notFound("Workspace");
    fields.workspaceId = workspaceId;

    // 4. Permission.
    if (!can(membership.role, permission)) throw errors.forbidden();

    // 5. Query and body (JSON, or raw for uploads).
    const query = parseWith(options.query, searchParams(req), "query");
    const body = await readBody();
    const raw = options.rawBody ? await readRawBody(req, options.rawBody) : undefined;

    // 6. Handler inside the workspace transaction (RLS context set).
    const workspace = {
      id: workspaceId,
      role: membership.role,
      membershipId: membership.membershipId,
    };
    const pending: (() => void | Promise<void>)[] = [];
    const undo: (() => void | Promise<void>)[] = [];
    const afterCommit = (fn: () => void | Promise<void>) => void pending.push(fn);
    const onRollback = (fn: () => void | Promise<void>) => void undo.push(fn);
    const runAll = async (fns: (() => void | Promise<void>)[], what: string) => {
      for (const fn of fns) {
        try {
          await fn();
        } catch (err) {
          log.error({ err }, `${what} callback failed`);
        }
      }
    };
    let result: unknown;
    try {
      // withWorkspace rejects both when the handler throws and when COMMIT fails.
      result = await withWorkspace(db, { workspaceId, userId: user.id }, (scope) =>
        options.handler({
          req,
          requestId,
          log,
          params,
          query,
          body,
          user,
          db,
          scope,
          workspace,
          afterCommit,
          onRollback,
          raw,
        }),
      );
    } catch (err) {
      await runAll(undo, "onRollback");
      throw err;
    }
    await runAll(pending, "afterCommit");
    return result;
  }

  return Object.assign(handler, { [WITH_API]: true as const });
}

function searchParams(req: Request): Record<string, string> {
  return Object.fromEntries(new URL(req.url).searchParams);
}

/** Reusable param schemas. */
export const workspaceParams = z.object({ workspaceId: z.uuid() });

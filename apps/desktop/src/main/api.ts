/**
 * The desktop app's HTTP client (main only). Every request carries the bearer token and the
 * `KiviroDesktop/<version>` User-Agent; a 401 means the token was revoked or expired, so the
 * caller signs the app out (Req 1.6). Error bodies keep only the code and the safe message.
 */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export type ApiClient = {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body: unknown): Promise<T>;
};

export function createApiClient(opts: {
  baseUrl: string;
  version: string;
  getToken: () => Promise<string | null>;
  onUnauthorized: () => Promise<void> | void;
  fetch?: typeof fetch;
}): ApiClient {
  const f = opts.fetch ?? fetch;
  async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const token = await opts.getToken();
    const headers: Record<string, string> = {
      "user-agent": `KiviroDesktop/${opts.version}`,
      accept: "application/json",
    };
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    let res: Response;
    try {
      res = await f(new URL(`/api/v1${path}`, opts.baseUrl), {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "error",
      });
    } catch {
      throw new ApiError(0, "NETWORK", "Can't reach Kiviro. Check your connection.");
    }
    const json = (await res.json().catch(() => null)) as {
      error?: { code?: string; message?: string };
    } | null;
    if (res.status === 401) {
      await opts.onUnauthorized();
      throw new ApiError(401, "UNAUTHENTICATED", "You've been signed out. Sign in again.");
    }
    if (!res.ok)
      throw new ApiError(
        res.status,
        json?.error?.code ?? "INTERNAL",
        json?.error?.message ?? "Something went wrong. Try again.",
      );
    return json as T;
  }
  return {
    get: (path) => request("GET", path),
    post: (path, body) => request("POST", path, body),
  };
}

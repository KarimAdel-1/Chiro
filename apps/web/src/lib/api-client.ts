/** Browser-side helper for /api/v1. Returns typed data or a user-safe error message. */

export type ApiError = { code: string; message: string; status: number; details?: unknown };
export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiError };

export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method: init.method ?? "GET",
      headers: init.body !== undefined ? { "content-type": "application/json" } : undefined,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      credentials: "same-origin",
    });
  } catch {
    return {
      ok: false,
      error: {
        code: "NETWORK",
        message: "Can't reach the server. Check your connection.",
        status: 0,
      },
    };
  }
  if (res.status === 204) return { ok: true, data: undefined as T };
  const json = (await res.json().catch(() => null)) as
    (T & { error?: { code: string; message: string; details?: unknown } }) | null;
  if (!res.ok) {
    return {
      ok: false,
      error: {
        code: json?.error?.code ?? "INTERNAL",
        message: json?.error?.message ?? "Something went wrong. Try again.",
        status: res.status,
        details: json?.error?.details,
      },
    };
  }
  return { ok: true, data: json as T };
}

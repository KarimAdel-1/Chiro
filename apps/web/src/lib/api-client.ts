/** Browser-side helper for /api/v1. Returns typed data or a user-safe error message. */

export type ApiError = { code: string; message: string; status: number; details?: unknown };
export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiError };

/**
 * Error messages in the UI language, by error code (`apiErrors` in the messages). Set by
 * `ApiErrorMessages` when the UI isn't English; in English the server's own, more specific
 * message is shown. An unknown code keeps the server's text.
 */
let translated: Readonly<Record<string, string>> = {};
export function setApiErrorMessages(messages: Readonly<Record<string, string>>): void {
  translated = messages;
}
const say = (code: string, fallback: string) => translated[code] ?? fallback;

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
        message: say("NETWORK", "Can't reach the server. Check your connection."),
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
        message: say(
          json?.error?.code ?? "INTERNAL",
          json?.error?.message ?? "Something went wrong. Try again.",
        ),
        status: res.status,
        details: json?.error?.details,
      },
    };
  }
  return { ok: true, data: json as T };
}

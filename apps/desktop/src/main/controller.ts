import { DesktopExchangeResponse, DesktopInterviewItem } from "@ii/validation/api/desktop";
import { BriefingView } from "@ii/validation/api/sessions";
import { AuthStateView } from "@ii/validation/desktop-ipc";
import { z } from "zod";
import { ApiError, createApiClient, type ApiClient } from "./api";
import type { IpcHandlers } from "./ipc";
import { createPkce, parseAuthCallback, signInUrl, type Pkce } from "./pkce";
import type { PrefsStore } from "./prefs";
import type { TokenStore } from "./token-store";

/**
 * What the desktop app does for the renderer (tasks 22.3): sign-in through the system browser
 * with PKCE, sign-out, the workspace choice, Today, the briefing and settings. Electron is
 * injected (`openExternal`, `emit`), so this runs in unit tests without it.
 */

const MeResponse = z.object({
  user: z.object({ name: z.string(), email: z.string() }),
  workspaces: z.array(
    z.object({ workspaceId: z.uuid(), name: z.string(), slug: z.string(), role: z.string() }),
  ),
});

export type ControllerDeps = {
  apiUrl: string;
  version: string;
  tokens: TokenStore;
  prefs: PrefsStore;
  openExternal: (url: string) => Promise<void>;
  emitAuth: (state: AuthStateView) => void;
  fetch?: typeof fetch;
};

export class DesktopController {
  readonly api: ApiClient;
  private pending: Pkce | null = null;
  private revoked = false;

  constructor(private readonly deps: ControllerDeps) {
    this.api = createApiClient({
      baseUrl: deps.apiUrl,
      version: deps.version,
      fetch: deps.fetch,
      getToken: () => deps.tokens.get(),
      onUnauthorized: async () => {
        await deps.tokens.clear();
        this.revoked = true;
        deps.emitAuth({ signedIn: false, reason: "revoked" });
      },
    });
  }

  /** Opens the system browser on the web sign-in page; the app never sees the password. */
  async beginSignIn(): Promise<{ started: true }> {
    this.pending = createPkce();
    await this.deps.openExternal(signInUrl(this.deps.apiUrl, this.pending));
    return { started: true };
  }

  /** `kivra://auth?code=…&state=…` from the OS. Returns false for links it refuses. */
  async handleProtocolUrl(url: string): Promise<boolean> {
    const parsed = parseAuthCallback(url, this.pending?.state ?? null);
    if (!parsed.ok || !this.pending) return false;
    const verifier = this.pending.verifier;
    this.pending = null;
    const res = DesktopExchangeResponse.parse(
      await this.api.post("/desktop/auth/exchange", { code: parsed.code, verifier }),
    );
    await this.deps.tokens.set(res.token);
    this.revoked = false;
    this.deps.emitAuth(await this.state());
    return true;
  }

  async signOut(): Promise<AuthStateView> {
    if (await this.deps.tokens.get())
      await this.api.post("/desktop/auth/revoke", {}).catch(() => undefined);
    await this.deps.tokens.clear();
    const s: AuthStateView = { signedIn: false, reason: "signed_out" };
    this.deps.emitAuth(s);
    return s;
  }

  async state(): Promise<AuthStateView> {
    if (!(await this.deps.tokens.get()))
      return { signedIn: false, ...(this.revoked ? { reason: "revoked" as const } : {}) };
    try {
      const me = MeResponse.parse(await this.api.get("/me"));
      const prefs = await this.deps.prefs.get();
      const chosen = me.workspaces.find((w) => w.workspaceId === prefs.workspaceId);
      const workspaceId = chosen?.workspaceId ?? me.workspaces[0]?.workspaceId ?? null;
      return AuthStateView.parse({
        signedIn: true,
        user: me.user,
        workspaces: me.workspaces,
        workspaceId,
      });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return { signedIn: false, reason: "revoked" };
      throw e;
    }
  }

  private async workspaceId(): Promise<string> {
    const s = await this.state();
    if (!s.signedIn || !s.workspaceId) throw new ApiError(401, "UNAUTHENTICATED", "Sign in first.");
    return s.workspaceId;
  }

  handlers(): IpcHandlers {
    return {
      "auth:signIn": () => this.beginSignIn(),
      "auth:signOut": () => this.signOut(),
      "auth:state": () => this.state(),
      "workspace:select": async ({ workspaceId }) => {
        await this.deps.prefs.update({ workspaceId });
        return this.state();
      },
      "interviews:list": async ({ range }) => {
        const ws = await this.workspaceId();
        const res = await this.api.get<{ items: unknown }>(
          `/workspaces/${ws}/desktop/interviews?range=${range}`,
        );
        return { items: z.array(DesktopInterviewItem).parse(res.items) };
      },
      "interviews:briefing": async ({ interviewId }) => {
        const ws = await this.workspaceId();
        const res = await this.api.get<{ briefing: unknown }>(
          `/workspaces/${ws}/interviews/${interviewId}/briefing`,
        );
        return { briefing: BriefingView.parse(res.briefing) };
      },
      "settings:get": async () => {
        const prefs = await this.deps.prefs.get();
        return {
          version: this.deps.version,
          apiUrl: this.deps.apiUrl,
          micDeviceId: prefs.micDeviceId,
          systemDeviceId: prefs.systemDeviceId,
        };
      },
      "settings:set": async (patch) => {
        const prefs = await this.deps.prefs.update(patch);
        return { micDeviceId: prefs.micDeviceId, systemDeviceId: prefs.systemDeviceId };
      },
    };
  }
}

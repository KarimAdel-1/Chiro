import { cx } from "@ii/ui/live";
import type { BriefingView } from "@ii/validation/api/sessions";
import type { AuthStateView } from "@ii/validation/desktop-ipc";
import { useEffect, useState } from "react";
import { call, subscribe } from "./bridge";
import { Button, LogoMark } from "./kit";
import { Briefing } from "./screens/briefing";
import { EndSync, type EndSummary } from "./screens/end-sync";
import { Live } from "./screens/live";
import { Setup } from "./screens/setup";
import { SignIn } from "./screens/sign-in";
import { Settings } from "./screens/settings";
import { Today } from "./screens/today";

type Route =
  | { name: "today" }
  | { name: "briefing"; id: string }
  | { name: "setup"; id: string }
  | { name: "live"; briefing: BriefingView; mode: "video_call" | "in_person" }
  | { name: "ended"; sessionId: string; briefing: BriefingView; summary: EndSummary | null }
  | { name: "settings" };

/** The desktop app's frame: sign-in, then Today, a briefing and Settings (task 22.3). */
export function App() {
  const [auth, setAuth] = useState<AuthStateView | null>(null);
  const [route, setRoute] = useState<Route>({ name: "today" });

  useEffect(() => {
    const off = subscribe<AuthStateView>("event:auth", (s) => {
      setAuth(s);
      if (!s.signedIn) setRoute({ name: "today" });
    });
    call<AuthStateView>("auth:state")
      .then(setAuth)
      .catch(() => setAuth({ signedIn: false }));
    return off;
  }, []);

  // "Open in Kiviro" from the web app: open that interview's briefing once signed in, switching to
  // its workspace first. Never during a session (the live view keeps the screen).
  const [openNotice, setOpenNotice] = useState<string | null>(null);
  const signedIn = auth?.signedIn === true;
  const inSession = route.name === "live" || route.name === "setup";
  useEffect(() => {
    if (!signedIn || inSession) return;
    const take = async () => {
      const open = await call<{ workspaceId: string; interviewId: string } | null>("open:take");
      if (!open) return;
      const current = await call<AuthStateView>("auth:state");
      if (!current.signedIn) return;
      if (!current.workspaces.some((w) => w.workspaceId === open.workspaceId)) {
        setOpenNotice("That interview is in a workspace you aren't a member of.");
        return;
      }
      if (current.workspaceId !== open.workspaceId)
        setAuth(await call<AuthStateView>("workspace:select", { workspaceId: open.workspaceId }));
      setOpenNotice(null);
      setRoute({ name: "briefing", id: open.interviewId });
    };
    void take().catch(() => undefined);
    return subscribe("event:open", () => void take().catch(() => undefined));
  }, [signedIn, inSession]);

  if (!auth) return <main className="min-h-dvh" aria-busy="true" />;
  if (!auth.signedIn) return <SignIn revoked={auth.reason === "revoked"} />;

  const ws = auth.workspaces.find((w) => w.workspaceId === auth.workspaceId) ?? null;
  const signOut = () => void call<AuthStateView>("auth:signOut").then(setAuth);

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-10 flex h-14 items-center gap-3 border-b border-line/70 bg-canvas/90 px-4 backdrop-blur-xl sm:px-6">
        <LogoMark />
        <span className="text-[15px] font-semibold tracking-[-0.035em]">Kiviro</span>
        {auth.workspaces.length > 1 ? (
          <select
            aria-label="Workspace"
            // No switching during a session (setup or live): finish the interview first.
            disabled={route.name === "live" || route.name === "setup"}
            className="ml-2 h-9 rounded-full border border-line/70 bg-white px-3 text-[12.5px] disabled:opacity-60"
            value={auth.workspaceId ?? ""}
            onChange={(e) =>
              void call<AuthStateView>("workspace:select", { workspaceId: e.target.value }).then(
                (s) => {
                  setAuth(s);
                  setRoute({ name: "today" });
                },
              )
            }
          >
            {auth.workspaces.map((w) => (
              <option key={w.workspaceId} value={w.workspaceId}>
                {w.name}
              </option>
            ))}
          </select>
        ) : (
          <span className="ml-2 truncate text-[12.5px] text-subtle">{ws?.name}</span>
        )}
        {/* During a session the app stays on the live view: no navigation away (task 25). */}
        {route.name === "live" ? null : (
          <nav aria-label="Main" className="ml-auto flex items-center gap-1">
            {(
              [
                ["today", "Interviews"],
                ["settings", "Settings"],
              ] as const
            ).map(([name, label]) => {
              const active = route.name === name || (name === "today" && route.name !== "settings");
              return (
                <button
                  key={name}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() =>
                    setRoute(name === "today" ? { name: "today" } : { name: "settings" })
                  }
                  className={cx(
                    "h-9 rounded-full px-4 text-[12.5px]",
                    active ? "bg-ink text-white" : "text-muted hover:text-ink",
                  )}
                >
                  {label}
                </button>
              );
            })}
            <Button variant="ghost" className="h-9" onClick={signOut}>
              Sign out
            </Button>
          </nav>
        )}
      </header>
      <main className="mx-auto max-w-[1180px] p-4 sm:p-6">
        {openNotice ? (
          <p
            role="alert"
            className="mb-4 rounded-2xl bg-[#fff3df] px-4 py-3 text-[13px] text-[#8a5300]"
          >
            {openNotice}
          </p>
        ) : null}
        {!auth.workspaceId ? (
          <p className="text-[13.5px] text-muted">
            You aren&apos;t a member of any workspace yet. Ask an owner to invite you.
          </p>
        ) : route.name === "today" ? (
          <Today
            workspaceId={auth.workspaceId}
            onOpen={(id) => setRoute({ name: "briefing", id })}
          />
        ) : route.name === "briefing" ? (
          <Briefing
            interviewId={route.id}
            onBack={() => setRoute({ name: "today" })}
            onSetup={() => setRoute({ name: "setup", id: route.id })}
          />
        ) : route.name === "setup" ? (
          <Setup
            interviewId={route.id}
            onBack={() => setRoute({ name: "briefing", id: route.id })}
            onStarted={({ briefing, mode }) => setRoute({ name: "live", briefing, mode })}
          />
        ) : route.name === "live" ? (
          <Live
            briefing={route.briefing}
            mode={route.mode}
            onEnded={(r) =>
              setRoute(
                r.sessionId
                  ? {
                      name: "ended",
                      sessionId: r.sessionId,
                      briefing: route.briefing,
                      summary: r.summary ?? null,
                    }
                  : { name: "today" },
              )
            }
          />
        ) : route.name === "ended" ? (
          <EndSync
            sessionId={route.sessionId}
            briefing={route.briefing}
            summary={route.summary}
            onDone={() => setRoute({ name: "today" })}
          />
        ) : (
          <Settings user={auth.user} workspaceName={ws?.name ?? null} onSignOut={signOut} />
        )}
      </main>
    </div>
  );
}
